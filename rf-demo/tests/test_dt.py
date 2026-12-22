import asyncio
import json
import tempfile
import unittest
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
from fastapi import HTTPException

from bridge.dt import coverage
from bridge.dt import runner as dt_runner
from bridge.dt import service as dt_service
from bridge.service import create_app

PROJECT = "RF-Lab/DPD-Core"
HEADERS = {"X-Frontier": "dt"}
API = "/api/dt"


GTEST = {
    "tests": 2,
    "failures": 1,
    "disabled": 0,
    "errors": 0,
    "testsuites": [{
        "name": "DpdBasic",
        "tests": 2,
        "failures": 1,
        "disabled": 0,
        "errors": 0,
        "time": "0.02",
        "testsuite": [
            {"name": "Pass", "status": "RUN", "result": "COMPLETED", "time": "0.01", "classname": "DpdBasic"},
            {"name": "Fail", "status": "RUN", "result": "COMPLETED", "time": "0.01", "classname": "DpdBasic",
             "failures": [{"failure": "expected 1, got 2", "type": ""}]},
        ],
    }],
}


def one_test(**changes):
    case = dict(name="Gain", status="RUN", result="COMPLETED", time="0.523s", file="src/rf_test.cc", line=81)
    case.update(changes)
    return {"tests": 1, "failures": 0, "testsuites": [
        {"name": "Radio", "tests": 1, "time": "0.55s", "testsuite": [case]},
    ]}


def parse(data, **kwargs):
    return dt_runner.parse_gtest_report(
        json.dumps(data), run_id="dt-test", project=PROJECT, branch="main",
        commit_sha="a" * 40, task_id="", started=10, duration_ms=700, logs=[], **kwargs,
    )


class DtGateTest(unittest.TestCase):
    def test_all_skipped_or_disabled_is_not_a_pass(self):
        for case in (dict(result="SKIPPED"), dict(result="SUPPRESSED", status="NOTRUN")):
            with self.subTest(case=case):
                report = parse(one_test(**case))
                self.assertEqual(report["verdict"], "BLOCK")
                self.assertEqual(report["suites"][0]["skipped"], 1)
                self.assertFalse(report["rules"][0]["passed"])

    def test_incomplete_or_inconsistent_reports_cannot_pass(self):
        for bad in (one_test(status=None), one_test(result="UNKNOWN"), dict(one_test(), tests=2),
                    dict(one_test(), failures=1), dict(one_test(), errors=1),
                    {"testsuites": [{"name": "summary", "tests": 1}]}, {"testsuites": []}):
            with self.subTest(data=bad), self.assertRaises(ValueError):
                parse(bad)

    def test_keeps_gtest_duration_and_source_and_does_not_invent_coverage(self):
        report = parse(one_test())
        self.assertEqual(report["verdict"], "PASS")
        self.assertEqual(report["suites"][0]["duration_ms"], 550)
        case = report["cases"][0]
        self.assertEqual((case["duration_ms"], case["file"], case["line"]), (523, "src/rf_test.cc", 81))
        self.assertEqual([r["passed"] for r in report["rules"] if r["id"] in ("R2", "R3")], [None, None])
        self.assertEqual(parse(one_test(file=None))["cases"][0]["file"], "")

    def test_workspace_lock_precedes_cleanup_and_commit_is_pinned(self):
        script = dt_runner.build_script("/usr1/remote repo", "main", "/tmp/report.json", commit_sha="a" * 40)
        self.assertLess(script.index("flock -n"), script.index("rm -rf build"))
        self.assertIn('test "$(git rev-parse HEAD)" = ' + "a" * 40, script)
        self.assertLess(script.index("check_revision;"), script.index("rm -rf build"))
        self.assertGreater(script.rindex("check_revision;"), script.index("--gtest_output"))
        self.assertNotIn("git checkout", script)

    def test_remote_exit_code_survives_successful_report_read(self):
        for code, data, dirty, verdict in (
            (0, one_test(), False, "PASS"), (139, one_test(), False, "BLOCK"),
            (1, one_test(), False, "BLOCK"), (0, one_test(), True, "BLOCK"), (1, GTEST, False, "BLOCK"),
        ):
            replies = [
                (0, "commit=" + "a" * 40, "", []),
                (code, dt_runner.DIRTY_MARKER if dirty else "", "", []),
                (0, json.dumps(data), "", []),
            ]
            with self.subTest(code=code, dirty=dirty), patch.object(dt_runner, "remote_capture", side_effect=replies):
                report = asyncio.run(dt_runner.run_remote_dt("test@stub", "/repo", "main", "dt-example"))
                self.assertEqual(report["exit_code"], code)
                self.assertEqual(report["workspace_dirty"], dirty)
                self.assertEqual(report["verdict"], verdict)
                if data is GTEST:
                    self.assertIn("expected 1", report["cases"][1]["actual"])

    def test_commit_mismatch_and_version_drift_stop_the_run(self):
        head = (0, "commit=" + "a" * 40, "", [])
        for ref, replies in (("b" * 40, [head]), ("main", [head, (76, "", "远端分支或提交已变化。", [])])):
            with patch.object(dt_runner, "remote_capture", side_effect=replies) as capture:
                with self.assertRaisesRegex(ValueError, "不一致"):
                    asyncio.run(dt_runner.run_remote_dt("test@stub", "/repo", ref, "dt-test"))
                self.assertEqual(capture.await_count, len(replies))

    def test_coverage_adapter_is_optional_and_checks_run_and_commit(self):
        report = parse(one_test())
        remote = {"host": "test@stub", "code_root": "/repo"}
        asyncio.run(coverage.attach(report, remote, None))
        self.assertEqual(report["coverage"], [])
        rules = [dict(r, actual="78%", threshold="≥ 80%", blocking=True, passed=False)
                 for r in coverage.uncollected_rules()]
        for uid, sha in (("dt-other", report["commit_sha"]), (report["id"], "b" * 40)):
            with patch.object(coverage, "collect", return_value=coverage.CoverageResult(uid, sha, [{}], rules)):
                with self.assertRaisesRegex(ValueError, "不一致"):
                    asyncio.run(coverage.attach(report, remote, None))
                self.assertEqual(report["coverage"], [])
        result = coverage.CoverageResult(report["id"], report["commit_sha"], [{"file": "rf.c"}], rules)
        with patch.object(coverage, "collect", return_value=result):
            asyncio.run(coverage.attach(report, remote, None))
        self.assertEqual(report["verdict"], "BLOCK")
        self.assertEqual(report["coverage"], result.files)


