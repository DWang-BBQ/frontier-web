"""Offline Graphify bridge tests covering local CLI priority, existing graphify-out, static fallback, and security."""
import json
import sys
import tempfile
import unittest
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from bridge import runner
from bridge.graphify import runner as graphify_runner
from bridge.graphify import service as graphify_service
from bridge.service import create_app

PROJECT = "RF-Lab/DPD-Core"
HEADERS = {"X-Frontier": "graphify"}
API = "/api/graphify"

FAKE_GRAPHIFY_CLI = r"""
import json, sys
from pathlib import Path

args = sys.argv[1:]
subcmd = args[0] if args else ""

if subcmd == "extract":
    out_root = Path(args[args.index("--out") + 1]).resolve()
    out = out_root / "graphify-out"
    out.mkdir(parents=True, exist_ok=True)
    print("[graphify extract] AST extraction on 3 code files...", flush=True)
    graph = {
        "directed": True,
        "nodes": [
            {"id": "rf_service", "label": "rf_apply_config", "file_type": "code", "source_file": "src/rf/rf_service.c", "community": 0, "community_name": "RF Control"},
            {"id": "dpd_fsm", "label": "fsm_transition", "file_type": "code", "source_file": "src/fsm/dpd_fsm.c", "community": 1, "community_name": "DPD FSM"},
            {"id": "rf_reg", "label": "reg_write", "file_type": "code", "source_file": "src/hal/rf_reg.c", "community": 2, "community_name": "HAL Reg"},
        ],
        "links": [
            {"source": "rf_service", "target": "dpd_fsm", "relation": "calls", "confidence": "EXTRACTED", "weight": 3},
            {"source": "dpd_fsm", "target": "rf_reg", "relation": "calls", "confidence": "INFERRED", "weight": 2},
        ],
    }
    (out / "graph.json").write_text(json.dumps(graph, ensure_ascii=False), encoding="utf-8")
elif subcmd == "cluster-only":
    out_root = Path(args[1]).resolve()
    out = out_root / "graphify-out"
    out.mkdir(parents=True, exist_ok=True)
    print("Re-clustering... Done - 3 communities. GRAPH_REPORT.md, graph.json and graph.html updated.", flush=True)
    (out / "GRAPH_REPORT.md").write_text("# Custom CLI Report\n\n- God Node: dpd_fsm\n", encoding="utf-8")
    (out / "graph.html").write_text("<html><body><h1>CLI Graph</h1></body></html>", encoding="utf-8")
else:
    sys.exit(2)
"""


