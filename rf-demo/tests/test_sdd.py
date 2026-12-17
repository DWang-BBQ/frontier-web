"""Offline SDD bridge tests with a real temporary Git repo and mocked Codex CLI."""
import asyncio
import json
import subprocess
import sys
import tempfile
import unittest
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from bridge import runner
from bridge.sdd import runner as sdd_runner
from bridge.service import create_app

PROJECT = "RF-Lab/PIMC"
HEADERS = {"X-Frontier": "sdd"}
API = "/api/sdd"

FAKE_CODEX = r"""
import json, sys
from pathlib import Path

args = sys.argv[1:]
prompt = sys.stdin.read()

if "--output-schema" not in args:
    print("Ask答复：基于当前产物核实，锁外调用 XhacSendIpc 避免死锁。")
    sys.exit(0)

sandbox = args[args.index("--sandbox") + 1]
out_path = Path(args[args.index("--output-last-message") + 1])
schema_name = Path(args[args.index("--output-schema") + 1]).name

print(json.dumps({"type": "thread.started"}), flush=True)
print(json.dumps({"type": "turn.started"}), flush=True)

if "spec" in schema_name:
    assert sandbox == "read-only"
    assert "docs/feature/pimc.md" in prompt
    resolved = "【本轮修订指令】" in prompt
    payload = {
        "title": "PIMC 节能退出增加 IPC 冲突检查",
        "depth": "standard",
        "domain_requirements": [{"id": "DR-001", "title": "冲突保护", "requirement": "同通道不重复下发", "ac_ids": ["AC-001"]}],
        "feasibility": "可复用现有通道状态位",
        "quality_gate": "PASS" if resolved else "CLARIFY",
        "quality_summary": "已闭环待澄清问题" if resolved else "有 1 个阻断问题",
        "targets": ["8211"],
        "problem": {"current": "直接发 IPC", "expected": "发送前查冲突", "delta": "新增前置冲突检查"},
        "acceptance_criteria": [
            {"id": "AC-001", "scenario": "冲突拦截", "criterion": "冲突时返回 ERR_IPC_CONFLICT", "scope": "8211"}
        ],
        "non_goals": ["不改 xhac 底层驱动"],
        "open_questions": [
            {
                "id": "OQ-001",
                "blocking": True,
                "question": "冲突时返回什么错误码？",
                "default_assumption": "返回 ERR_IPC_CONFLICT",
                "resolution": "返回 ERR_IPC_CONFLICT" if resolved else "",
            }
        ],
        "impact": {
            "primary_feature": "PIMC",
            "feature_docs": ["docs/feature/pimc.md"],
            "scenarios": ["IPC Conflict"],
            "flows": ["pimc_exit"],
            "modules": ["pimc"],
        },
        "candidate_cps": [
            {"id": "CCP-001", "module": "pimc", "file": "src/pimc_exit.c", "symbol": "PimcEnergyExit", "reason": "退出入口", "evidence": "verified_code"}
        ],
        "revision_note": "已关闭 OQ-001 并更新为 PASS" if resolved else "",
    }
elif "design" in schema_name:
    assert sandbox == "read-only"
    revised = "【本轮修订指令】" in prompt
    payload = {
        "design_goal": "以短锁占位方式前置 IPC 冲突检查",
        "architecture": [{"module": "pimc", "responsibility": "检查冲突", "interface": "PimcEnergyExit(ch)"}],
        "data_structures": [{"name": "flag", "fields": "BUSY / IDLE", "lifetime": "请求至 ACK"}],
        "algorithms": [],
        "reuse": [{"mechanism": "g_auiPimcIpcFlag", "location": "src/pimc_exit.c", "usage": "复用标志位"}],
        "solution": {"selected": "短锁占位检查", "rationale": "改动收口且不持锁发 IPC", "alternatives": []},
        "flow": {"current": "PimcEnergyExit -> XhacSendIpc", "target": "PimcEnergyExit -> [短锁占位] -> 解锁 -> XhacSendIpc"},
        "final_cps": [
            {
                "id": "CP-001",
                "from_ccp": ["CCP-001"],
                "ac_ids": ["AC-001"],
                "module": "pimc",
                "file": "src/pimc_exit.c",
                "symbol": "PimcEnergyExit",
                "change": "短锁内检测冲突并置位，解锁后发 IPC，失败回滚",
                "exception": "失败回滚 IDLE",
                "compatibility": "仅 8211 生效",
            }
        ],
        "state_contracts": [
            {
                "resource": "g_auiPimcIpcFlag",
                "kind": "shared_state",
                "contexts": ["主控任务", "ACK 回调"],
                "lifecycle": {
                    "init": "Init 清 0",
                    "acquire": "短锁内检查 IDLE 置 BUSY",
                    "release": "ACK 回调清 0",
                    "fault_cleanup": "发送失败或超时强清 0",
                },
                "concurrency_rule": "短锁占位，解锁后再调 XhacSendIpc，禁止嵌套锁",
            }
        ],
        "scope_guard": {
            "allowed_paths": ["src/pimc_exit.c"],
            "forbidden": ["禁止修改 xhac"],
            "invariants": ["无冲突路径行为不变"],
        },
        "dfx": [{"aspect": "concurrency", "impact": "多线程访问状态位", "mitigation": "短锁保护"}],
        "test_plan": [{"cp_id": "CP-001", "ac_ids": ["AC-001"], "scenarios": ["冲突拦截"], "observation": "返回码与标志位"}],
        "risks": ["已按修订补充超时清理说明"] if revised else [],
        "revision_note": "补充超时清理风险说明" if revised else "",
    }
elif "review" in schema_name:
    assert sandbox == "read-only"
    assert "独立设计检视员" in prompt and "DR-001" in prompt and "CP-001" in prompt
    fixed = "已按修订补充超时清理说明" in prompt
    payload = {
        "summary": "覆盖完整" if fixed else "还需核对超时恢复",
        "checks": {"requirements": "AC-001 有对应设计", "algorithm": "未改变数值计算",
                   "engineering": "发送在锁外", "verification": "检查超时分支"},
        "findings": [] if fixed else [{"area": "verification", "severity": "blocker", "ac_id": "AC-001",
                                       "cp_id": "CP-001", "evidence": "缺少超时恢复测试", "action": "验证超时状态清理"}],
    }
elif "code" in schema_name:
    assert sandbox == "workspace-write"
    target = Path("src/pimc_exit.c")
    target.write_text(target.read_text(encoding="utf-8") + "\n// conflict check added\n", encoding="utf-8")
    if Path("TRIGGER_OUT_OF_SCOPE").exists():
        Path("src/extra.c").write_text("// out of scope file\n", encoding="utf-8")
    print(json.dumps({"type": "item.completed", "item": {"type": "file_change", "changes": [{"path": "src/pimc_exit.c"}]}}), flush=True)
    payload = {
        "summary": "已在分支完成冲突检查与失败回滚",
        "cp_results": [{"cp_id": "CP-001", "status": "implemented", "files": ["src/pimc_exit.c"], "note": "已落盘"}],
        "checks": [{"command": "syntax-check", "status": "passed", "note": "ok"}],
        "notes": [],
        "revision_note": "",
    }
else:
    assert sandbox == "read-only"
    assert "conflict check added" in prompt
    payload = {
        "summary": "覆盖全部 1 条 AC 与 CP-001",
        "coverage": [{"ac_id": "AC-001", "cp_ids": ["CP-001"], "case_ids": ["DT-001"], "covered": True}],
        "cases": [
            {
                "id": "DT-001",
                "title": "BUSY 态拦截重复 IPC",
                "kind": "abnormal",
                "ac_ids": ["AC-001"],
                "cp_ids": ["CP-001"],
                "precondition": "8211 且 Flag=BUSY",
                "trigger": "调用 PimcEnergyExit(0)",
                "before_behavior": "直接发送 IPC",
                "expected_behavior": "跳过发送并返回 ERR_IPC_CONFLICT",
                "observation": "返回码 == ERR_IPC_CONFLICT",
            }
        ],
        "code_gaps": [],
        "revision_note": "",
    }

out_path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
print(json.dumps({"type": "turn.completed"}), flush=True)
"""


