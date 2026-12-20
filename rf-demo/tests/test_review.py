"""Offline bridge integration tests. No live CLI, credentials or network access."""
import json
import sys
import tempfile
import unittest
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from bridge import reports, runner
from bridge.service import create_app

PROJECT = "group/sub/DPD"
HOST = "codehub.example.com"
REQUEST = {"merge_url": f"https://{HOST}/{PROJECT}/merge_requests/331", "backend": "codeagent"}
HEADERS = {"X-Frontier": "review"}
API = "/api/reviews"
REPORT = {
    "execution_status": "completed",
    "mr": {"iid": 331, "base_sha": "a" * 40, "head_sha": "b" * 40},
    "merge_recommendation": {"recommendation": "APPROVE"},
    "scenarios": [{"scenario_id": "S1", "impact_ids": ["I1"], "title": "Invalid coefficient"},
                  {"scenario_id": "S2", "impact_ids": ["I2"]}],
    "behaviors": [{"behavior_id": "B1", "scenario_id": "S1", "before": "old", "after": "new", "delta": "different"},
                  {"behavior_id": "B2", "scenario_id": "S2", "before": "other"}],
    "impacts": [{"impact_id": "I1", "change_ids": ["C1"]}, {"impact_id": "I2", "change_ids": ["C2"]}],
    "issues": [{"issue_id": "ISS-1", "change_id": "C1", "location": {"file": "src/a.c"}},
               {"issue_id": "ISS-2", "scenario_id": "S2"}],
    "unlinked_issues": [{"issue_id": "ISS-3", "impact_id": "I1"}],
}

ENGINE = """
import sys, json, time
from pathlib import Path
assert '--mr' in sys.argv and '--cwd' in sys.argv and '--strict-exit' in sys.argv
assert sys.argv[sys.argv.index('--fallback-backends')+1]=='codeagent,codex'
folder = Path(sys.argv[sys.argv.index('--output')+1])
assert not (folder/'review.json').exists()
assert ('--resume' in sys.argv) == (folder/'state.json').exists()
(folder/'state.json').write_text('{}')
print('[ 1.20s] progress local [1/2] GRP-001 status=ok',file=sys.stderr)
time.sleep(float(Path('delay').read_text()))
(folder/'report.md').write_text('resumed' if '--resume' in sys.argv else 'new')
(folder/'review.json').write_bytes(Path('fixture').read_bytes())
if json.loads(Path('fixture').read_text())['execution_status']=='partial': sys.exit(2)
"""
CLI = """
import json, sys
from pathlib import Path
if 'mr' in sys.argv:
    assert sys.argv[1:] == ['--project','group/sub/DPD','mr','view','331','--format','json']
    refs=json.loads(Path('fixture').read_text())['mr']
    print(json.dumps({'title':'Example','diff_refs':refs,'iid':331,'issue':refs.get('issue')}))
else:
    assert sys.argv[sys.argv.index('--tools')+1] == ''
    prompt=sys.stdin.read()
    assert 'other' not in prompt and 'different' in prompt and 'ISS-1' in prompt
    print(json.dumps({'result':'Plan answer' if 'Plan' in prompt and 'Ask answer' in prompt else 'Ask answer'}))
"""