class GraphifyBridgeTest(unittest.TestCase):
    def setUp(self):
        scope = ExitStack()
        self.addCleanup(scope.close)
        self.root = Path(scope.enter_context(tempfile.TemporaryDirectory()))
        self.repo = self.root / "repo"
        (self.repo / "src" / "rf").mkdir(parents=True)
        (self.repo / "src" / "fsm").mkdir(parents=True)
        (self.repo / "src" / "hal").mkdir(parents=True)
        (self.repo / "docs" / "feature").mkdir(parents=True)

        (self.repo / "src" / "hal" / "rf_reg.h").write_text("void reg_write(int addr, int val);\n", encoding="utf-8")
        (self.repo / "src" / "hal" / "rf_reg.c").write_text(
            '#include "rf_reg.h"\nvoid reg_write(int addr, int val) { (void)addr; (void)val; }\n',
            encoding="utf-8",
        )
        (self.repo / "src" / "fsm" / "dpd_fsm.c").write_text(
            '#include "../hal/rf_reg.h"\nint fsm_transition(int ev) { reg_write(0x10, ev); return 0; }\n',
            encoding="utf-8",
        )
        (self.repo / "src" / "rf" / "rf_service.c").write_text(
            'int fsm_transition(int ev);\nint rf_apply_config(int mode) { return fsm_transition(mode); }\n',
            encoding="utf-8",
        )
        (self.repo / "docs" / "feature" / "dpd.md").write_text(
            "# DPD Feature\n核心状态机见 `src/fsm/dpd_fsm.c` 中的 `fsm_transition`。\n",
            encoding="utf-8",
        )

        self.fake_cli = self.root / "fake_graphify.py"
        self.fake_cli.write_text(FAKE_GRAPHIFY_CLI, encoding="utf-8")
        self.cli_enabled = False
        real_tool = runner.tool

        def patched_tool(name):
            if name == "graphify":
                if self.cli_enabled:
                    return [sys.executable, str(self.fake_cli)]
                raise ValueError("graphify not installed")
            return real_tool(name)

        scope.enter_context(patch.object(runner, "tool", side_effect=patched_tool))
        # Keep host-installed uv tools out of offline tests; the fallback has its own test.
        scope.enter_context(patch.object(graphify_runner, "local_tool_path", return_value=None))
        self.config = {"host": "codehub.example.com", "projects": {PROJECT: {"repo_path": str(self.repo)}}}
        self.app = create_app(self.root / ".review", self.config, sdd_home=self.root / ".sdd", graphify_home=self.root / ".graphify")
        self.client = scope.enter_context(TestClient(self.app, base_url="http://127.0.0.1:8765"))

    def post(self, path="", body=None):
        return self.client.post(API + path, json=body or {}, headers=HEADERS)

    def wait(self):
        with self.client.stream("GET", API + "/events") as stream:
            snaps = [json.loads(line[6:]) for line in stream.iter_lines() if line.startswith("data: ")]
        return snaps[-1]

    def test_security_and_validation_boundaries(self):
        self.assertEqual(self.client.post(API, json={"project": PROJECT}).status_code, 403)
        self.assertEqual(self.client.get(API, headers={"Origin": "https://evil.test"}).status_code, 403)
        self.assertEqual(self.post("", {"project": "unknown"}).status_code, 400)
        self.assertEqual(self.post("", {"project": PROJECT, "subpath": "../outside"}).status_code, 400)
        self.assertEqual(self.post("", {"project": PROJECT, "mode": "existing"}).status_code, 400)
        self.assertEqual(self.post("", {"project": PROJECT, "mode": "cli"}).status_code, 400)
        self.assertEqual(self.post("", {"project": PROJECT, "extra": 1}).status_code, 422)

    def test_auto_falls_back_to_static_analysis_and_supports_graph_queries(self):
        snap = self.client.get(API).json()
        self.assertFalse(snap["cli"])
        self.assertTrue(snap["projects"][PROJECT]["valid"])
        self.assertFalse(snap["projects"][PROJECT]["has_existing"])

        res = self.post("", {"project": PROJECT, "mode": "auto"})
        self.assertEqual(res.status_code, 200, res.text)
        uid = res.json()["id"]
        self.wait()

        detail = self.client.get(f"{API}/{uid}").json()
        self.assertEqual(detail["status"], "completed")
        self.assertEqual(detail["engine"], "static-ast")
        graph = detail["graph"]
        self.assertGreaterEqual(graph["stats"]["nodes"], 4)
        self.assertGreaterEqual(graph["stats"]["edges"], 3)
        self.assertIn("Graphify 架构报告", graph["report_md"])
        self.assertEqual(set(detail["files"]), {"graph.json", "GRAPH_REPORT.md", "graph.html"})

        # Path query: rf_service.c -> dpd_fsm.c -> rf_reg.c
        path_res = self.post(f"/{uid}/query", {
            "kind": "path", "source": "src/rf/rf_service.c", "target": "src/hal/rf_reg.c",
        })
        self.assertEqual(path_res.status_code, 200, path_res.text)
        path_data = path_res.json()
        self.assertTrue(path_data["found"])
        self.assertEqual(path_data["node_ids"], ["src/rf/rf_service.c", "src/fsm/dpd_fsm.c", "src/hal/rf_reg.c"])

        # BFS query & explain query
        bfs = self.post(f"/{uid}/query", {"kind": "bfs", "query": "fsm_transition", "depth": 1}).json()
        self.assertIn("src/fsm/dpd_fsm.c", bfs["node_ids"])
        exp = self.post(f"/{uid}/query", {"kind": "explain", "source": "dpd_fsm.c"}).json()
        self.assertIn("dpd_fsm.c", exp["summary"])

        # Non-whitelisted internal file cannot be downloaded; preview has strict sandbox CSP
        self.assertEqual(self.client.get(f"{API}/{uid}/files/normalized.json").status_code, 404)
        self.assertEqual(self.client.get(f"{API}/{uid}/files/graph.json").status_code, 200)
        preview = self.client.get(f"{API}/{uid}/preview")
        self.assertEqual(preview.status_code, 200)
        self.assertEqual(preview.headers.get("content-security-policy"), "sandbox allow-scripts")

    def test_prefers_local_cli_and_loads_existing_graphify_out(self):
        self.cli_enabled = True
        self.assertTrue(self.client.get(API).json()["cli"])

        # First auto run with CLI installed executes real graphify CLI without polluting repo
        first = self.post("", {"project": PROJECT, "mode": "auto"})
        self.assertEqual(first.status_code, 200, first.text)
        uid1 = first.json()["id"]
        self.wait()
        d1 = self.client.get(f"{API}/{uid1}").json()
        self.assertEqual(d1["engine"], "graphify-cli")
        self.assertEqual(d1["graph"]["stats"]["nodes"], 3)
        self.assertEqual({c["label"] for c in d1["graph"]["communities"]}, {"RF Control", "DPD FSM", "HAL Reg"})
        self.assertIn("Custom CLI Report", d1["graph"]["report_md"])
        self.assertEqual(d1["graph"]["stats"]["confidence"]["EXTRACTED"], 1)
        self.assertEqual(d1["graph"]["stats"]["confidence"]["INFERRED"], 1)
        self.assertFalse((self.repo / "graphify-out").exists())

        # When Graphify skill (/graphify .) has already produced repo/graphify-out/, auto fast-loads it
        skill_out = self.repo / "graphify-out"
        skill_out.mkdir()
        (skill_out / "graph.json").write_text(
            json.dumps({
                "directed": True,
                "nodes": [{"id": "a", "label": "SkillNode", "source_file": "src/a.c", "community": 0, "community_name": "Skill Community"}],
                "links": [],
            }),
            encoding="utf-8",
        )
        snap = self.client.get(API).json()
        self.assertTrue(snap["projects"][PROJECT]["has_existing"])
        second = self.post("", {"project": PROJECT, "mode": "auto"})
        uid2 = second.json()["id"]
        self.wait()
        d2 = self.client.get(f"{API}/{uid2}").json()
        self.assertEqual(d2["engine"], "graphify-existing")
        self.assertEqual(d2["graph"]["communities"][0]["label"], "Skill Community")

        # force_rebuild=True invokes CLI again instead of reading cached output
        third = self.post("", {"project": PROJECT, "mode": "auto", "force_rebuild": True})
        uid3 = third.json()["id"]
        self.wait()
        d3 = self.client.get(f"{API}/{uid3}").json()
        self.assertEqual(d3["engine"], "graphify-cli")

    def test_detects_uv_local_bin_cli_when_service_path_is_incomplete(self):
        candidate = self.root / "graphify.exe" if sys.platform == "win32" else self.root / "graphify"
        candidate.write_text("#!/bin/sh\n", encoding="utf-8")
        with patch.object(graphify_runner, "local_tool_path", return_value=candidate):
            self.assertTrue(self.client.get(API).json()["cli"])
            info = graphify_runner.detect_cli()
            self.assertTrue(info["available"])
            self.assertEqual(info["command"], [str(candidate)])

    def test_restart_marks_interrupted_graphify_run_failed(self):
        store = graphify_service.GraphifyStore(self.root / ".graphify-restart", self.config)
        self.addCleanup(store.db.close)
        uid = "a" * 32
        store.save({
            "id": uid, "project": PROJECT, "subpath": "", "task_id": "", "mode": "auto",
            "engine": "", "source_note": "", "status": "running", "stage": "解析中",
            "logs": ["解析中"], "error": "", "stats": None, "started": 1, "ended": None, "updated": 1, "files": [],
        })
        reloaded = graphify_service.GraphifyStore(self.root / ".graphify-restart", self.config)
        self.addCleanup(reloaded.db.close)
        recovered = reloaded.get(uid)
        self.assertEqual(recovered["status"], "failed")
        self.assertIn("中断", recovered["error"])

    def test_aggregates_dense_symbol_graph_to_file_level_and_preserves_symbol_queries(self):
        from bridge.graphify import analyzer

        raw_nodes = []
        raw_links = []
        for fi in range(6):
            sf = f"src/mod{fi}/file{fi}.py"
            for si in range(9):
                raw_nodes.append({
                    "id": f"n_{fi}_{si}", "label": f"sym_{fi}_{si}",
                    "source_file": sf, "source_location": f"L{si + 1}",
                })
            if fi > 0:
                raw_links.append({
                    "source": f"n_{fi - 1}_0", "target": f"n_{fi}_0",
                    "relation": "calls", "confidence": "EXTRACTED", "weight": 2,
                })
                # Intra-file noise edge that must collapse away
                raw_links.append({
                    "source": f"n_{fi}_0", "target": f"n_{fi}_1",
                    "relation": "calls", "confidence": "EXTRACTED", "weight": 1,
                })
        graph = analyzer.normalize_graph({"nodes": raw_nodes, "links": raw_links}, "demo", "graphify-cli")
        self.assertTrue(graph["aggregated"])
        self.assertEqual(graph["stats"]["raw_nodes"], 54)
        self.assertEqual(graph["stats"]["nodes"], 6)
        self.assertEqual(graph["stats"]["edges"], 5)
        path = analyzer.query_graph(graph, "path", source="sym_0_0", target="sym_3_0")
        self.assertTrue(path["found"])
        self.assertEqual(len(path["node_ids"]), 4)

    def test_static_function_paths_keep_local_steps_and_exclude_unrelated_calls(self):
        src = self.repo / "src/fsm"
        (src / "pub.h").write_text("#define RF_MAX 8\n")
        (src / "common.c").write_text("void trace_event(void) {}\n")
        for i in range(8):
            (src / f"worker{i}.c").write_text(
                f'#include "pub.h"\nvoid worker_{i}(void) {{ trace_event(); }}\n')
        (src / "lut.c").write_text("void lut_apply(void) {}\nvoid lut_reset(void) {}\n")
        (src / "control.c").write_text(
            '#include "pub.h"\nvoid lut_reset(void);\n'
            'static void stage(void) { if (ready()) { lut_apply(); } }\n'
            'void dpd_run(void) { /* lut_reset(); */ log("lut_reset() }"); stage(); }\n'
            'void dpd_stop(void) { lut_reset(); }\n')
        uid = self.post("", {"project": PROJECT, "mode": "static"}).json()["id"]
        self.wait()
        graph = self.client.get(f"{API}/{uid}").json()["graph"]
        by_file = {n["label"]: n for n in graph["nodes"]}
        self.assertTrue(by_file["pub.h"]["shared"])
        self.assertTrue(by_file["common.c"]["shared"])
        self.assertEqual(graph["god_nodes"][0]["label"], "control.c")
        labels = {n["id"]: n["label"] for n in graph["call_graph"]["nodes"]}

        def path(a, b):
            response = self.post(f"/{uid}/query", {"kind": "path", "source": a, "target": b, "level": "function"})
            self.assertEqual(response.status_code, 200, response.text)
            return response.json()

        hit = path("dpd_run", "lut_apply")
        self.assertEqual([labels[node] for node in hit["node_ids"]], ["dpd_run", "stage", "lut_apply"])
        self.assertTrue(all(e["confidence"] == "INFERRED" for e in hit["edges"]))
        self.assertFalse(path("lut_apply", "dpd_run")["found"])
        self.assertFalse(path("dpd_run", "lut_reset")["found"])

    def test_dense_calls_preserve_symbols_before_file_merge_and_truncation(self):
        from bridge.graphify import analyzer
        files = {"entry": ["start"], "ctrl": ["run", "stage", "stop"], "lut": ["apply", "reset"]}
        files.update({f"helper{i}": [f"a{i}", f"b{i}"] for i in range(130)})
        nodes = [{"id": name, "label": name, "source_file": f"{file}.c", "community": 7,
                  "community_name": "Control", "kind": "function"}
                 for file, names in files.items() for name in names]
        links = [{"source": a, "target": b, "relation": "calls", "confidence": "EXTRACTED"}
                 for a, b in [("start", "run"), ("run", "stage"), ("stage", "apply"),
                              ("stop", "reset"), ("a99", "b99")]]
        links.append({"source": "run", "target": "stop", "relation": "references"})
        graph = analyzer.normalize_graph({"nodes": nodes, "links": links})
        self.assertTrue(graph["aggregated"])
        self.assertGreater(graph["truncated"], 0)
        self.assertEqual(graph["communities"][0]["label"], "Control")
        self.assertEqual(len(graph["call_graph"]["nodes"]), len(nodes))
        self.assertEqual(len(graph["call_graph"]["edges"]), 5)
        path = analyzer.query_graph(graph, "path", source="start", target="apply")
        self.assertEqual(path["node_ids"], ["start", "run", "stage", "apply"])
        self.assertFalse(analyzer.query_graph(graph, "path", source="start", target="reset")["found"])
        self.assertTrue(analyzer.query_graph(graph, "path", source="entry.c", target="lut.c")["found"])

    def test_file_edges_are_not_function_edges_and_duplicate_names_require_ids(self):
        from bridge.graphify import analyzer
        files = [{"id": f, "source_file": f, "label": f, "symbols": ["init"]} for f in ["a.c", "b.c"]]
        old = analyzer.normalize_graph({"nodes": files, "links": [{"source": "a.c", "target": "b.c", "relation": "calls"}]})
        self.assertFalse(old["call_graph"]["nodes"])
        for name in ("a", "b"):
            (self.repo / f"{name}.c").write_text(
                f"static void init(void) {{}}\nvoid start_{name}(void) {{ init(); }}\n")
        graph = analyzer.normalize_graph(analyzer.build_static_graph(self.repo, self.repo))
        with self.assertRaisesRegex(ValueError, "同名函数"):
            analyzer.query_graph(graph, "path", source="start_a", target="init")
        calls = graph["call_graph"]
        by_id = {n["id"]: n for n in calls["nodes"]}
        local = [e for e in calls["edges"] if by_id[e["target"]]["label"] == "init"]
        self.assertEqual(len(local), 2)
        for e in local:
            self.assertEqual(by_id[e["source"]]["source_file"], by_id[e["target"]]["source_file"])
