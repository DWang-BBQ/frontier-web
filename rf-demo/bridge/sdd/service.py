"""Local SDD state store and FastAPI router mounted alongside Review."""
import asyncio
import json
import shutil
import sqlite3
import tempfile
import time
import uuid
from contextlib import contextmanager
from copy import deepcopy
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, model_validator

from .. import runner
from .attachments import MAX_CHARS, extract_attachment
from . import runner as sdd_runner, schema as sdd_schema


class SddInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class RequirementFile(SddInput):
    name: str = Field(min_length=1, max_length=255, pattern=r"^[^/\\\x00-\x1f]+$")
    text: str = Field(min_length=1, max_length=MAX_CHARS)


class CreateSdd(SddInput):
    project: str = Field(min_length=1, max_length=256)
    requirement: str = Field(default="", max_length=MAX_CHARS)
    attachments: list[RequirementFile] = Field(default_factory=list, max_length=8)
    depth: Literal["auto", "light", "standard", "full"] = "auto"
    task_id: str = Field(default="", max_length=80)
    base_branch: str = Field(default="", max_length=120)
    branch: str = Field(default="", max_length=120)
    git_mode: Literal["repo", "worktree"] = "repo"

    @model_validator(mode="after")
    def check_input(self):
        seen = set()
        for file in self.attachments:
            if file.name.lower() in seen or "\x00" in file.text:
                raise ValueError("附件重名或包含非文本内容。")
            seen.add(file.name.lower())
        combined = self.combined()
        if not combined or len(combined) > MAX_CHARS:
            raise ValueError("请输入需求或上传附件，合计不超过 64,000 字。")
        return self

    def combined(self):
        parts = [self.requirement] if self.requirement else []
        parts.extend(f"【需求附件 · {file.name}】\n{file.text}" for file in self.attachments)
        return "\n\n".join(parts)


class StepCommand(SddInput):
    expected_updated: int | None = None
    confirmed_workspace: str = Field(default="", max_length=64)


class RunStep(StepCommand):
    accept_assumptions: bool = False
    git_mode: Literal["repo", "worktree"] | None = None
    branch: str = Field(default="", max_length=120)


class StepChat(StepCommand):
    mode: Literal["ask", "revise"]
    message: str = Field(min_length=1, max_length=4000)


class StopStep(SddInput):
    attempt: str = Field(default="", max_length=32)


def now():
    return int(time.time() * 1000)


def _blank_steps():
    return {
        step: {
            "status": "pending",
            "version": 0,
            "stale": False,
            "stale_reason": "",
            "started": None,
            "ended": None,
            "stage": "",
            "logs": [],
            "error": "",
            "based_on": {},
            "data": None,
        }
        for step in sdd_schema.STEPS
    }


def _dependencies(run, step):
    return {f"{k}_v": run["steps"][k]["version"] for k in sdd_schema.STEPS[:sdd_schema.STEPS.index(step)]}


def _needs_review(run):
    # Opt in once per task. A later revision or a failed retry cannot inherit PASS.
    review = run.get("design_review")
    return bool(review) and not (
        review["status"] == "done" and review["based_on"] == _dependencies(run, "code")
        and review["data"]["decision"] == "PASS"
    )


def _review_running(run):
    return (run.get("design_review") or {}).get("status") == "running"


def _sync_run_status(run):
    steps = run["steps"]
    if _review_running(run) or any(s["status"] == "running" for s in steps.values()):
        run["status"] = "running"
    elif steps[run["current_step"]]["status"] == "cancelled":
        run["status"] = "cancelled"
    elif any(s["status"] == "failed" or s.get("error") for s in steps.values()):
        run["status"] = "failed"
    elif not _needs_review(run) and all(s["status"] == "done" and not s["stale"] for s in steps.values()):
        run["status"] = "completed"
    else:
        run["status"] = "waiting"


