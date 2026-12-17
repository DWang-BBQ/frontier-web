"""Deterministic races and dependency checks without a real Codex or repository."""
import asyncio
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

from fastapi import HTTPException

from bridge.sdd import runner, schema
from bridge.sdd.service import CreateSdd, RunStep, SddStore, StepChat


class ReliabilityTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.config = {"projects": {"test": {"repo_path": tmp.name}}}
        self.store = SddStore(self.root / "runs", self.config)
        self.addCleanup(self.store.db.close)
        self.store.has_codex = self.store.has_git = True
        self.enterContext(patch.object(runner, "git_base_info", return_value=("main", "a" * 40)))
        self.agent = self.enterContext(patch.object(runner, "run_codex_step"))
        self.agent.return_value = schema.normalize_step("spec", {
            "title": "Test", "quality_gate": "PASS",
            "acceptance_criteria": [{"id": "AC-1", "criterion": "Expected"}],
        })
        self.uid = (await self.store.launch(CreateSdd(project="test", requirement="Example")))["id"]
        await self.wait()

    async def wait(self):
        await asyncio.gather(*list(self.store.jobs.values()), return_exceptions=True)
        await asyncio.sleep(0)

    def snapshot(self):
        return self.store.get(self.uid)

    def completed(self):
        run = self.snapshot()
        for index, step in enumerate(schema.STEPS):
            run["steps"][step].update(
                status="done", version=1, based_on={s + "_v": 1 for s in schema.STEPS[:index]},
            )
            if index:
                run["steps"][step]["data"] = schema.normalize_step(step, {})
        run["steps"]["design"]["data"]["scope_guard"]["allowed_paths"] = ["src/example.c"]
        run["current_step"] = "dt"
        self.store.save(run)

    async def conflict(self, call):
        with self.assertRaises(HTTPException) as raised:
            await call
        self.assertEqual(raised.exception.status_code, 409)
        return raised.exception.detail

    async def test_revision_invalidates_all_consumers_including_revise(self):
        self.completed()
        await self.store.chat(self.uid, "spec", StepChat(mode="revise", message="Update spec"))
        await self.wait()
        self.assertTrue(self.snapshot()["steps"]["design"]["stale"])
        await self.conflict(self.store.run_step(self.uid, "dt", RunStep()))
        await self.conflict(self.store.chat(self.uid, "dt", StepChat(mode="revise", message="Change")))
        self.assertEqual(self.store.snapshot()["runs"][0]["completed_steps"], 1)

    async def test_late_ask_cannot_overwrite_a_revision(self):
        started, finish = asyncio.Event(), asyncio.Event()

        async def answer(_):
            started.set()
            await finish.wait()
            return "Answer"

        with patch.object(runner, "run_codex_ask", side_effect=answer):
            asking = asyncio.create_task(self.store.chat(self.uid, "spec", StepChat(mode="ask", message="?")))
            await asyncio.wait_for(started.wait(), 2)
            try:
                await self.conflict(self.store.run_step(self.uid, "spec", RunStep()))
            finally:
                finish.set()
                await asking
        await self.store.run_step(self.uid, "spec", RunStep())
        await self.wait()
        self.assertEqual(self.snapshot()["steps"]["spec"]["version"], 2)
        self.assertEqual(self.snapshot()["revisions"][0]["answer"], "Answer")

    async def test_cancel_before_first_tick_is_terminal(self):
        await self.store.run_step(self.uid, "design", RunStep())
        await self.store.cancel(self.uid)
        self.assertEqual(self.snapshot()["steps"]["design"]["status"], "cancelled")
        self.assertFalse(self.store.jobs)

    async def test_review_interruption_keeps_documents_but_never_reuses_pass(self):
        self.completed()
        steps = self.snapshot()["steps"]
        self.agent.return_value = schema.normalize_step("review", {
            "summary": "ok", "checks": {key: "checked" for key in schema.REVIEW_AREAS}, "findings": [],
        })
        await self.store.review_design(self.uid, RunStep())
        await self.wait()
        self.assertEqual(self.snapshot()["design_review"]["data"]["decision"], "PASS")
        self.assertIn('"design_review"', schema.build_ask_prompt(self.snapshot(), "design", "Why?"))
        self.assertNotIn('"design_review"', schema.build_step_prompt(self.snapshot(), "review", []))
        modified = self.snapshot()
        modified["steps"]["design"]["version"] += 1
        self.assertNotIn('"design_review"', schema.build_ask_prompt(modified, "design", "Why?"))
        await self.store.review_design(self.uid, RunStep())
        attempt = self.snapshot()["design_review"]["attempt"]
        await self.conflict(self.store.review_design(self.uid, RunStep()))
        await self.store.cancel(self.uid, attempt)
        self.assertEqual(self.snapshot()["design_review"]["status"], "cancelled")
        self.assertEqual(self.snapshot()["steps"], steps)
        await self.conflict(self.store.run_step(self.uid, "dt", RunStep()))
        self.agent.side_effect = TimeoutError()
        await self.store.review_design(self.uid, RunStep())
        await self.conflict(self.store.cancel(self.uid, attempt))
        await self.wait()
        failed = self.snapshot()
        self.assertEqual(failed["design_review"]["status"], "failed")
        self.assertIsNone(failed["design_review"]["data"])
        self.assertEqual(failed["steps"], steps)
        await self.conflict(self.store.run_step(self.uid, "code", RunStep()))
        failed["design_review"]["status"] = "running"
        self.store.save(failed)
        restored = SddStore(self.root / "runs", self.config)
        self.addCleanup(restored.db.close)
        self.assertIn("中断", restored.get(self.uid)["design_review"]["error"])
        self.assertEqual(restored.get(self.uid)["steps"], steps)
        await self.conflict(restored.run_step(self.uid, "code", RunStep()))

    async def test_manual_depth_and_long_requirements(self):
        text = "算法需求" * 16000
        spec = self.snapshot()["steps"]["spec"]["data"]
        spec["domain_requirements"] = [{"id": "DR-1", "title": "A", "requirement": "B", "ac_ids": ["AC-1"]}]
        self.agent.return_value = spec
        result = await self.store.launch(CreateSdd(project="test", requirement=text, depth="full"))
        await self.wait()
        run = self.store.get(result["id"])
        self.assertEqual(run["steps"]["spec"]["data"]["depth"], "full")
        self.assertIn(text, self.agent.call_args.args[3])
        with self.assertRaises(ValueError):
            CreateSdd(project="test", requirement=text + "X")

    async def test_domain_to_design_and_observation_coverage(self):
        run = self.snapshot()
        spec = run["steps"]["spec"]["data"]
        spec["depth"] = "full"
        with self.assertRaisesRegex(ValueError, "AC-1"):
            schema.validate_links(run, "spec", spec)
        spec["domain_requirements"] = [{"id": "DR-1", "title": "A", "requirement": "B", "ac_ids": ["AC-1"]}]
        schema.validate_links(run, "spec", spec)
        data = schema.normalize_step("design", {
            "design_goal": "adjust", "solution": {"selected": "lookup"}, "flow": {"target": "apply"},
            "final_cps": [{"id": "CP-1", "file": "a.c", "change": "A", "ac_ids": ["AC-1"]},
                          {"id": "CP-2", "file": "b.c", "change": "B", "ac_ids": ["AC-1"]}],
            "test_plan": [{"cp_id": "CP-1", "ac_ids": ["AC-1"], "scenarios": ["normal"], "observation": "out"}],
        })
        with self.assertRaisesRegex(ValueError, "模块"):
            schema.validate_links(run, "design", data)
        data["architecture"] = [{"module": "A", "responsibility": "decode", "interface": "decode()"}]
        data["algorithms"] = [{"name": "avg", "formula": "sum/N", "parameters": "N", "precision": "", "boundaries": "N>0"}]
        with self.assertRaisesRegex(ValueError, "精度"):
            schema.validate_links(run, "design", data)
        data["algorithms"][0]["precision"] = "Q14"
        with self.assertRaisesRegex(ValueError, "CP-2"):
            schema.validate_links(run, "design", data)
        data["test_plan"].append({**data["test_plan"][0], "cp_id": "CP-2"})
        schema.validate_links(run, "design", data)
        data["test_plan"][1]["observation"] = ""
        with self.assertRaisesRegex(ValueError, "观测点"):
            schema.validate_links(run, "design", data)
        spec["acceptance_criteria"].append({"id": "AC-2", "criterion": "uncovered"})
        with self.assertRaisesRegex(ValueError, "AC-2"):
            schema.validate_links(run, "design", data)

    async def test_review_requires_supporting_evidence_and_valid_references(self):
        self.completed()
        run = self.snapshot()
        finding = {"area": "algorithm", "severity": "suggestion", "ac_id": "AC-1",
                   "cp_id": "CP-404", "evidence": "rounding unclear", "action": "specify"}
        result = schema.normalize_step("review", {
            "summary": "improve", "checks": {key: "evidence" for key in schema.REVIEW_AREAS}, "findings": [finding],
        })
        self.assertEqual(result["decision"], "PASS")
        with self.assertRaisesRegex(ValueError, "CP-404"):
            schema.validate_links(run, "review", result)
        result["findings"][0]["cp_id"] = ""
        schema.validate_links(run, "review", result)
        result["findings"][0]["evidence"] = ""
        with self.assertRaisesRegex(ValueError, "证据"):
            schema.validate_links(run, "review", result)

    async def test_failed_refresh_cannot_publish_a_new_version(self):
        self.completed()
        old = self.store.detail(self.uid)
        self.agent.return_value = {**old["steps"]["spec"]["data"], "title": "Broken"}
        await self.store.run_step(self.uid, "spec", RunStep())
        with patch.object(schema, "render_markdown", side_effect=ValueError("bad output")):
            await self.wait()
        run = self.store.detail(self.uid)
        self.assertEqual(run["steps"]["spec"]["version"], 1)
        self.assertEqual(run["title"], old["title"])
        self.assertEqual(run["markdowns"]["spec"], old["markdowns"]["spec"])
        self.assertEqual(run["status"], "failed")
        await self.conflict(self.store.run_step(self.uid, "dt", RunStep()))

    async def test_concurrent_preflight_cannot_queue_two_writers(self):
        self.completed()
        started, finish = asyncio.Event(), asyncio.Event()

        async def check(*args, **kwargs):
            started.set()
            await finish.wait()
            return "a" * 40

        with patch.object(runner, "check_branch_ready", side_effect=check), \
                patch.object(runner, "prepare_branch", new_callable=AsyncMock, side_effect=ValueError("stop")):
            first = asyncio.create_task(self.store.run_step(self.uid, "code", RunStep()))
            await asyncio.wait_for(started.wait(), 2)
            try:
                await asyncio.wait_for(self.conflict(self.store.run_step(self.uid, "code", RunStep())), .5)
            finally:
                finish.set()
                await first
                await self.wait()

    async def test_version_guard_and_default_decision_do_not_cross_versions(self):
        old = self.snapshot()
        self.completed()
        await self.conflict(self.store.run_step(self.uid, "spec", RunStep(expected_updated=old["updated"])))
        run = self.snapshot()
        spec = run["steps"]["spec"]
        spec["data"]["quality_gate"] = "BLOCK"
        self.store.save(run)
        await self.conflict(self.store.run_step(self.uid, "design", RunStep(accept_assumptions=True)))
        spec["data"]["quality_gate"] = "CLARIFY"
        spec["data"]["open_questions"] = [{"blocking": True, "id": "OQ-1", "question": "Q",
                                           "resolution": "", "default_assumption": "default"}]
        run["steps"]["design"]["assumptions_spec_v"] = 1
        self.store.save(run)
        self.assertTrue(self.store._check_inputs(run, "design"))
        self.agent.return_value = spec["data"]
        await self.store.run_step(self.uid, "spec", RunStep())
        await self.wait()
        await self.conflict(self.store.chat(self.uid, "design", StepChat(mode="revise", message="change")))
        self.assertEqual(self.snapshot()["steps"]["spec"]["version"], 2)

    async def test_missing_acceptance_criteria_cannot_be_waived(self):
        run = self.snapshot()
        for criteria in ([], [{"id": "AC-1", "criterion": "   "}]):
            run["steps"]["spec"]["data"].update(quality_gate="CLARIFY", acceptance_criteria=criteria)
            self.store.save(run)
            message = await self.conflict(self.store.run_step(self.uid, "design", RunStep(accept_assumptions=True)))
            self.assertIn("验收标准", message)

    async def test_restart_preserves_published_record_and_invalidates_dependents(self):
        self.completed()
        run = self.snapshot()
        run["current_step"] = "spec"
        run["steps"]["spec"]["status"] = "running"
        self.store.save(run)
        recovered = SddStore(self.store.home, self.config)
        self.addCleanup(recovered.db.close)
        detail = recovered.detail(self.uid)
        self.assertEqual(detail["status"], "failed")
        self.assertTrue(detail["steps"]["dt"]["stale"])
        self.assertEqual(detail["steps"]["spec"]["version"], 1)
        self.assertIn("中断", detail["steps"]["spec"]["error"])

    async def test_artifact_install_failure_restores_previous_files(self):
        before = self.snapshot()
        folder = self.store.home / self.uid
        old_json = (folder / "sdd.json").read_bytes()
        old_spec = (folder / "需求规格.md").read_bytes()
        original = Path.replace

        def fail_on_json(src, dest):
            if dest.name == "sdd.json":
                raise PermissionError("file busy")
            return original(src, dest)

        with patch.object(Path, "replace", fail_on_json), self.assertRaises(PermissionError):
            self.store.save({**before, "title": "not published"}, {"需求规格.md": "changed"})
        self.assertEqual((folder / "需求规格.md").read_bytes(), old_spec)
        self.assertEqual((folder / "sdd.json").read_bytes(), old_json)
        self.assertEqual(self.snapshot(), before)

    async def test_same_workspace_is_reserved_across_different_run_ids(self):
        self.completed()
        other = {**self.snapshot(), "id": "b" * 32}
        self.store.save(other)
        started, finish = asyncio.Event(), asyncio.Event()

        async def prepare(*args):
            started.set()
            await finish.wait()
            return str(self.root), "a" * 40, None

        with patch.object(runner, "check_branch_ready", return_value="a" * 40), \
                patch.object(runner, "prepare_branch", side_effect=prepare):
            await self.store.run_step(self.uid, "code", RunStep())
            await asyncio.wait_for(started.wait(), 2)
            await self.conflict(self.store.run_step(other["id"], "code", RunStep()))
            stop = asyncio.create_task(self.store.cancel(self.uid))
            await asyncio.sleep(0)
            finish.set()
            await asyncio.wait_for(stop, 2)
        self.assertTrue(self.snapshot()["git"]["branch_created"])
        self.assertEqual(self.snapshot()["status"], "cancelled")
        self.assertFalse(self.store.workspaces)
        self.assertTrue(self.snapshot()["steps"]["dt"]["stale"])

    async def test_empty_or_truncated_output_cannot_be_reported_as_success(self):
        for step in schema.SCHEMAS:
            with self.assertRaises(ValueError):
                schema.validate_shape(step, {})
        invalid = self.snapshot()["steps"]["spec"]["data"]
        invalid["quality_gate"] = "UNKNOWN"
        with self.assertRaisesRegex(ValueError, "quality_gate"):
            schema.validate_shape("spec", invalid)
        invalid["quality_gate"] = "PASS"
        invalid["open_questions"] = [{"id": "OQ-1", "blocking": "false", "question": "check",
                                      "default_assumption": "", "resolution": ""}]
        with self.assertRaisesRegex(ValueError, "blocking"):
            schema.validate_shape("spec", invalid)

    async def test_claimed_dt_coverage_requires_actual_linked_cases(self):
        self.completed()
        run = self.snapshot()
        data = {"cases": [{"id": "DT-1", "ac_ids": [], "cp_ids": []}],
                "coverage": [{"ac_id": "AC-1", "case_ids": [], "cp_ids": [], "covered": True}]}
        with self.assertRaisesRegex(ValueError, "AC-1"):
            schema.validate_links(run, "dt", data)
        data["coverage"][0]["covered"] = False
        schema.validate_links(run, "dt", data)
        data["coverage"][0]["case_ids"] = ["DT-404"]
        with self.assertRaisesRegex(ValueError, "DT-404"):
            schema.validate_links(run, "dt", data)

    async def test_previous_stop_request_cannot_cancel_a_new_attempt(self):
        await self.store.run_step(self.uid, "spec", RunStep())
        old = self.snapshot()["steps"]["spec"]["attempt"]
        await self.wait()
        await self.store.run_step(self.uid, "spec", RunStep())
        await self.conflict(self.store.cancel(self.uid, old))
        await self.wait()
        self.assertEqual(self.snapshot()["steps"]["spec"]["version"], 3)

    async def test_timed_out_revision_retains_prompt_until_success(self):
        self.agent.side_effect = TimeoutError()
        change = StepChat(mode="revise", message="preserve this instruction")
        await self.store.chat(self.uid, "spec", change)
        await self.wait()
        failed = self.snapshot()["steps"]["spec"]
        self.assertEqual(failed["pending_revision"], change.message)
        self.assertEqual(failed["status"], "failed")
        self.assertEqual(failed["version"], 1)
        self.agent.side_effect = None
        await self.store.chat(self.uid, "spec", change)
        await self.wait()
        updated = self.snapshot()
        self.assertEqual(updated["steps"]["spec"]["version"], 2)
        self.assertNotIn("pending_revision", updated["steps"]["spec"])
        self.assertEqual(len(updated["revisions"]), 1)
        self.assertEqual(updated["revisions"][0]["prompt"], change.message)
