"""Exercise DT reporting without SSH. Use --preview to open the same fixture in a browser."""

import asyncio
import json
import sys
import tempfile
import unittest
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch

from fastapi.responses import JSONResponse
from fastapi.testclient import TestClient

from bridge.dt import coverage, runner
from bridge.service import create_app


PROJECT = "Demo/Radio"
SHA = "a" * 40
API = "/api/dt"


async def capture(host, script, **kwargs):
    if "--gtest_output" in script:
        return 0, "", "", []
    if "git rev-parse" in script:
        return 0, "commit=" + SHA, "", []
    if script.startswith("cat "):
        case = {"name": "Gain", "status": "RUN", "result": "COMPLETED", "time": "0.02s"}
        suite = {"name": "Radio", "tests": 1, "testsuite": [case]}
        return 0, json.dumps({"tests": 1, "failures": 0, "testsuites": [suite]}), "", []
    raise AssertionError("Unexpected remote operation")


@contextmanager
def demo_app(preview=False):
    async def collect(*, run_id, branch, commit_sha, log, **kwargs):
        if branch == "demo/none":
            return None
        if branch not in {"demo/pass", "demo/block", "demo/stale"}:
            raise ValueError("请选择 demo/pass、demo/block、demo/stale 或 demo/none。")
        log("模拟采集增量覆盖率")
        if preview:
            await asyncio.sleep(1)
        hits = 6 if branch == "demo/block" else 8
        files = [{
            "file": "src/dpd.c", "lines_hit": 18, "lines_total": 20,
            "branches_hit": hits, "branches_total": 10, "threshold_branch": 75,
            "missing_branches": ["L42: timeout", "L53: reset", "L61: retry", "L68: abort"][:10 - hits],
        }]
        rules = [
            {"id": "R2", "label": "增量行覆盖率", "actual": "90%", "threshold": "≥ 85%",
             "passed": True, "blocking": True, "note": "18/20 行命中。"},
            {"id": "R3", "label": "增量分支覆盖率", "actual": f"{hits * 10}%", "threshold": "≥ 75%",
             "passed": hits >= 8, "blocking": True, "note": f"{hits}/10 条分支命中。"},
        ]
        sha = "b" * 40 if branch == "demo/stale" else commit_sha
        return coverage.CoverageResult(run_id, sha, files, rules)

    config = {"dt": {PROJECT: {"host": "demo@stub.invalid", "code_root": "/demo"}}}
    with (
        tempfile.TemporaryDirectory() as root,
        patch.object(runner, "remote_capture", capture),
        patch.object(coverage, "collect", collect),
    ):
        app = create_app(Path(root) / ".review", config)

        @app.middleware("http")
        async def dt_only(request, call_next):
            path = request.url.path
            if path.startswith("/api/") and path != API and not path.startswith(API + "/"):
                return JSONResponse({"detail": "预览仅支持 DT。"}, status_code=404)
            return await call_next(request)

        yield app


class CoverageRoundTripTest(unittest.TestCase):
    def test_coverage_in_events_snapshot_and_saved_detail(self):
        with demo_app() as app, TestClient(app, base_url="http://127.0.0.1:18766") as client:
            for case, verdict, r3 in (("pass", "PASS", "80%"), ("block", "BLOCK", "60%"),
                                      ("none", "PASS", "未采集"), ("stale", None, None)):
                with self.subTest(case=case):
                    body = {"project": PROJECT, "branch": "demo/" + case}
                    uid = client.post(API, json=body, headers={"X-Frontier": "dt"}).json()["id"]
                    events = client.get(API + "/events").text.splitlines()
                    final = json.loads([s[6:] for s in events if s.startswith("data: ")][-1])
                    event = next(r for r in final["runs"] if r["id"] == uid)
                    snapshot = next(r for r in client.get(API).json()["runs"] if r["id"] == uid)
                    self.assertEqual(event, snapshot)
                    detail = client.get(f"{API}/{uid}").json()
                    self.assertEqual(snapshot["status"], detail["status"])
                    report = detail["report"]
                    if case == "stale":
                        self.assertEqual(detail["status"], "failed")
                        self.assertIn("不一致", detail["error"])
                        self.assertNotIn("coverage", snapshot["stats"])
                        self.assertIsNone(detail["stats"])
                        self.assertIsNone(report)
                        continue
                    self.assertEqual(detail["status"], "completed")
                    self.assertEqual(snapshot["stats"], detail["stats"])
                    self.assertEqual((report["id"], report["commit_sha"]), (uid, SHA))
                    self.assertEqual(report["verdict"], verdict)
                    self.assertEqual(snapshot["stats"]["verdict"], verdict)
                    expected = {"R2": "未采集" if case == "none" else "90%", "R3": r3}
                    self.assertEqual(snapshot["stats"]["coverage"], expected)
                    self.assertEqual({r["id"]: r["actual"] for r in report["rules"] if r["id"] in expected},
                                     expected)
                    if case == "none":
                        self.assertEqual(report["coverage"], [])
                    else:
                        row = report["coverage"][0]
                        self.assertEqual(row["branches_hit"], 6 if case == "block" else 8)
                        self.assertIn("L42: timeout", row["missing_branches"])


if __name__ == "__main__":
    if sys.argv[1:] == ["--preview"]:
        import uvicorn

        if not (Path(__file__).resolve().parents[1] / "dist" / "index.html").is_file():
            sys.exit("请先运行 npm run build。")
        with demo_app(preview=True) as preview_app:
            uvicorn.run(preview_app, host="127.0.0.1", port=18766)
    else:
        unittest.main()