class BridgeTest(unittest.TestCase):
    def setUp(self):
        scope = ExitStack()
        self.addCleanup(scope.close)
        self.root = root = Path(scope.enter_context(tempfile.TemporaryDirectory()))
        self.config = {"host": HOST, "projects": {PROJECT: {"repo_path": str(root), "review_root": str(root)}}}
        self.home = root / "runs"
        (root / "review.py").write_text(ENGINE, encoding="utf8")
        (root / "cli.py").write_text(CLI, encoding="utf8")
        (root / "delay").write_text("0.04")
        self.fixture()
        def fake(name):
            if name not in ("codehub-cli", "codeagent"):
                raise ValueError("unavailable")
            return [sys.executable, str(root / "cli.py")]
        scope.enter_context(patch.object(runner, "tool", side_effect=fake))
        self.app = create_app(self.home, self.config)
        self.client = scope.enter_context(TestClient(self.app, base_url="http://127.0.0.1:8765"))
        self.app.state.store.has_cli = True
        self.app.state.store.agents = ["codeagent"]

    def fixture(self, **changes):
        (self.root / "fixture").write_text(json.dumps({**REPORT, **changes}), encoding="utf8")

    def post(self, path="", data=None):
        return self.client.post(API + path, json=REQUEST if data is None else data, headers=HEADERS)

    def launch(self):
        res = self.post()
        self.assertEqual(res.status_code, 200, res.text)
        return "/" + res.json()["id"]

    def wait(self):
        with self.client.stream("GET", API + "/events") as stream:
            snapshots = [json.loads(s[6:]) for s in stream.iter_lines() if s.startswith("data: ")]
        return snapshots[-1]["runs"][0]

    def test_links_and_config_boundary(self):
        self.assertEqual(runner.parse_url(REQUEST["merge_url"]+"?tab=diff", HOST, [PROJECT]), (PROJECT, 331))
        self.assertEqual(runner.parse_url(REQUEST["merge_url"]+"/diffs", HOST, [PROJECT]), (PROJECT, 331))
        for url in ["https://evil.test/group/sub/DPD/merge_requests/331",
                    REQUEST["merge_url"] + "/unknown",
                    REQUEST["merge_url"] + ";bad", REQUEST["merge_url"].replace("DPD", "../DPD"),
                    REQUEST["merge_url"].replace("DPD", "unknown"), REQUEST["merge_url"].replace("331", "0")]:
            self.assertEqual(self.post(data={**REQUEST, "merge_url": url}).status_code, 400)
        self.assertEqual(self.post(data={**REQUEST, "repo_path": "."}).status_code, 422)
        self.assertEqual(self.client.post(API, json=REQUEST).status_code, 403)
        self.assertEqual(self.client.get(API, headers={"Origin":"https://elsewhere.example"}).status_code, 403)
        self.assertEqual(self.client.get(API, headers={"Host":"other.test"}).status_code, 403)

    def test_review_discuss_and_decide(self):
        path = self.launch()
        run = self.wait()
        self.assertEqual(run["status"], "completed")
        self.assertIn("局部检视 · 1/2", run["logs"])
        self.assertEqual(self.launch(), path)
        report = self.client.get(API+path).json()
        self.assertEqual([i["behaviors"] for i in report["issues"]], [["B1"], ["B2"], ["B1"]])
        self.assertTrue(report["issues"][-1]["pending"])
        self.assertEqual(self.client.get(API+path+"/files/state.json").status_code, 404)
        self.assertEqual(self.client.get(API+path+"/files/report.md").text, "new")
        for mode in ("ask", "plan", "apply"):
            res = self.post(path+"/discuss", {"issue": "ISS-1", "mode": mode, "question": "Explain"})
            if mode == "apply":
                self.assertEqual(res.status_code, 422)
            else:
                self.assertEqual(res.json()["answer"], mode.title()+" answer")
                self.assertFalse(res.json()["hasDiff"])
        mark = {"issue":"ISS-1","value":"dismissed"}
        self.assertEqual(self.post(path+"/decision", mark).status_code, 400)
        self.assertEqual(self.post(path+"/decision", {**mark,"note":"verified"}).status_code, 200)
        self.assertEqual(len(self.client.get(API+path).json()["actions"]), 3)
        self.assertEqual(self.client.get(API+path+"/files/review.json").json(), REPORT)

    def test_reuse_preserves_correct_task_and_site(self):
        first = self.post(data={**REQUEST, "task_id": "DTS001"}).json()["id"]
        self.assertEqual(self.wait()["host"], HOST)
        second = self.post(data={**REQUEST, "task_id": "DTS002"}).json()["id"]
        self.assertNotEqual(first, second)
        self.assertEqual(self.wait()["task"], "DTS002")
        self.assertEqual(self.post(data={**REQUEST, "task_id": "DTS001"}).json()["id"], first)

    def test_explicit_issue_number_can_supply_the_local_task(self):
        self.fixture(mr={**REPORT["mr"], "issue": "DTS2026110300546"})
        self.launch()
        self.assertEqual(self.wait()["task"], "DTS2026110300546")
        self.fixture(mr={**REPORT["mr"], "issue": "see DTS2026110300546 or DTS002"})
        self.launch()
        self.assertEqual(self.wait()["task"], "")

    def test_retry_cancel_version(self):
        self.fixture(execution_status="partial")
        old = self.launch()
        self.assertEqual(self.wait()["status"], "partial")
        self.fixture()
        resumed = self.launch()
        self.assertNotEqual(old, resumed)
        self.assertEqual(self.wait()["status"], "completed")
        self.assertEqual(self.client.get(API+resumed+"/files/report.md").text, "resumed")
        self.fixture(mr={**REPORT["mr"], "base_sha":"c"*40})
        (self.root/"delay").write_text("4")
        new = self.launch()
        self.assertNotEqual(new, resumed)
        self.assertEqual(self.launch(),new)
        self.assertTrue(self.client.get(API).json()["runs"][1]["stale"])
        self.assertEqual(self.post(new+"/cancel",{}).json()["runs"][0]["status"], "cancelled")
        self.assertEqual(self.client.get(API+new).status_code,409)

    def test_version_mismatch_and_health(self):
        run = dict(iid=331, base="a"*40, head="b"*40, backend="codeagent")
        file = self.root/"review.json"
        file.write_text(json.dumps(REPORT))
        self.assertTrue(reports.result(self.root, run, None)["stale"])
        with self.assertRaises(ValueError):
            reports.result(self.root, {**run,"head":"c"*40}, None)
        file.write_text(json.dumps({**REPORT, "execution_status":"failed","mr":None}))
        self.assertIsNone(reports.result(self.root, run, None)["recommendation"])
        self.assertIn("已跳过", reports.progress("GlobalReview SKIPPED (single_group)"))
