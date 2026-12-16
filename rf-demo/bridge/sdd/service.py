"""Local SDD state store and FastAPI router mounted alongside Review."""
import asyncio
import json
import shutil
import sqlite3
import time
import uuid
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

from .. import runner
from . import runner as sdd_runner, schema as sdd_schema


class SddInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class CreateSdd(SddInput):
    project: str = Field(min_length=1, max_length=256)
    requirement: str = Field(min_length=1, max_length=8000)
    task_id: str = Field(default="", max_length=80)
    base_branch: str = Field(default="", max_length=120)
    branch: str = Field(default="", max_length=120)
    git_mode: Literal["repo", "worktree"] = "repo"


class RunStep(SddInput):
    accept_assumptions: bool = False
    git_mode: Literal["repo", "worktree"] | None = None
    branch: str = Field(default="", max_length=120)


class StepChat(SddInput):
    mode: Literal["ask", "revise"]
    message: str = Field(min_length=1, max_length=4000)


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


def _sync_run_status(run):
    steps = run["steps"]
    if any(s["status"] == "running" for s in steps.values()):
        run["status"] = "running"
    elif any(s["status"] == "failed" for s in steps.values()):
        run["status"] = "failed"
    elif all(s["status"] == "done" and not s["stale"] for s in steps.values()):
        run["status"] = "completed"
    elif any(s["status"] == "cancelled" for s in steps.values()) and not any(s["status"] == "done" for s in steps.values()):
        run["status"] = "cancelled"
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
        self.asking = set()
        self.version = 0
        for item in self.all():
            changed = False
            for step in sdd_schema.STEPS:
                if item["steps"][step]["status"] == "running":
                    item["steps"][step]["status"] = "failed"
                    item["steps"][step]["error"] = "本地服务曾中断，请重试该步骤。"
                    item["steps"][step]["ended"] = now()
                    changed = True
            if changed:
                _sync_run_status(item)
                self.save(item)

    def _folder(self, uid):
        folder = self.home / uid
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        return folder

    def _write_json(self, run):
        folder = self._folder(run["id"])
        (folder / "sdd.json").write_text(json.dumps(run, ensure_ascii=False, indent=2), encoding="utf-8")

    def save(self, run):
        _sync_run_status(run)
        run["updated"] = now()
        self._write_json(run)
        with self.db:
            self.db.execute("INSERT OR REPLACE INTO runs VALUES(?,?)", (run["id"], json.dumps(run, ensure_ascii=False)))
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
        cur = run["steps"][run["current_step"]]
        completed = sum(1 for s in run["steps"].values() if s["status"] == "done")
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

    def _refresh_files(self, run):
        folder = self.home / run["id"]
        run["files"] = [name for name in sdd_schema.FILES if (folder / name).is_file()]

    def _mark_downstream_stale(self, run, step):
        idx = sdd_schema.STEPS.index(step)
        label = sdd_schema.STEP_META[step]["label"]
        ver = run["steps"][step]["version"]
        for later in sdd_schema.STEPS[idx + 1:]:
            if run["steps"][later]["status"] == "done":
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
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc

        first_line = body.requirement.splitlines()[0].strip()[:48]
        run = {
            "schema_version": "sdd.v1",
            "id": uid,
            "project": body.project,
            "profile": cfg.profile,
            "task_id": body.task_id,
            "title": first_line or "新建 SDD 任务",
            "raw_requirement": body.requirement,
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

    async def run_step(self, uid: str, step: str, body: RunStep):
        if step not in sdd_schema.STEPS:
            raise HTTPException(404, "未知的 SDD 阶段。")
        run = self.get(uid)
        if uid in self.jobs and not self.jobs[uid].done():
            raise HTTPException(409, "当前已有步骤正在执行，请等待完成或先停止。")
        cfg = self.projects.get(run["project"])
        if not cfg or not self.has_codex or not self.has_git:
            raise HTTPException(409, "此项目或 Codex CLI 当前不可用。")
        try:
            cfg.check_repo()
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc

        idx = sdd_schema.STEPS.index(step)
        if idx > 0:
            prev = sdd_schema.STEPS[idx - 1]
            if run["steps"][prev]["status"] != "done" or not run["steps"][prev].get("data"):
                raise HTTPException(409, f"请先完成「{sdd_schema.STEP_META[prev]['label']}」。")

        if step == "design":
            open_blockers = sdd_schema.blocking_questions(run["steps"]["spec"].get("data"))
            if open_blockers and not body.accept_assumptions:
                raise HTTPException(
                    409,
                    f"需求规格仍有 {len(open_blockers)} 个阻断问题未答复，请先通过 Agent 修订答复，或确认按默认假设继续。",
                )

        if step == "code":
            if not run["git"].get("branch_created"):
                mode = body.git_mode or run["git"]["mode"]
                branch = body.branch or run["git"]["branch"]
                try:
                    await sdd_runner.check_branch_ready(cfg.repo_path, mode, run["git"]["base_branch"], branch)
                except ValueError as exc:
                    raise HTTPException(409, str(exc)) from exc
                run["git"]["mode"] = mode
                run["git"]["branch"] = branch
            else:
                # Re-running Step 3 on an already-created branch keeps the existing branch.
                workdir = run["git"].get("worktree_path") or cfg.repo_path
                try:
                    await sdd_runner.verify_branch(workdir, run["git"]["branch"])
                except ValueError as exc:
                    raise HTTPException(409, str(exc)) from exc

        self._start_step_task(cfg, run, step, accept_assumptions=body.accept_assumptions)
        return self.detail(uid)

    async def chat(self, uid: str, step: str, body: StepChat):
        if step not in sdd_schema.STEPS:
            raise HTTPException(404, "未知的 SDD 阶段。")
        run = self.get(uid)
        step_info = run["steps"][step]
        if step_info["status"] != "done" or not step_info.get("data"):
            raise HTTPException(409, "当前阶段还没有已生成的产物。")
        cfg = self.projects.get(run["project"])
        if not cfg or not self.has_codex:
            raise HTTPException(409, "此项目或 Codex CLI 当前不可用。")

        if body.mode == "ask":
            key = (uid, step)
            if key in self.asking:
                raise HTTPException(409, "当前阶段正在回答问题。")
            self.asking.add(key)
            try:
                diff_file = self.home / uid / "changes.diff"
                diff_text = diff_file.read_text(encoding="utf-8") if diff_file.is_file() else ""
                prompt = sdd_schema.build_ask_prompt(run, step, body.message, diff_text)
                answer = await sdd_runner.run_codex_ask(prompt)
                entry = {
                    "id": len(run["revisions"]) + 1,
                    "step": step,
                    "mode": "ask",
                    "prompt": body.message,
                    "answer": answer,
                    "version_after": step_info["version"],
                    "at": now(),
                }
                run["revisions"].append(entry)
                self.save(run)
                return entry
            except (OSError, ValueError, RuntimeError, TimeoutError) as exc:
                raise HTTPException(502, "Codex 未返回有效答复，请检查本机 CLI 和登录状态后重试。") from exc
            finally:
                self.asking.discard(key)

        # Revise mode triggers an asynchronous step re-run with revision instructions.
        if uid in self.jobs and not self.jobs[uid].done():
            raise HTTPException(409, "当前已有步骤正在执行，请等待完成或先停止。")
        if step == "code":
            workdir = run["git"].get("worktree_path") or cfg.repo_path
            try:
                await sdd_runner.verify_branch(workdir, run["git"]["branch"])
            except ValueError as exc:
                raise HTTPException(409, str(exc)) from exc
        self._start_step_task(cfg, run, step, revision_instruction=body.message)
        return {"queued": True, "step": step}

    def _start_step_task(self, cfg, run, step, revision_instruction="", accept_assumptions=False):
        meta = sdd_schema.STEP_META[step]
        init_stage = f"按意见修订{meta['label']}" if revision_instruction else f"启动 {meta['agent']}"
        run["current_step"] = step
        step_info = run["steps"][step]
        step_info["status"] = "running"
        step_info["started"] = now()
        step_info["ended"] = None
        step_info["error"] = ""
        step_info["stage"] = init_stage
        step_info["logs"] = [init_stage]
        self.save(run)
        task = asyncio.create_task(self._execute(cfg, run, step, revision_instruction, accept_assumptions))
        self.jobs[run["id"]] = task
        task.add_done_callback(lambda _: self.jobs.pop(run["id"], None))

    async def _execute(self, cfg, run, step, revision_instruction="", accept_assumptions=False):
        folder = self._folder(run["id"])
        step_info = run["steps"][step]

        def log(stage):
            if stage and stage != step_info["stage"]:
                step_info["stage"] = stage
                step_info["logs"] = (step_info["logs"] + [stage])[-40:]
                self.save(run)

        try:
            feature_docs, has_feat = sdd_runner.list_feature_docs(cfg)
            run["pre_knowledge"] = {"dir": cfg.feature_dir, "available": has_feat and bool(feature_docs), "count": len(feature_docs)}

            workdir = cfg.repo_path
            if step == "code":
                if not run["git"].get("branch_created"):
                    log(f"创建开发分支 {run['git']['branch']}")
                    workdir, base_sha, wt_path = await sdd_runner.prepare_branch(
                        cfg.repo_path, run["git"]["mode"], run["git"]["base_branch"], run["git"]["branch"], folder
                    )
                    run["git"]["base_sha"] = base_sha
                    run["git"]["branch_created"] = True
                    run["git"]["worktree_path"] = wt_path
                    self.save(run)
                else:
                    workdir = run["git"].get("worktree_path") or cfg.repo_path
                    await sdd_runner.verify_branch(workdir, run["git"]["branch"])
            elif step == "dt" and run["git"].get("worktree_path"):
                workdir = run["git"]["worktree_path"]

            diff_file = folder / "changes.diff"
            diff_text = diff_file.read_text(encoding="utf-8") if diff_file.is_file() else ""
            prompt = sdd_schema.build_step_prompt(
                run, step, feature_docs,
                revision_instruction=revision_instruction,
                diff_text=diff_text,
                accept_assumptions=accept_assumptions,
            )
            data = await sdd_runner.run_codex_step(step, workdir, folder, prompt, log)

            if step == "spec" and data.get("title"):
                run["title"] = data["title"]

            if step == "code":
                log("核验分支 Git Diff 与详设范围")
                allowed = ((run["steps"]["design"].get("data") or {}).get("scope_guard") or {}).get("allowed_paths") or []
                git_facts, _ = await sdd_runner.collect_git_facts(
                    workdir, run["git"]["base_sha"], run["git"]["branch"], allowed, folder
                )
                data["git_facts"] = git_facts

            prev_version = step_info["version"]
            step_info["version"] = prev_version + 1
            step_info["data"] = data
            step_info["status"] = "done"
            step_info["stale"] = False
            step_info["stale_reason"] = ""
            step_info["ended"] = now()
            step_info["stage"] = "已完成"
            step_info["based_on"] = {
                f"{s}_v": run["steps"][s]["version"]
                for s in sdd_schema.STEPS[:sdd_schema.STEPS.index(step)]
            }

            if revision_instruction:
                run["revisions"].append({
                    "id": len(run["revisions"]) + 1,
                    "step": step,
                    "mode": "revise",
                    "prompt": revision_instruction,
                    "answer": data.get("revision_note") or f"已根据意见更新为 v{step_info['version']}。",
                    "version_after": step_info["version"],
                    "at": now(),
                })

            self._mark_downstream_stale(run, step)
            md = sdd_schema.render_markdown(run, step)
            (folder / sdd_schema.STEP_META[step]["file"]).write_text(md, encoding="utf-8")
            self._refresh_files(run)
        except asyncio.CancelledError:
            step_info["status"] = "cancelled" if step_info["version"] == 0 else "done"
            step_info["ended"] = now()
            step_info["stage"] = "已停止"
            if step_info["version"] > 0:
                step_info["error"] = "本次修订已停止，保留上一版本产物。"
        except ValueError as exc:
            step_info["status"] = "failed" if step_info["version"] == 0 else "done"
            step_info["ended"] = now()
            step_info["error"] = str(exc)
        except TimeoutError:
            step_info["status"] = "failed" if step_info["version"] == 0 else "done"
            step_info["ended"] = now()
            step_info["error"] = "Codex 执行超时，请检查本机日志后重试。"
        except Exception as exc:
            step_info["status"] = "failed" if step_info["version"] == 0 else "done"
            step_info["ended"] = now()
            step_info["error"] = str(exc) or "步骤执行失败，请检查本机 Codex 登录状态与运行日志。"
        self._refresh_files(run)
        self.save(run)

    async def cancel(self, uid: str):
        job = self.jobs.get(uid)
        if job and not job.done():
            job.cancel()
            await asyncio.gather(job, return_exceptions=True)
        return self.snapshot()


def router():
    api = APIRouter(prefix="/api/sdd")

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
                    if not store.jobs:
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

    @api.post("/{uid}/steps/{step}/chat")
    async def chat(request: Request, uid: str, step: str, body: StepChat):
        return await request.app.state.sdd.chat(uid, step, body)

    @api.post("/{uid}/cancel")
    async def cancel(request: Request, uid: str):
        return await request.app.state.sdd.cancel(uid)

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