class DtBridgeTest(unittest.TestCase):
    def setUp(self):
        scope = ExitStack()
        self.addCleanup(scope.close)
        self.root = Path(scope.enter_context(tempfile.TemporaryDirectory()))
        self.config = {
            "host": "codehub.example.com",
            "projects": {PROJECT: {"repo_path": str(self.root / "repo")}},
            "dt": {PROJECT: {"host": "user@127.0.0.1", "code_root": "/usr1/code"}},
        }
        self.app = create_app(self.root / ".review", self.config, dt_home=self.root / ".dt")
        self.client = scope.enter_context(TestClient(self.app, base_url="http://127.0.0.1:8765"))

    def wait(self):
        with self.client.stream("GET", API + "/events") as stream:
            rows = [json.loads(line[6:]) for line in stream.iter_lines() if line.startswith("data: ")]
        return rows[-1]

    def test_validates_branch_and_build_script_boundaries(self):
        with self.assertRaises(ValueError):
            dt_runner.validate_branch("../evil")
        with self.assertRaises(ValueError):
            dt_runner.validate_branch("a;rm -rf /")
        with self.assertRaises(ValueError):
            dt_runner.ssh_command("-oProxyCommand=a@b", "true")
        self.assertEqual(dt_runner.validate_branch(" feature/a "), "feature/a")
        script = dt_runner.build_script(
            "/usr1/code", "feature/a", "/tmp/frontier-dt-x.json",
        )
        self.assertIn('test "$(git rev-parse --abbrev-ref HEAD)" = feature/a', script)
        self.assertIn("make taihang_test -j8", script)
        self.assertIn("--gtest_output=json:/tmp/frontier-dt-x.json", script)
        self.assertIn("':(top,exclude)Test/dt/build'", script)
        self.assertIn("':(top,exclude)Test/build'", script)

    def test_converts_gtest_json_to_dt_gate_report(self):
        report = dt_runner.parse_gtest_report(
            json.dumps(GTEST), run_id="dt-test", project=PROJECT,
            branch="feature/a", commit_sha="a" * 40, task_id="", started=1,
            duration_ms=200, logs=[],
        )
        self.assertEqual(report["verdict"], "BLOCK")
        self.assertEqual(report["suites"][0]["passed"], 1)
        self.assertEqual(report["suites"][0]["failed"], 1)
        self.assertEqual(report["cases"][1]["status"], "failed")
        self.assertIn("expected 1, got 2", report["cases"][1]["actual"])

    def test_converts_remote_crash_to_gate_report(self):
        async def fake_capture(host, script, log=None, timeout=7200):
            if "--gtest_output" in script:
                crash = "bash: line 1: 123 Segmentation fault (core dumped) ./deplibs/taihang_test"
                return 139, "", crash, [crash]
            if "git rev-parse" in script:
                return 0, "commit=" + "a" * 40, "", []
            if script.startswith("cat "):
                return 1, "", "No such file or directory", []
            return 0, "", "", []

        async def run():
            with patch.object(dt_runner, "remote_capture", fake_capture):
                return await dt_runner.run_remote_dt(
                    "user@127.0.0.1", "/usr1/code", "feature/a", "dt-crash", project=PROJECT,
                )

        report = asyncio.run(run())
        self.assertEqual(report["verdict"], "BLOCK")
        self.assertEqual(report["project"], PROJECT)
        self.assertEqual(report["summary"], "taihang_test 进程段错误，未生成 GTest JSON 报告，本次 DT 门禁阻断。原因：bash: line 1: 123 Segmentation fault (core dumped) ./deplibs/taihang_test")
        self.assertEqual(report["cases"][0]["id"], "RemoteExecution.AbnormalExit")
        self.assertEqual(report["cases"][0]["status"], "failed")
        self.assertIn("Segmentation fault", report["cases"][0]["log_excerpt"])

    def test_launches_remote_dt_and_returns_report(self):
        async def fake_run(host, code_root, branch, run_id, log=lambda stage: None):
            self.assertEqual((host, code_root, branch), ("user@127.0.0.1", "/usr1/code", "feature/a"))
            return dt_runner.parse_gtest_report(
                json.dumps(GTEST), run_id=run_id, project=branch, branch=branch,
                commit_sha="b" * 40, task_id="", started=1, duration_ms=20, logs=[],
            )

        with patch.object(dt_runner, "run_remote_dt", fake_run):
            res = self.client.post(API, json={"project": PROJECT, "branch": "feature/a", "task_id": "ISS-048"}, headers=HEADERS)
            self.assertEqual(res.status_code, 200, res.text)
            uid = res.json()["id"]
            self.wait()

        detail = self.client.get(f"{API}/{uid}").json()
        self.assertEqual(detail["status"], "completed")
        self.assertEqual(detail["report"]["project"], PROJECT)
        self.assertEqual(detail["report"]["task_id"], "ISS-048")
        self.assertEqual(detail["report"]["verdict"], "BLOCK")
        self.assertEqual(detail["stats"]["total"], 2)

    def test_lock_is_per_workspace_and_cancel_always_releases_it(self):
        async def hold(*args):
            await asyncio.Event().wait()

        async def run():
            remotes = self.config["dt"]
            remotes["alias"] = dict(remotes[PROJECT], code_root="/usr1/code/./")
            remotes["independent"] = dict(remotes[PROJECT], code_root="/usr1/other")
            store = dt_service.DtStore(self.root / ".dt-concurrency", self.config)
            self.addCleanup(store.close)
            body = dt_service.StartDt(project=PROJECT, branch="main")
            first = await store.launch(body)
            with self.assertRaises(HTTPException) as caught:
                await store.launch(dt_service.StartDt(project="alias", branch="main"))
            self.assertEqual(caught.exception.status_code, 409)
            self.assertTrue(store.snapshot()["projects"]["alias"]["busy"])
            other = await store.launch(dt_service.StartDt(project="independent", branch="main"))
            await store.cancel(first["id"])  # before the task runs
            self.assertEqual(store.get(first["id"])["status"], "cancelled")
            self.assertFalse(store.snapshot()["projects"][PROJECT]["busy"])
            self.assertTrue(store.snapshot()["projects"]["independent"]["busy"])
            await store.cancel(other["id"])  # while running
            again = await store.launch(body)
            await store.cancel(again["id"])
            self.assertFalse(store.busy)
            self.assertFalse(store.jobs)

        with patch.object(dt_runner, "run_remote_dt", hold):
            asyncio.run(run())

    def test_restart_marks_interrupted_dt_run_failed(self):
        store = dt_service.DtStore(self.root / ".dt-restart", self.config)
        self.addCleanup(store.close)
        uid = "dt-" + "a" * 32
        store.save({
            "schema_version": "dt.v1", "id": uid, "project": PROJECT, "branch": "feature/a",
            "task_id": "", "status": "running", "stage": "clean build taihang_test",
            "error": "", "started": 1, "ended": None, "duration_ms": 0, "stats": None, "report": None,
        })
        reloaded = dt_service.DtStore(self.root / ".dt-restart", self.config)
        self.addCleanup(reloaded.close)
        recovered = reloaded.get(uid)
        self.assertEqual(recovered["status"], "failed")
        self.assertEqual(recovered["stage"], "执行中断")
        self.assertIn("中断", recovered["error"])
        self.assertIsNotNone(recovered["ended"])

    def test_no_hardcoded_default_remote_when_unconfigured(self):
        config = {"projects": {"Unconfigured/Repo": {"repo_path": str(self.root / "repo")}}}
        store = dt_service.DtStore(self.root / ".dt-empty", config)
        self.addCleanup(store.close)
        snap = store.snapshot()
        self.assertFalse(snap["projects"]["Unconfigured/Repo"]["available"])
        self.assertIsNone(store.remote("Unconfigured/Repo"))

    def test_security_and_input_boundaries(self):
        self.assertEqual(self.client.post(API, json={"project": PROJECT, "branch": "feature/a"}).status_code, 403)
        self.assertEqual(self.client.post(API, json={"project": "unknown", "branch": "feature/a"}, headers=HEADERS).status_code, 400)
        self.assertEqual(self.client.post(API, json={"project": PROJECT, "branch": "../bad"}, headers=HEADERS).status_code, 400)
        self.assertEqual(self.client.post(API, json={"project": PROJECT, "branch": "feature/a", "extra": 1}, headers=HEADERS).status_code, 422)


if __name__ == "__main__":
    unittest.main()