class SddStore:
    def __init__(self, home, config):
        self.home = Path(home).resolve()
        self.home.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.db = sqlite3.connect(self.home / "sdd.sqlite")
        self.db.execute("CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, data TEXT)")
        self.projects = {k: runner.Project(**v) for k, v in config.get("projects", {}).items()}
        self.has_codex = bool(shutil.which("codex"))
        self.has_git = bool(shutil.which("git"))
        self.jobs = {}
        self.pending = set()
        self.workspaces = {}
        self.version = 0
        for item in self.all():
            if _review_running(item):
                self._interrupted(item, "review", "本地服务曾中断，请重新检视。")
            for step in sdd_schema.STEPS:
                if item["steps"][step]["status"] == "running":
                    self._interrupted(item, step, "本地服务曾中断，请重试该步骤。")

    def _folder(self, uid):
        folder = self.home / uid
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        return folder

    def save(self, run, outputs=None):
        _sync_run_status(run)
        run["updated"] = max(now(), run.get("updated", 0) + 1)
        folder = self._folder(run["id"])
        outputs = dict(outputs or {})
        run["files"] = [name for name in sdd_schema.FILES if
                        name == "sdd.json" or name in outputs or (folder / name).is_file()]
        outputs["sdd.json"] = json.dumps(run, ensure_ascii=False, indent=2)
        # Stage before publishing; restore previous files if an install or DB commit fails.
        with tempfile.TemporaryDirectory(dir=folder) as tmp:
            stage = Path(tmp)
            for name, content in outputs.items():
                (stage / name).write_text(content, encoding="utf-8", newline="")
            installed = []
            try:
                with self.db:
                    self.db.execute("INSERT OR REPLACE INTO runs VALUES(?,?)",
                                    (run["id"], json.dumps(run, ensure_ascii=False)))
                    for name in outputs:
                        dest = folder / name
                        backup = stage / (name + ".bak")
                        if dest.exists():
                            shutil.copyfile(dest, backup)
                        (stage / name).replace(dest)
                        installed.append((dest, backup))
            except Exception:
                for dest, backup in reversed(installed):
                    if backup.exists():
                        backup.replace(dest)
                    else:
                        dest.unlink(missing_ok=True)
                raise
        self.version += 1

    def all(self):
        items = [json.loads(row[0]) for row in self.db.execute("SELECT data FROM runs ORDER BY rowid DESC")]
        return sorted(items, key=lambda entry: entry.get("started", 0), reverse=True)

    def get(self, uid):
        row = self.db.execute("SELECT data FROM runs WHERE id=?", (uid,)).fetchone()
        if not row:
            raise HTTPException(404, "找不到这次 SDD 运行。")
        return json.loads(row[0])

    def _summary(self, run):
        cur = run["design_review"] if _review_running(run) else run["steps"][run["current_step"]]
        completed = sum(1 for s in run["steps"].values() if s["status"] == "done" and not s["stale"] and not s["error"])
        return {
            "id": run["id"],
            "project": run["project"],
            "task_id": run.get("task_id", ""),
            "title": run["title"],
            "status": run["status"],
            "current_step": run["current_step"],
            "stage": cur.get("stage", ""),
            "completed_steps": completed,
            "branch": (run.get("git") or {}).get("branch", ""),
            "git_mode": (run.get("git") or {}).get("mode", "repo"),
            "started": run["started"],
            "updated": run.get("updated", run["started"]),
            "files": run.get("files", []),
        }

    def snapshot(self):
        proj_info = {}
        for key, cfg in self.projects.items():
            docs, has_feat = ([], False)
            try:
                cfg.check_repo()
                docs, has_feat = sdd_runner.list_feature_docs(cfg, limit=1)
                valid = True
            except ValueError:
                valid = False
            proj_info[key] = {
                "profile": cfg.profile,
                "base_branch": cfg.base_branch,
                "feature_dir": cfg.feature_dir,
                "has_feature_dir": has_feat and bool(docs),
                "valid": valid,
            }
        return {
            "codex": self.has_codex,
            "git": self.has_git,
            "projects": proj_info,
            "runs": [self._summary(r) for r in self.all()],
        }

    def detail(self, uid):
        run = self.get(uid)
        folder = self.home / uid
        markdowns = {}
        for step, meta in sdd_schema.STEP_META.items():
            md_path = folder / meta["file"]
            if md_path.is_file():
                markdowns[step] = md_path.read_text(encoding="utf-8")
            elif run["steps"][step].get("data"):
                markdowns[step] = sdd_schema.render_markdown(run, step)
        diff_file = folder / "changes.diff"
        diff_text = diff_file.read_text(encoding="utf-8") if diff_file.is_file() else ""
        return {**run, "markdowns": markdowns, "diff": diff_text[:180_000]}

    def _mark_downstream_stale(self, run, step):
        idx = sdd_schema.STEPS.index(step)
        label = sdd_schema.STEP_META[step]["label"]
        ver = run["steps"][step]["version"]
        for later in sdd_schema.STEPS[idx + 1:]:
            if run["steps"][later].get("data"):
                run["steps"][later]["stale"] = True
                run["steps"][later]["stale_reason"] = f"{label}已更新至 v{ver}"

    async def launch(self, body: CreateSdd):
        if body.project not in self.projects:
            raise HTTPException(400, "本地服务尚未配置这个项目。")
        cfg = self.projects[body.project]
        try:
            cfg.check_repo()
            if not self.has_codex or not self.has_git:
                raise ValueError("本机服务缺少 codex 或 git CLI。")
            base_branch, base_sha = await sdd_runner.git_base_info(cfg.repo_path, body.base_branch or cfg.base_branch)
            uid = uuid.uuid4().hex
            branch = body.branch or sdd_runner.default_branch_name(body.task_id, uid)
            if not sdd_runner.valid_branch_name(branch):
                raise ValueError("目标分支名不合法。")
            docs, has_feat = sdd_runner.list_feature_docs(cfg)
        except (OSError, ValueError, RuntimeError, TimeoutError) as exc:
            raise HTTPException(400, str(exc) or "读取基线失败，请检查 Git 工作区。") from exc

        first_line = (body.requirement or body.attachments[0].text).splitlines()[0].lstrip("# ").strip()[:48]
        run = {
            "schema_version": "sdd.v1",
            "id": uid,
            "project": body.project,
            "profile": cfg.profile,
            "task_id": body.task_id,
            "title": first_line or "新建 SDD 任务",
            "raw_requirement": body.combined(),
            "requirement_files": [{"name": f.name, "chars": len(f.text)} for f in body.attachments],
            "depth": body.depth,
            "git": {
                "mode": body.git_mode,
                "base_branch": base_branch,
                "base_sha": base_sha,
                "branch": branch,
                "branch_created": False,
                "worktree_path": None,
            },
            "pre_knowledge": {
                "dir": cfg.feature_dir,
                "available": has_feat and bool(docs),
                "count": len(docs),
            },
            "status": "running",
            "current_step": "spec",
            "started": now(),
            "updated": now(),
            "files": [],
            "steps": _blank_steps(),
            "revisions": [],
        }
        self._start_step_task(cfg, run, "spec")
        return {"id": uid}

    @contextmanager
    def _reserve(self, uid, expected_updated):
        # Claim before the first await, including Git preflight and read-only chat.
        if uid in self.pending or uid in self.jobs:
            raise HTTPException(409, "此任务正在执行或回答问题，请等待完成。")
        run = self.get(uid)
        if expected_updated is not None and expected_updated != run["updated"]:
            raise HTTPException(409, "任务已有更新，请刷新后再操作。")
        self.pending.add(uid)
        try:
            yield run
        finally:
            self.pending.discard(uid)

    def _check_inputs(self, run, step, accept=False):
        target = "code" if step == "review" else step
        for name in sdd_schema.STEPS[:sdd_schema.STEPS.index(target)]:
            entry = run["steps"][name]
            label = sdd_schema.STEP_META[name]["label"]
            if entry["status"] != "done" or not entry.get("data") or entry.get("error"):
                raise HTTPException(409, f"请先完成「{label}」。")
            if entry["stale"] or entry["based_on"] != _dependencies(run, name):
                raise HTTPException(409, f"「{label}」已过期，请先同步该步骤。")
        if step == "spec":
            return False
        if step in ("code", "dt") and _needs_review(run):
            raise HTTPException(409, "请先完成当前版本的设计检视，解决阻断项后再继续。")
        spec = run["steps"]["spec"]
        if spec["data"]["quality_gate"] == "BLOCK":
            raise HTTPException(409, "需求信息不足，请先修订需求规格。")
        criteria = spec["data"]["acceptance_criteria"]
        if not criteria or any(not item["criterion"].strip() for item in criteria):
            raise HTTPException(409, "请先补充验收标准，便于后续核对 DT 覆盖情况。")
        questions = sdd_schema.blocking_questions(spec["data"])
        if not questions:
            return False
        if any(not q["default_assumption"].strip() for q in questions):
            raise HTTPException(409, "存在没有默认假设的阻断问题，请先答复。")
        approved = run["steps"]["design"].get("assumptions_spec_v") == spec["version"]
        if not approved and not (step == "design" and accept):
            raise HTTPException(409, f"需求规格仍有 {len(questions)} 个阻断问题，请先答复或确认按默认假设继续。")
        return True

    async def run_step(self, uid: str, step: str, body: RunStep):
        if step not in sdd_schema.STEPS:
            raise HTTPException(404, "未知的 SDD 阶段。")
        with self._reserve(uid, body.expected_updated) as run:
            await self._queue(run, step, body)
            return self.detail(uid)

    async def review_design(self, uid, body):
        with self._reserve(uid, body.expected_updated) as run:
            await self._queue(run, "review", RunStep())
            return self.detail(uid)

    async def _queue(self, run, step, body, revision=""):
        cfg = self.projects.get(run["project"])
        if not cfg or not self.has_codex or not self.has_git:
            raise HTTPException(409, "此项目或 Codex CLI 当前不可用。")
        approved = self._check_inputs(run, step, body.accept_assumptions)
        git = run["git"]
        uid = run["id"]
        fingerprint = None
        try:
            cfg.check_repo()
            if step in ("code", "dt"):
                mode = git["mode"] if git["branch_created"] else body.git_mode or git["mode"]
                workdir = git.get("worktree_path") or cfg.repo_path
                if mode == "repo" or git["branch_created"]:
                    key = Path(workdir).resolve()
                    if key in self.workspaces:
                        raise HTTPException(409, "另一个任务正在使用同一工作区，请稍后再试。")
                    self.workspaces[key] = uid
                if not git["branch_created"]:
                    if step != "code" or revision:
                        raise HTTPException(409, "请先生成开发分支。")
                    branch = body.branch or git["branch"]
                    base = await sdd_runner.check_branch_ready(cfg.repo_path, mode, git["base_branch"], branch)
                    if base != git["base_sha"]:
                        raise HTTPException(409, "基线提交已变化，请按新基线创建任务，或恢复原基线后重试。")
                    git.update(mode=mode, branch=branch)
                else:
                    if step == "code":
                        facts, _ = await self._facts(run, workdir)
                        fingerprint = facts["fingerprint"]
                        previous = (run["steps"]["code"]["data"] or {}).get("git_facts")
                        changed = previous.get("fingerprint") != fingerprint if previous else bool(facts["changed_files"])
                        if changed and body.confirmed_workspace != fingerprint:
                            raise HTTPException(409, {
                                "reason": "workspace_changed", "fingerprint": fingerprint,
                                "message": "工作区与上次记录不同，可能含有手动修改或中断时留下的改动。"
                                           "请先核对 Git 差异。确认让 Codex 在当前改动上继续编码吗？",
                            })
                    else:
                        await sdd_runner.verify_branch(workdir, git["branch"], git["base_sha"])
            self._start_step_task(cfg, run, step, revision, approved, fingerprint)
        except (OSError, ValueError, RuntimeError, TimeoutError) as exc:
            raise HTTPException(409, str(exc) or "无法核验 Git 工作区，请检查后重试。") from exc
        finally:
            if uid not in self.jobs:
                self._release_workspace(uid)

    def _release_workspace(self, uid):
        for key, owner in list(self.workspaces.items()):
            if owner == uid:
                del self.workspaces[key]

    async def chat(self, uid: str, step: str, body: StepChat):
        if step not in sdd_schema.STEPS:
            raise HTTPException(404, "未知的 SDD 阶段。")
        with self._reserve(uid, body.expected_updated) as run:
            step_info = run["steps"][step]
            if not step_info.get("data"):
                raise HTTPException(409, "当前阶段还没有已生成的产物。")
            if body.mode == "revise":
                await self._queue(run, step, RunStep(confirmed_workspace=body.confirmed_workspace), body.message)
                return {"queued": True, "step": step}
            if not self.has_codex:
                raise HTTPException(409, "Codex CLI 当前不可用。")
            try:
                diff_file = self.home / uid / "changes.diff"
                diff_text = diff_file.read_text(encoding="utf-8") if diff_file.is_file() else ""
                prompt = sdd_schema.build_ask_prompt(run, step, body.message, diff_text)
                answer = await sdd_runner.run_codex_ask(prompt)
            except (OSError, ValueError, RuntimeError, TimeoutError) as exc:
                raise HTTPException(502, "Codex 未返回有效答复，请检查本机 CLI 和登录状态后重试。") from exc
            entry = {
                "id": len(run["revisions"]) + 1, "step": step, "mode": "ask",
                "prompt": body.message, "answer": answer, "version_after": step_info["version"], "at": now(),
            }
            run["revisions"].append(entry)
            self.save(run)
            return entry

    def _start_step_task(self, cfg, run, step, revision_instruction="", accept_assumptions=False, fingerprint=None):
        if step == "review":
            init_stage = "独立检视详细设计"
            run["current_step"] = "design"
            step_info = run["design_review"] = {"based_on": _dependencies(run, "code"), "data": None}
        else:
            meta = sdd_schema.STEP_META[step]
            init_stage = f"按意见修订{meta['label']}" if revision_instruction else f"启动 {meta['agent']}"
            run["current_step"] = step
            step_info = run["steps"][step]
        step_info["status"] = "running"
        step_info["attempt"] = uuid.uuid4().hex
        step_info["started"] = now()
        step_info["ended"] = None
        step_info["error"] = ""
        step_info["pending_revision"] = revision_instruction
        if step == "design":
            step_info["assumptions_spec_v"] = run["steps"]["spec"]["version"] if accept_assumptions else None
        step_info["stage"] = init_stage
        step_info["logs"] = [init_stage]
        self.save(run)
        task = asyncio.create_task(self._execute(cfg, run, step, revision_instruction, accept_assumptions, fingerprint))
        self.jobs[run["id"]] = task

        def finished(done):
            if self.jobs.get(run["id"]) is not done:
                return
            del self.jobs[run["id"]]
            self._release_workspace(run["id"])
            # A task cancelled before its first timeslice never enters _execute.
            if done.cancelled():
                self._interrupted(run, step, cancelled=True)
            elif done.exception() is not None:
                self._interrupted(run, step, "保存结果失败，请检查本机运行目录。")

        task.add_done_callback(finished)

    def _interrupted(self, run, step, message="", cancelled=False):
        stage = "已停止" if cancelled else "执行失败"
        if step == "review":
            run["design_review"].update(status="cancelled" if cancelled else "failed", ended=now(),
                                        stage=stage, error=message or "检视已停止，原详设已保留。")
            self.save(run)
            return
        entry = run["steps"][step]
        if entry["version"]:
            message = (message or stage) + f" 保留 v{entry['version']} 供查看，请重试本步。"
        if step == "code" and run["git"]["branch_created"]:
            message = (message or stage) + " 工作区可能已有改动，请核对后再重试。"
        entry.update(status="cancelled" if cancelled else "failed", ended=now(), stage=stage, error=message)
        for later in sdd_schema.STEPS[sdd_schema.STEPS.index(step)+1:]:
            if run["steps"][later].get("data"):
                run["steps"][later].update(stale=True, stale_reason=sdd_schema.STEP_META[step]["label"] + stage)
        self.save(run)

    async def _prepare(self, cfg, run, folder):
        git = run["git"]
        workdir, _, wt_path = await sdd_runner.prepare_branch(
            cfg.repo_path, git["mode"], git["base_branch"], git["branch"], folder, git["base_sha"]
        )
        git.update(branch_created=True, worktree_path=wt_path)
        self.save(run)
        return workdir

    async def _facts(self, run, workdir):
        git = run["git"]
        allowed = run["steps"]["design"]["data"]["scope_guard"]["allowed_paths"]
        return await sdd_runner.collect_git_facts(workdir, git["base_sha"], git["branch"], allowed)

    async def _verify_diff(self, run, workdir, folder):
        facts, diff = await self._facts(run, workdir)
        saved = run["steps"]["code"]["data"]["git_facts"]
        path = folder / "changes.diff"
        if (not path.is_file() or path.read_text(encoding="utf-8") != diff or
                saved.get("fingerprint", facts["fingerprint"]) != facts["fingerprint"]):
            run["steps"]["code"].update(stale=True, stale_reason="工作区已变化，请先核对本地改动")
            raise ValueError("工作区与代码变更记录不一致，请先核对工作区并重新生成代码变更。")
        return diff

    async def _execute(self, cfg, run, step, revision_instruction, accept_assumptions, fingerprint):
        folder = self._folder(run["id"])
        entry = run["design_review"] if step == "review" else run["steps"][step]

        def log(stage):
            if stage and stage != entry["stage"]:
                entry["stage"] = stage
                entry["logs"] = (entry["logs"] + [stage])[-40:]
                self.save(run)

        try:
            git = run["git"]
            workdir = cfg.repo_path
            if step == "code" and not git["branch_created"]:
                log(f"创建开发分支 {git['branch']}")
                # A checkout must finish and be recorded even if the user stops here.
                preparing = asyncio.create_task(self._prepare(cfg, run, folder))
                try:
                    workdir = await asyncio.shield(preparing)
                except asyncio.CancelledError:
                    await asyncio.gather(preparing, return_exceptions=True)
                    raise
            elif step in ("code", "dt"):
                workdir = git.get("worktree_path") or cfg.repo_path
            if step == "code":
                before, _ = await self._facts(run, workdir)
                if (fingerprint and fingerprint != before["fingerprint"]) or (not fingerprint and before["changed_files"]):
                    raise ValueError("准备期间工作区发生变化，未启动编码，请核对后重试。")

            feature_docs, has_feat = sdd_runner.list_feature_docs(cfg)
            run["pre_knowledge"] = {"dir": cfg.feature_dir, "available": has_feat and bool(feature_docs), "count": len(feature_docs)}
            diff_text = await self._verify_diff(run, workdir, folder) if step == "dt" else ""
            prompt = sdd_schema.build_step_prompt(
                run, step, feature_docs, revision_instruction=revision_instruction,
                diff_text=diff_text, accept_assumptions=accept_assumptions,
            )
            data = await sdd_runner.run_codex_step(step, workdir, folder, prompt, log)
            if step == "spec" and run.get("depth", "auto") != "auto":
                data["depth"] = run["depth"]
            sdd_schema.validate_links(run, step, data)
            if step == "review":
                candidate = deepcopy(run)
                candidate["design_review"].update(status="done", data=data, ended=now(), stage="检视完成")
                self.save(candidate)
                return
            outputs = {}
            if step == "code":
                log("核验分支 Git Diff 与详设范围")
                facts, diff = await self._facts(run, workdir)
                if not facts["changed_files"]:
                    raise ValueError("未检测到代码改动，请核对工作区后重试。")
                data["git_facts"] = facts
                outputs["changes.diff"] = diff
            elif step == "dt":
                await self._verify_diff(run, workdir, folder)

            # Build a candidate separately: a rendering or write error must not
            # change the last published version, title, diff or revision history.
            candidate = deepcopy(run)
            if step == "spec" and data.get("title"):
                candidate["title"] = data["title"]
            result = candidate["steps"][step]
            result.update(version=entry["version"] + 1, data=data, status="done", stale=False,
                          stale_reason="", ended=now(), stage="已完成", based_on=_dependencies(run, step))
            result.pop("pending_revision", None)
            if revision_instruction:
                candidate["revisions"].append({
                    "id": len(run["revisions"]) + 1, "step": step, "mode": "revise",
                    "prompt": revision_instruction,
                    "answer": data.get("revision_note") or f"已根据意见更新为 v{result['version']}。",
                    "version_after": result["version"], "at": now(),
                })
            self._mark_downstream_stale(candidate, step)
            outputs[sdd_schema.STEP_META[step]["file"]] = sdd_schema.render_markdown(candidate, step)
            self.save(candidate, outputs)
        except asyncio.CancelledError:
            self._interrupted(run, step, cancelled=True)
        except TimeoutError:
            self._interrupted(run, step, "执行超时，请检查本机日志后重试。")
        except Exception as exc:
            self._interrupted(run, step, str(exc) or "步骤执行失败，请检查本机 Codex 登录状态与运行日志。")

    async def cancel(self, uid: str, attempt=""):
        job = self.jobs.get(uid)
        if job and not job.done():
            run = self.get(uid)
            current = run["design_review"] if _review_running(run) else run["steps"][run["current_step"]]
            if attempt and attempt != current.get("attempt"):
                raise HTTPException(409, "当前已是新一轮执行，未停止，请刷新后确认。")
            if not job.cancelling():
                job.cancel()
            await asyncio.gather(job, return_exceptions=True)
        return self.snapshot()


