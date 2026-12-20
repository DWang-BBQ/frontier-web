"""DT gate state store and FastAPI router backed by the remote Linux runner."""

import asyncio
import json
import posixpath
import sqlite3
import time
import uuid
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

from . import coverage, runner as dt_runner


def now():
    return int(time.time() * 1000)


class DtInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class StartDt(DtInput):
    project: str = Field(min_length=1, max_length=256)
    branch: str = Field(min_length=1, max_length=200)
    task_id: str = Field(default="", max_length=80)


class DtStore:
    def __init__(self, home, config):
        self.home = Path(home).resolve()
        self.home.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.db = sqlite3.connect(self.home / "dt.sqlite")
        self.db.execute("CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, data TEXT)")
        self.db.execute("CREATE INDEX IF NOT EXISTS runs_by_start ON runs(json_extract(data, '$.started'))")
        self.db.execute("""CREATE INDEX IF NOT EXISTS runs_by_task ON runs(
            json_extract(data, '$.project'), json_extract(data, '$.task_id'), json_extract(data, '$.started') DESC
        )""")
        cfg = config if isinstance(config, dict) else {}
        self.codehub_host = cfg.get("host", "")
        self.remotes = cfg.get("dt", {}) if isinstance(cfg.get("dt"), dict) else {}
        project_entries = cfg.get("projects", {}) if isinstance(cfg.get("projects"), dict) else {}
        self.project_dt = {
            name: entry.get("dt")
            for name, entry in project_entries.items()
            if isinstance(entry, dict) and isinstance(entry.get("dt"), dict)
        }
        self.projects = list(dict.fromkeys([*project_entries.keys(), *self.remotes.keys()]))
        self.jobs = {}
        self.busy = set()
        self.version = 0
        for run in self.all(limit=None):
            if run.get("status") == "running":
                self.save(
                    run,
                    status="failed",
                    stage="执行中断",
                    error="本地服务曾中断，请重新执行 DT。",
                    ended=now(),
                )

    def close(self):
        self.db.close()

    def save(self, run, report=None, **patch):
        if patch:
            run.update(patch)
        if report is not None:
            run["report"] = report
        with self.db:
            self.db.execute(
                "INSERT OR REPLACE INTO runs VALUES(?,?)",
                (run["id"], json.dumps(run, ensure_ascii=False)),
            )
        self.version += 1

    def all(self, limit=20):
        rows = self.db.execute("""
            SELECT data FROM runs ORDER BY json_extract(data, '$.started') DESC, rowid DESC LIMIT ?
        """, (-1 if limit is None else limit,))
        return [json.loads(row[0]) for row in rows]

    def get(self, uid):
        row = self.db.execute("SELECT data FROM runs WHERE id=?", (uid,)).fetchone()
        if not row:
            raise HTTPException(404, "找不到这次 DT 门禁记录。")
        return json.loads(row[0])

    def latest_for_task(self, project, task_id):
        # Select the attempt before checking its result or SHA. The UI snapshot
        # only covers 20 runs globally and cannot answer this query.
        row = self.db.execute("""
            SELECT data FROM runs
            WHERE json_extract(data, '$.project') = ? AND json_extract(data, '$.task_id') = ?
            ORDER BY json_extract(data, '$.started') DESC, rowid DESC LIMIT 1
        """, (project, task_id)).fetchone()
        return json.loads(row[0]) if row else None

    def summary(self, run):
        report = run.get("report")
        stats = run.get("stats") or ({"passed": 0, "failed": 0, "skipped": 0, "total": 0} if not report else None)
        if report:
            stats = {
                "passed": sum(s["passed"] for s in report["suites"]),
                "failed": sum(s["failed"] for s in report["suites"]),
                "skipped": sum(s["skipped"] for s in report["suites"]),
                "total": sum(s["passed"] + s["failed"] + s["skipped"] for s in report["suites"]),
                "verdict": report["verdict"],
                "commit_sha": report["commit_sha"],
                "exit_code": report.get("exit_code"),
                "workspace_dirty": report.get("workspace_dirty"),
                "coverage": {r["id"]: r["actual"] for r in report["rules"] if r["id"] in ("R2", "R3")},
            }
        return {
            "id": run["id"], "project": run.get("project", ""), "branch": run.get("branch", ""),
            "task_id": run.get("task_id", ""), "status": run.get("status", ""), "stage": run.get("stage", ""),
            "error": run.get("error", ""), "started": run.get("started", 0), "ended": run.get("ended"),
            "duration_ms": run.get("duration_ms", 0), "stats": stats,
        }

    def remote(self, project):
        candidate = self.remotes.get(project) or self.project_dt.get(project)
        if not isinstance(candidate, dict):
            return None
        host = str(candidate.get("host") or "").strip()
        code_root = str(candidate.get("code_root") or "").strip()
        if not host or not code_root:
            return None
        if not code_root.startswith("/") or ".." in code_root.split("/") or not posixpath.normpath(code_root).strip("/"):
            return None
        return {"host": host, "code_root": posixpath.normpath(code_root)}

    def snapshot(self):
        projects = {}
        for project in self.projects:
            remote = self.remote(project)
            projects[project] = {
                "available": bool(remote), "host": remote["host"] if remote else "",
                "busy": bool(remote and (remote["host"], remote["code_root"]) in self.busy),
            }
        return {"projects": projects, "runs": [self.summary(run) for run in self.all()]}

    async def launch(self, body):
        remote = self.remote(body.project)
        if not remote:
            raise HTTPException(400, "本地服务尚未配置这个项目的远端 DT 环境。")
        try:
            branch = dt_runner.validate_branch(body.branch)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        workspace = (remote["host"], remote["code_root"])
        if workspace in self.busy:
            raise HTTPException(409, "该远端工作区已有 DT 在执行，请等待完成后重试。")
        uid = "dt-" + uuid.uuid4().hex
        run = {
            "schema_version": "dt.v1", "id": uid, "project": body.project, "branch": branch,
            "codehub_host": self.codehub_host,
            "task_id": body.task_id, "status": "running", "stage": "连接远端 Linux",
            "error": "", "started": now(), "ended": None, "duration_ms": 0,
            "stats": None, "report": None,
        }
        self.save(run)
        self.busy.add(workspace)
        task = asyncio.create_task(self._execute(remote, run))
        self.jobs[uid] = task

        def finished(job):
            self.jobs.pop(uid, None)
            self.busy.discard(workspace)
            # Cancellation can occur before the coroutine gets its first turn.
            if job.cancelled() and run["status"] == "running":
                self.save(run, status="cancelled", stage="已停止", error="已手动停止 DT。", ended=now())
            else:
                self.version += 1

        task.add_done_callback(finished)
        return {"id": uid}

    async def _execute(self, remote, run):
        def log(stage):
            if stage != run["stage"]:
                self.save(run, stage=stage)

        try:
            report = await dt_runner.run_remote_dt(
                remote["host"], remote["code_root"], run["branch"], run["id"], log,
            )
            report["project"] = run["project"]
            if run["task_id"]:
                report["task_id"] = run["task_id"]
            await coverage.attach(report, remote, log)
            stats = self.summary({
                "id": run["id"], "project": run["project"], "branch": run["branch"],
                "task_id": run["task_id"], "status": "completed", "stage": "门禁完成",
                "error": "", "started": run["started"], "ended": now(),
                "duration_ms": report["duration_ms"], "report": report,
            })["stats"]
            self.save(
                run,
                report=report,
                status="completed",
                stage="门禁完成",
                ended=now(),
                duration_ms=report["duration_ms"],
                stats=stats,
            )
        except Exception as exc:
            message = str(exc) or "远端 DT 执行失败。"
            self.save(run, status="failed", stage="执行失败", error=message[:1000], ended=now())

    async def cancel(self, uid):
        job = self.jobs.get(uid)
        if job and not job.done():
            job.cancel()
            await asyncio.gather(job, return_exceptions=True)


def router():
    api = APIRouter(prefix="/api/dt")

    @api.get("")
    async def snapshot(request: Request):
        return request.app.state.dt.snapshot()

    @api.get("/events")
    async def events(request: Request):
        async def stream():
            store = request.app.state.dt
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
    async def launch(request: Request, body: StartDt):
        return await request.app.state.dt.launch(body)

    @api.get("/{uid}")
    async def detail(request: Request, uid: str):
        return request.app.state.dt.get(uid)

    @api.post("/{uid}/cancel")
    async def cancel(request: Request, uid: str):
        await request.app.state.dt.cancel(uid)
        return request.app.state.dt.snapshot()

    return api