def _git(repo, *args):
    subprocess.run(["git", *args], cwd=repo, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


class SddBridgeTest(unittest.TestCase):
    def setUp(self):
        scope = ExitStack()
        self.addCleanup(scope.close)
        self.root = Path(scope.enter_context(tempfile.TemporaryDirectory()))
        self.repo = self.root / "repo"
        self.repo.mkdir()
        (self.repo / "docs" / "feature").mkdir(parents=True)
        (self.repo / "docs" / "feature" / "pimc.md").write_text("# PIMC Energy Saving\n", encoding="utf-8")
        (self.repo / "src").mkdir()
        (self.repo / "src" / "pimc_exit.c").write_text("int PimcEnergyExit(int ch) { return 0; }\n", encoding="utf-8")
        _git(self.repo, "init", "-b", "main")
        _git(self.repo, "config", "user.name", "Test")
        _git(self.repo, "config", "user.email", "test@example.com")
        _git(self.repo, "add", ".")
        _git(self.repo, "commit", "-m", "init")

        self.fake_codex = self.root / "fake_codex.py"
        self.fake_codex.write_text(FAKE_CODEX, encoding="utf-8")

        real_tool = runner.tool

        def patched_tool(name):
            if name == "codex":
                return [sys.executable, str(self.fake_codex)]
            return real_tool(name)

        scope.enter_context(patch.object(runner, "tool", side_effect=patched_tool))
        self.config = {"host": "codehub.example.com", "projects": {PROJECT: {"repo_path": str(self.repo)}}}
        self.app = create_app(self.root / ".review", self.config, sdd_home=self.root / ".sdd")
        self.client = scope.enter_context(TestClient(self.app, base_url="http://127.0.0.1:8765"))
        self.app.state.sdd.has_codex = True
        self.app.state.sdd.has_git = True

    def post(self, path="", body=None):
        return self.client.post(API + path, json=body or {}, headers=HEADERS)

    def wait(self):
        with self.client.stream("GET", API + "/events") as stream:
            snaps = [json.loads(line[6:]) for line in stream.iter_lines() if line.startswith("data: ")]
        return snaps[-1]

    def test_security_and_validation_boundaries(self):
        self.assertEqual(self.client.post(API, json={"project": PROJECT, "requirement": "x"}).status_code, 403)
        self.assertEqual(self.client.get(API, headers={"Origin": "https://evil.test"}).status_code, 403)
        self.assertEqual(self.post("", {"project": "unknown", "requirement": "x"}).status_code, 400)
        self.assertEqual(self.post("", {"project": PROJECT, "requirement": "x", "branch": "../bad"}).status_code, 400)
        self.assertEqual(self.post("", {"project": PROJECT, "requirement": "x", "extra": 1}).status_code, 422)
        self.assertFalse(sdd_runner.valid_branch_name("sdd/a..b"))
        self.assertTrue(sdd_runner.valid_branch_name("sdd/req-019-ipc"))

    def test_repo_path_requires_the_worktree_root(self):
        branch, _ = asyncio.run(sdd_runner.git_base_info(str(self.repo)))
        self.assertEqual(branch, "main")
        for path in (self.repo / "src", self.repo / ".git"):
            with self.subTest(path=path), self.assertRaisesRegex(ValueError, "Git 工作区根目录"):
                asyncio.run(sdd_runner.git_base_info(str(path)))

    def test_ownership_failure_is_not_a_path_error(self):
        error = "fatal: detected dubious ownership in repository at '/private/path'"
        with patch.object(sdd_runner, "_git", return_value=(128, "", error)) as git:
            result = self.post("", {"project": PROJECT, "attachments": [{"name": "a.md", "text": "需求"}]})
        self.assertEqual(result.status_code, 400)
        self.assertIn("仓库所有者", result.json()["detail"])
        self.assertNotIn("/private/path", result.text)
        git.assert_awaited_once()
        self.assertEqual(self.client.get(API).json()["runs"], [])

    def test_attachment_only_requirement_and_document_boundaries(self):
        files = [{"name": "a.md", "text": "# 需求说明\n要求一"}, {"name": "b.txt", "text": "补充条件"}]
        for invalid in [[], files * 2, [{"name": "../a.md", "text": "x"}],
                        [{"name": "empty.md", "text": " "}], [{"name": "a.md", "text": "x" * 64000}]]:
            self.assertEqual(self.post("", {"project": PROJECT, "attachments": invalid}).status_code, 422)
        created = self.post("", {"project": PROJECT, "attachments": files})
        self.assertEqual(created.status_code, 200, created.text)
        uid = created.json()["id"]
        self.wait()
        run = self.client.get(f"{API}/{uid}").json()
        self.assertEqual(run["raw_requirement"], "【需求附件 · a.md】\n# 需求说明\n要求一\n\n【需求附件 · b.txt】\n补充条件")
        self.assertEqual(run["requirement_files"][1], {"name": "b.txt", "chars": 4})
        self.assertIn("【需求附件 · b.txt】", run["markdowns"]["spec"])
        url = API + "/attachments/docx/extract"
        self.assertEqual(self.client.post(url, content=b"abc").status_code, 403)
        self.assertEqual(self.client.post(url, content=b"abc", headers=HEADERS).status_code, 400)
        self.assertEqual(self.client.post(url, content=b"0" * (8 * 1024**2 + 1), headers=HEADERS).status_code, 413)
        self.assertEqual(self.client.post(API + "/attachments/zip/extract", content=b"abc", headers=HEADERS).status_code, 400)

    def test_extract_docx_xlsx_pdf_locally(self):
        from io import BytesIO
        from docx import Document
        from openpyxl import Workbook
        from pypdf import PdfWriter

        def parse(kind, write):
            stream = BytesIO()
            write(stream)
            return self.client.post(API + f"/attachments/{kind}/extract", content=stream.getvalue(), headers=HEADERS)

        doc = Document()
        doc.add_heading("调压")
        table = doc.add_table(1, 2)
        table.cell(0, 0).text = "DR-01"
        table.cell(0, 1).text = "保持"
        doc.add_paragraph("补充说明")
        self.assertEqual(parse("docx", doc.save).json()["text"], "调压\nDR-01\t保持\n补充说明")
        book = Workbook()
        book.active.title = "需求"
        book.active.append(["REQ-01", None, "测试"])
        book.create_sheet("隐藏数据").sheet_state = "hidden"
        book["隐藏数据"].append(["ignored"])
        self.assertEqual(parse("xlsx", book.save).json()["text"], "工作表 · 需求\nREQ-01\t\t测试")
        pdf = PdfWriter()
        pdf.add_blank_page(width=100, height=100)
        self.assertEqual(parse("pdf", pdf.write).status_code, 400)
        pdf.encrypt("demo")
        self.assertIn("解密", parse("pdf", pdf.write).json()["detail"])

    def test_full_four_step_flow_main_repo_soft_gate_and_scope_guard(self):
        snap = self.client.get(API).json()
        self.assertTrue(snap["projects"][PROJECT]["has_feature_dir"])

        # Commit the fixture before the task pins its base.
        (self.repo / "TRIGGER_OUT_OF_SCOPE").write_text("1", encoding="utf-8")
        _git(self.repo, "add", "TRIGGER_OUT_OF_SCOPE")
        _git(self.repo, "commit", "-m", "marker")

        # Launch Step 1 (spec)
        res = self.post("", {"project": PROJECT, "requirement": "增加 IPC 冲突检查", "task_id": "REQ-019", "branch": "sdd/req-019-main"})
        self.assertEqual(res.status_code, 200, res.text)
        uid = res.json()["id"]
        self.wait()

        detail = self.client.get(f"{API}/{uid}").json()
        self.assertEqual(detail["steps"]["spec"]["status"], "done")
        self.assertEqual(detail["steps"]["spec"]["data"]["quality_gate"], "CLARIFY")
        self.assertIn("需求规格.md", detail["files"])
        self.assertEqual(self.client.get(f"{API}/{uid}/files/.schema-spec.json").status_code, 404)

        # Soft gate blocks Step 2 until OQ resolved or accept_assumptions=True
        self.assertEqual(self.post(f"/{uid}/steps/design/run", {}).status_code, 409)

        # Ask mode does not bump version
        ask = self.post(f"/{uid}/steps/spec/chat", {"mode": "ask", "message": "说明一下锁设计"})
        self.assertEqual(ask.status_code, 200)
        self.assertIn("XhacSendIpc", ask.json()["answer"])

        # Revise Step 1 closes OQ-001 and bumps to v2
        rev = self.post(f"/{uid}/steps/spec/chat", {"mode": "revise", "message": "返回 ERR_IPC_CONFLICT"})
        self.assertEqual(rev.status_code, 200)
        self.wait()
        detail = self.client.get(f"{API}/{uid}").json()
        self.assertEqual(detail["steps"]["spec"]["version"], 2)
        self.assertEqual(detail["steps"]["spec"]["data"]["quality_gate"], "PASS")

        # Step 2 (design) includes state_contracts lifecycle table
        self.assertEqual(self.post(f"/{uid}/steps/design/run", {}).status_code, 200)
        self.wait()
        detail = self.client.get(f"{API}/{uid}").json()
        self.assertEqual(detail["steps"]["design"]["status"], "done")
        self.assertIn("共享状态生命周期与并发契约", detail["markdowns"]["design"])

        # Dirty main repo blocks Step 3 in repo mode
        dirty_flag = self.repo / "DIRTY_WORK"
        dirty_flag.write_text("1", encoding="utf-8")
        self.assertEqual(self.post(f"/{uid}/steps/code/run", {}).status_code, 409)
        dirty_flag.unlink()

        # Step 3 (code) creates branch in main repo, leaves working tree uncommitted, detects out-of-scope file
        self.assertEqual(self.post(f"/{uid}/steps/code/run", {}).status_code, 200)
        self.wait()
        detail = self.client.get(f"{API}/{uid}").json()
        self.assertEqual(detail["steps"]["code"]["status"], "done")
        self.assertTrue(detail["git"]["branch_created"])
        gf = detail["steps"]["code"]["data"]["git_facts"]
        self.assertEqual(gf["branch"], "sdd/req-019-main")
        self.assertEqual(gf["out_of_scope_files"], ["src/extra.c"])
        self.assertIn("conflict check added", detail["diff"])
        self.assertIn("out of scope file", detail["diff"])
        # Confirm branch is checked out and changes were NOT auto-committed
        cur_branch = subprocess.check_output(["git", "branch", "--show-current"], cwd=self.repo, text=True).strip()
        self.assertEqual(cur_branch, "sdd/req-019-main")
        porcelain = subprocess.check_output(["git", "status", "--porcelain"], cwd=self.repo, text=True).strip()
        self.assertTrue(bool(porcelain))

        # Step 4 (dt) consumes real diff and outputs pure behavioral DT cases
        self.assertEqual(self.post(f"/{uid}/steps/dt/run", {}).status_code, 200)
        self.wait()
        detail = self.client.get(f"{API}/{uid}").json()
        self.assertEqual(detail["status"], "completed")
        self.assertEqual(detail["steps"]["dt"]["data"]["cases"][0]["id"], "DT-001")
        self.assertIn("DT用例.md", detail["files"])
        self.assertIn("changes.diff", detail["files"])

        # Revising Step 2 marks Step 3 and Step 4 stale
        self.assertEqual(self.post(f"/{uid}/steps/design/chat", {"mode": "revise", "message": "补充超时清理"}).status_code, 200)
        self.wait()
        detail = self.client.get(f"{API}/{uid}").json()
        self.assertEqual(detail["steps"]["design"]["version"], 2)
        self.assertTrue(detail["steps"]["code"]["stale"])
        self.assertTrue(detail["steps"]["dt"]["stale"])

    def test_optional_worktree_mode_succeeds_even_with_dirty_main_repo(self):
        # Dirty the main repo intentionally
        (self.repo / "README.tmp").write_text("local wip\n", encoding="utf-8")

        res = self.post("", {"project": PROJECT, "requirement": "worktree 测试", "git_mode": "worktree", "branch": "sdd/wt-case"})
        self.assertEqual(res.status_code, 200, res.text)
        uid = res.json()["id"]
        self.wait()
        # Accept default assumptions via soft gate directly
        self.assertEqual(self.post(f"/{uid}/steps/design/run", {"accept_assumptions": True}).status_code, 200)
        self.wait()
        self.assertEqual(self.post(f"/{uid}/steps/code/run", {"git_mode": "worktree"}).status_code, 200)
        self.wait()

        detail = self.client.get(f"{API}/{uid}").json()
        self.assertEqual(detail["steps"]["code"]["status"], "done")
        self.assertTrue(detail["git"]["worktree_path"])
        # Main repo stayed on main untouched
        cur_branch = subprocess.check_output(["git", "branch", "--show-current"], cwd=self.repo, text=True).strip()
        self.assertEqual(cur_branch, "main")
        self.assertIn("conflict check added", detail["diff"])

    def launch_to_design(self):
        created = self.post("", {"project": PROJECT, "requirement": "验证版本一致性"})
        self.assertEqual(created.status_code, 200, created.text)
        uid = created.json()["id"]
        self.wait()
        res = self.post(f"/{uid}/steps/design/run", {"accept_assumptions": True})
        self.assertEqual(res.status_code, 200, res.text)
        self.wait()
        return uid

    def test_base_change_never_silently_retargets_branch(self):
        uid = self.launch_to_design()
        (self.repo / "new.c").write_text("new baseline\n", encoding="utf-8")
        _git(self.repo, "add", "new.c")
        _git(self.repo, "commit", "-m", "advance main")
        for mode in ("repo", "worktree"):
            res = self.post(f"/{uid}/steps/code/run", {"git_mode": mode})
            self.assertEqual(res.status_code, 409)
            self.assertIn("基线", res.json()["detail"])
        run = self.client.get(f"{API}/{uid}").json()
        self.assertFalse(run["git"]["branch_created"])
        self.assertEqual(subprocess.check_output(["git", "branch", "--show-current"], cwd=self.repo).strip(), b"main")

    def test_independent_design_review_and_revision(self):
        uid = self.launch_to_design()
        def detail():
            return self.client.get(f"{API}/{uid}").json()
        def review():
            version = detail()["updated"]
            self.assertEqual(self.post(f"/{uid}/design-review", {"expected_updated": version}).status_code, 200)
            self.wait()
            self.assertEqual(self.post(f"/{uid}/design-review", {"expected_updated": version}).status_code, 409)
            return detail()["design_review"]

        original = detail()
        self.assertIn("DR-001", original["markdowns"]["spec"])
        self.assertIn("模块与数据结构", original["markdowns"]["design"])
        self.assertEqual(review()["data"]["decision"], "REWORK")
        self.assertEqual(detail()["steps"], original["steps"])
        self.assertEqual(self.post(f"/{uid}/steps/code/run").status_code, 409)
        self.assertFalse(detail()["git"]["branch_created"])
        self.assertEqual(self.post(f"/{uid}/steps/design/chat", {"mode": "revise", "message": "补充超时验证"}).status_code, 200)
        self.wait()
        self.assertEqual(self.post(f"/{uid}/steps/code/run").status_code, 409)
        checked = review()
        self.assertEqual(checked["based_on"], {"design_v": 2, "spec_v": 1})
        self.assertEqual(checked["data"]["decision"], "PASS")
        self.assertEqual(self.post(f"/{uid}/steps/code/run").status_code, 200)
        self.wait()
        self.assertEqual(detail()["steps"]["code"]["status"], "done")
        self.assertEqual(self.post(f"/{uid}/steps/design/run").status_code, 200)
        self.wait()
        self.assertEqual(self.post(f"/{uid}/steps/code/chat", {"mode": "revise", "message": "update"}).status_code, 409)

    def test_manual_changes_or_switched_branch_block_dt(self):
        uid = self.launch_to_design()
        self.assertEqual(self.post(f"/{uid}/steps/code/run").status_code, 200)
        self.wait()
        before = self.client.get(f"{API}/{uid}").json()
        self.assertEqual(before["steps"]["design"]["assumptions_spec_v"], 1)
        _git(self.repo, "switch", "main")
        self.assertEqual(self.post(f"/{uid}/steps/dt/run").status_code, 409)
        self.assertEqual(self.post(f"/{uid}/steps/code/chat", {"mode": "revise", "message": "update"}).status_code, 409)
        _git(self.repo, "switch", before["git"]["branch"])
        self.assertEqual(self.post(f"/{uid}/steps/dt/run").status_code, 200)
        self.wait()
        self.assertEqual(self.client.get(f"{API}/{uid}").json()["status"], "completed")
        target = self.repo / "src/pimc_exit.c"
        target.write_text("local change\n", encoding="utf-8")
        with patch.object(sdd_runner, "run_codex_step") as codex:
            self.assertEqual(self.post(f"/{uid}/steps/dt/chat", {"mode": "revise", "message": "update"}).status_code, 200)
            self.wait()
            codex.assert_not_called()
        detail = self.client.get(f"{API}/{uid}").json()
        self.assertEqual(detail["status"], "failed")
        self.assertTrue(detail["steps"]["code"]["stale"])
        self.assertEqual(detail["steps"]["dt"]["version"], 1)
        self.assertEqual(detail["diff"], before["diff"])
        self.assertEqual(target.read_text(encoding="utf-8"), "local change\n")
        self.assertEqual(self.post(f"/{uid}/steps/dt/run").status_code, 409)
        # An acknowledgment applies only to the exact workspace that was shown.
        url = f"/{uid}/steps/code/run"
        conflict = self.post(url)
        self.assertEqual(conflict.status_code, 409)
        token = conflict.json()["detail"]["fingerprint"]
        target.write_text("another change\n", encoding="utf-8")
        again = self.post(url, {"confirmed_workspace": token})
        self.assertEqual(again.status_code, 409)
        self.assertEqual(target.read_text(encoding="utf-8"), "another change\n")
        self.assertEqual(self.post(url, {"confirmed_workspace": again.json()["detail"]["fingerprint"]}).status_code, 200)
        self.wait()
        refreshed = self.client.get(f"{API}/{uid}").json()
        self.assertEqual(refreshed["steps"]["code"]["version"], 2)
        self.assertIn("another change", refreshed["diff"])

    def test_git_reports_unicode_dotfiles_and_both_sides_of_a_rename(self):
        sha = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=self.repo, text=True).strip()
        moved = "src/新 文件.c"
        _git(self.repo, "mv", "src/pimc_exit.c", moved)
        (self.repo / ".config").write_text("local\n", encoding="utf-8")
        (self.repo / "未跟踪.c").write_text("新增\n", encoding="utf-8")
        facts, diff = asyncio.run(sdd_runner.collect_git_facts(
            self.repo, sha, "main", [moved, "config", "未跟踪.c"]))
        self.assertEqual(set(facts["out_of_scope_files"]), {"src/pimc_exit.c", ".config"})
        self.assertEqual(len(facts["changed_files"]), 4)
        self.assertIn(" b/" + moved, diff)
        self.assertIn("+新增", diff)
        self.assertFalse(sdd_runner._in_scope("src/pimc_exit.c", []))
        self.assertFalse(sdd_runner._in_scope("config", ["../config"]))