def router():
    api = APIRouter(prefix="/api/sdd")
    api.post("/attachments/{kind}/extract")(extract_attachment)

    @api.get("")
    async def snapshot(request: Request):
        return request.app.state.sdd.snapshot()

    @api.get("/events")
    async def events(request: Request):
        async def stream():
            store = request.app.state.sdd
            version = -1
            while True:
                if version != store.version:
                    version = store.version
                    yield "data: " + json.dumps(store.snapshot(), ensure_ascii=False) + "\n\n"
                if not store.jobs and version == store.version:
                    break
                await asyncio.sleep(0.35)
        return StreamingResponse(stream(), media_type="text/event-stream", headers={"X-Accel-Buffering": "no"})

    @api.post("")
    async def start(request: Request, body: CreateSdd):
        return await request.app.state.sdd.launch(body)

    @api.get("/{uid}")
    async def detail(request: Request, uid: str):
        return request.app.state.sdd.detail(uid)

    @api.post("/{uid}/steps/{step}/run")
    async def run_step(request: Request, uid: str, step: str, body: RunStep):
        return await request.app.state.sdd.run_step(uid, step, body)

    @api.post("/{uid}/design-review")
    async def review_design(request: Request, uid: str, body: StepCommand):
        return await request.app.state.sdd.review_design(uid, body)

    @api.post("/{uid}/steps/{step}/chat")
    async def chat(request: Request, uid: str, step: str, body: StepChat):
        return await request.app.state.sdd.chat(uid, step, body)

    @api.post("/{uid}/cancel")
    async def cancel(request: Request, uid: str, body: StopStep | None = None):
        return await request.app.state.sdd.cancel(uid, body.attempt if body else "")

    @api.get("/{uid}/files/{name}")
    async def artifact(request: Request, uid: str, name: str):
        store = request.app.state.sdd
        run = store.get(uid)
        if name not in sdd_schema.FILES or name not in run.get("files", []):
            raise HTTPException(404)
        file = store.home / uid / name
        if not file.is_file() or file.resolve().parent != store.home / uid:
            raise HTTPException(404)
        return FileResponse(file, filename=name, media_type="application/octet-stream")

    return api
