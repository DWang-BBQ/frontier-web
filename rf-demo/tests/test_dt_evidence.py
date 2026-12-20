"""Exercise the local HTTP contract with isolated stores and no live services."""
import tempfile
import unittest
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from bridge.dt import runner
from bridge.service import create_app

HOST = "codehub.example.com"
PROJECT = "team/radio"
SHA = "a" * 40
TASK = "DTS001"
REVIEW = "/api/dt/by-review/r1"
REFERENCES = f"/api/dts/tickets/{TASK}/references"
HEADERS = {"X-Frontier": "dt"}


class EvidenceTest(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        root = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        config = {
            "host": HOST, "projects": {PROJECT: {"repo_path": str(root)}},
            "dt": {PROJECT: {"host": "user@test", "code_root": "/repo"}},
        }
        app = create_app(root / ".review", config)
        self.client = stack.enter_context(TestClient(app, base_url="http://127.0.0.1:8765"))
        self.state = app.state
        self.review()

    def review(self, **changes):
        row = dict(id="r1", host=HOST, task=TASK, project=PROJECT, iid=7, head=SHA, started=1,
                   status="completed", stale=False, recommendation="APPROVE")
        self.client.portal.call(self.state.store.save, {**row, **changes})

    def dt(self, uid="dt-1", started=1, *, report_patch=None, **changes):
        row = dict(id=uid, project=PROJECT, task_id=TASK, started=started, status="completed")
        row.update(changes)
        report = dict(id=uid, project=row["project"], task_id=row["task_id"], commit_sha=SHA,
                      exit_code=0, workspace_dirty=False, verdict="PASS",
                      rules=[{"id": "R2", "actual": "93%"}, {"id": "R3", "actual": "未采集"}],
                      suites=[dict(passed=12, failed=0, skipped=1)])
        row["report"] = {**report, **(report_patch or {})} if row["status"] == "completed" else None
        self.client.portal.call(self.state.dt.save, row)

    def references(self):
        response = self.client.get(REFERENCES)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()["references"]

    def test_both_views_find_the_same_run_beyond_the_recent_twenty(self):
        self.dt()
        for n in range(2, 24):
            self.dt(f"dt-{n}", n, **({"task_id": "DTS002"} if n % 2 else {"project": "other/repo"}))
        self.assertNotIn("dt-1", [r["id"] for r in self.client.get("/api/dt").json()["runs"]])
        with patch.object(self.state.dts, "_call", side_effect=AssertionError("unexpected MCP call")):
            match = self.client.get(REVIEW).json()["match"]
            self.assertEqual((match["id"], match["verified"]), ("dt-1", True))
            self.assertEqual(self.references(), [
                dict(review_id="r1", dt_id="dt-1", project=PROJECT, iid=7, head=SHA,
                     passed=12, skipped=1, coverage={"R2": "93%", "R3": "未采集"}),
            ])
        self.assertEqual(self.client.get("/api/dt/dt-1").json()["report"]["commit_sha"], SHA)

    def test_latest_attempt_wins_before_checking_status_or_version(self):
        self.dt()
        for change in (dict(status="running"), dict(status="failed"), dict(status="cancelled"),
                       dict(codehub_host="another.test"), dict(report_patch={"commit_sha": SHA[:-1] + "b"}),
                       dict(report_patch={"id": "dt-other"})):
            with self.subTest(change=change):
                self.dt("dt-2", 2, **change)
                self.assertIsNone(self.client.get(REVIEW).json()["match"])
                self.assertEqual(self.references(), [])

    def test_unassigned_review_can_match_an_unassigned_dt_but_not_a_ticket(self):
        self.review(task="")
        self.dt(task_id="")
        self.dt("dt-2", 2)
        self.assertEqual(self.client.get(REVIEW).json()["match"]["id"], "dt-1")
        self.assertEqual(self.references(), [])

    def test_blocked_and_unverified_results_remain_viewable_only(self):
        self.dt()
        for change in (dict(exit_code=None), dict(exit_code=139), dict(workspace_dirty=True),
                       dict(workspace_dirty=None), dict(verdict="BLOCK"), dict(verdict="ERROR"),
                       dict(suites=[dict(passed=0, skipped=1, failed=0)]),
                       dict(suites=[dict(passed=1, skipped=0, failed=1)])):
            with self.subTest(change=change):
                self.dt("dt-2", 2, report_patch=change)
                match = self.client.get(REVIEW).json()["match"]
                self.assertEqual((match["id"], match["verified"]), ("dt-2", False))
                self.assertEqual(self.references(), [])

    def test_latest_review_per_mr_only_and_task_and_site_isolation(self):
        self.dt()
        self.review(id="other", started=3, iid=8)
        self.review(id="r2", started=2)
        self.assertEqual([ref["review_id"] for ref in self.references()], ["other", "r2"])
        for change in (dict(status="running"), dict(status="partial"), dict(recommendation="REJECT"),
                       dict(stale=True), dict(head="b" * 40)):
            with self.subTest(change=change):
                self.review(id="r2", started=2, **change)
                self.assertEqual([ref["review_id"] for ref in self.references()], ["other"])
        self.review(id="r2", started=2, task="DTS002")
        self.review(id="r3", started=4, host="another.test")
        self.assertEqual([ref["review_id"] for ref in self.references()], ["other", "r1"])

    def test_launch_rechecks_review_and_rejects_client_overrides(self):
        self.assertTrue(self.client.get(REVIEW).json()["eligible"])
        with patch.object(runner, "run_remote_dt") as remote:
            for change in (dict(stale=True), dict(stale=None), dict(host="another.test"),
                           dict(status="partial"), dict(head=SHA[:8]), dict(head="a" * 64)):
                self.review(**change)
                self.assertFalse(self.client.get(REVIEW).json()["eligible"])
                self.assertEqual(self.client.post(REVIEW, json={}, headers=HEADERS).status_code, 409)
            self.review()
            self.assertEqual(self.client.post(REVIEW, json={}).status_code, 403)
            self.assertEqual(self.client.post(REVIEW, json={"branch": "main"}, headers=HEADERS).status_code, 422)
            self.assertEqual(self.client.get("/api/dt/by-review/missing").status_code, 404)
            remote.assert_not_called()

    def test_review_launch_pins_sha_and_task_even_without_approval(self):
        self.review(recommendation="NEEDS_REVIEW")

        async def fake(host, root, branch, uid, log):
            return dict(id=uid, branch=branch, commit_sha=branch, duration_ms=1,
                        exit_code=0, workspace_dirty=False, verdict="PASS", rules=[],
                        suites=[dict(passed=2, failed=0, skipped=0)])

        with patch.object(runner, "run_remote_dt", side_effect=fake) as remote:
            response = self.client.post(REVIEW, json={}, headers=HEADERS)
            self.assertEqual(response.status_code, 200, response.text)
            self.client.get("/api/dt/events")
            self.assertEqual(remote.await_args.args[:3], ("user@test", "/repo", SHA))
        uid = response.json()["id"]
        run = self.client.get("/api/dt/" + uid).json()
        self.assertEqual((run["project"], run["task_id"], run["codehub_host"]), (PROJECT, TASK, HOST))
        self.assertTrue(self.client.get(REVIEW).json()["match"]["verified"])
        self.assertEqual(self.references(), [])
