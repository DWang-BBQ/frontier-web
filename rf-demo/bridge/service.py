"""Single-user, single-process local bridge. Start with python -m bridge.service."""
import asyncio
import hashlib
import json
import re
import shutil
import sqlite3
import time
import uuid
from contextlib import asynccontextmanager
from dataclasses import asdict
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field

from . import evidence, reports, runner
from .dt import service as dt_service
from .dts import service as dts_service
from .fvtool import service as fvtool_service
from .graphify import service as graphify_service
from .sdd import service as sdd_service

ROOT = Path(__file__).resolve().parents[1]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Start(Input):
    merge_url: str = Field(min_length=1, max_length=1024)
    backend: Literal["codeagent", "codex"]
    task_id: str = Field(default="", max_length=80)


class Discuss(Input):
    issue: str = Field(min_length=1, max_length=128)
    mode: Literal["ask", "plan"]
    question: str = Field(min_length=1, max_length=3000)


class Decision(Input):
    issue: str
    value: Literal["accepted", "dismissed", "pending"]
    note: str = Field(default="", max_length=500)


def now():
    return int(time.time() * 1000)


class Reviews:
    def __init__(self, home, config):
        self.home = home.resolve()
        self.home.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.db = sqlite3.connect(self.home / "reviews.sqlite")
        self.db.execute("CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, data TEXT)")
        self.db.execute("""CREATE INDEX IF NOT EXISTS reviews_by_task ON runs(
            json_extract(data, '$.host'), json_extract(data, '$.task'), json_extract(data, '$.started')
        )""")
        self.db.execute("CREATE TABLE IF NOT EXISTS actions(run TEXT, issue TEXT, data TEXT)")
        self.host = config.get("host", "")
        self.projects = {k: runner.Project(**v) for k, v in config.get("projects", {}).items()}
        self.agents = [a for a in runner.BACKENDS if shutil.which(a)]
        self.has_cli = bool(shutil.which("codehub-cli"))
        self.jobs = {}
        self.discussing = set()
        self.version = 0
        for item in self.all():
            if item["status"] == "running":
                self.save(item, status="failed", error="本地服务曾中断，请重试。")

    def save(self, run, **patch):
        run.update(patch)
        with self.db:
            self.db.execute("INSERT OR REPLACE INTO runs VALUES(?,?)", (run["id"], json.dumps(run)))
        self.version += 1

    def all(self):
        result = [json.loads(row[0]) for row in self.db.execute("SELECT data FROM runs ORDER BY rowid DESC")]
        return sorted(result, key=lambda entry: entry["started"], reverse=True)

    def for_task(self, task):
        rows = self.db.execute("""
            SELECT data FROM runs
            WHERE json_extract(data, '$.host') = ? AND json_extract(data, '$.task') = ?
            ORDER BY json_extract(data, '$.started') DESC, rowid DESC
        """, (self.host, task))
        return [json.loads(row[0]) for row in rows]

    def snapshot(self):
        return dict(agents=self.agents, host=self.host, codehub=self.has_cli,
                    projects={k: v.profile for k, v in self.projects.items()},
                    runs=[{k: v for k, v in row.items() if k != "key"} for row in self.all()])

    def get(self, uid):
        row = self.db.execute("SELECT data FROM runs WHERE id=?", (uid,)).fetchone()
        if not row:
            raise HTTPException(404, "找不到这次检视。")
        return json.loads(row[0])

    async def launch(self, body):
        try:
            project, iid = runner.parse_url(body.merge_url, self.host, self.projects)
            cfg = self.projects[project]
            cfg.check()
            if not self.has_cli or body.backend not in self.agents:
                raise ValueError("本机缺少 codehub-cli 或所选 Agent。")
            base, head, title, issue = await runner.metadata(cfg, project, iid)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        task_id = body.task_id or issue
        key = hashlib.sha256(json.dumps([self.host, project, iid, base, head, body.backend,
                                         asdict(cfg)], sort_keys=True).encode()).hexdigest()
        previous = None
        for entry in self.all():
            if entry["key"] == key and entry.get("task", "") == task_id and not previous:
                previous = entry
            if (entry["project"] == project and entry["iid"] == iid
                    and entry["status"] in {"completed", "partial"} and not entry.get("stale")
                    and (entry["base"], entry["head"]) != (base, head)):
                self.save(entry, stale=True)
        if previous and (previous["status"] == "running" or
                         previous["status"] == "completed" and not previous.get("stale")):
            # Older rows have no explicit host. The matching cache key includes it.
            if not previous.get("host"):
                self.save(previous, host=self.host)
            return {"id": previous["id"]}
        uid = uuid.uuid4().hex
        folder = self.home / uid
        folder.mkdir(mode=0o700)
        resume = False
        if previous and previous["status"] in {"partial", "cancelled", "failed"}:
            state = self.home / previous["id"] / "state.json"
            if state.is_file():
                shutil.copyfile(state, folder / "state.json")
                resume = True
        run = dict(id=uid, key=key, host=self.host, iid=iid, project=project, title=title, head=head, base=base,
                   backend=body.backend, profile=cfg.profile, task=task_id, started=now(),
                   status="running", stage="恢复检视" if resume else "读取变更与项目上下文",
                   logs=["恢复检视" if resume else "读取变更与项目上下文"], files=[], issueCount=0, behaviorCount=0)
        self.save(run)
        task = asyncio.create_task(self.execute(cfg, run, folder, resume))
        self.jobs[uid] = task
        task.add_done_callback(lambda _: self.jobs.pop(uid, None))
        return {"id": uid}

    async def execute(self, cfg, run, folder, resume):
        def log(line):
            # Keep raw output in run.log only. Forward recognized progress, never environment or arbitrary CLI errors.
            stage = reports.progress(line)
            if stage and stage != run["stage"]:
                self.save(run, stage=stage, logs=(run["logs"] + [stage])[-40:])

        try:
            code = await runner.review(cfg, run, folder, resume, log)
            self.save(run, stage="核对报告版本")
            try:
                refs = (await runner.metadata(cfg, run["project"], run["iid"]))[:2]
            except ValueError:
                refs = None
            patch = reports.result(folder, run, refs)
            if patch["status"] == "completed" and code != 0:
                raise ValueError()
        except asyncio.CancelledError:
            patch = dict(status="cancelled")
        except TimeoutError:
            patch = dict(status="failed", error="检视超时，请检查本地引擎日志。")
        except Exception:
            patch = dict(status="failed", error="未得到与当前 MR 版本匹配的有效报告，请检查运行目录和引擎日志。")
        self.save(run, **patch, ended=now())

    def content(self, run):
        if run["status"] not in {"partial", "completed"}:
            raise HTTPException(409, "当前没有可讨论的检视报告。")
        try:
            data = reports.read_report(self.home / run["id"])
            return data, reports.normalize(data)
        except (ValueError, OSError, KeyError, TypeError) as exc:
            raise HTTPException(409, "本地检视报告不完整。") from exc

    def actions(self, uid):
        return [json.loads(row[0]) for row in self.db.execute(
            "SELECT data FROM actions WHERE run=? ORDER BY rowid", (uid,))]

    def record(self, uid, action):
        with self.db:
            self.db.execute("INSERT INTO actions VALUES(?,?,?)", (uid, action["issue"], json.dumps(action)))
        return action

    async def action(self, uid, body):
        run = self.get(uid)
        data, view = self.content(run)
        issue = next((i for i in view["issues"] if i["id"] == body.issue), None)
        if not issue:
            raise HTTPException(404, "找不到对应的检视意见。")
        if isinstance(body, Decision):
            if body.value == "dismissed" and not body.note:
                raise HTTPException(400, "请记录误报原因。")
            return self.record(uid, body.model_dump())
        cfg = self.projects.get(run["project"])
        if not cfg or run["backend"] not in self.agents:
            raise HTTPException(409, "此项目或 Agent 当前不可用。")
        key = (uid, body.issue)
        if key in self.discussing:
            raise HTTPException(409, "这条意见正在生成答复。")
        self.discussing.add(key)
        try:
            history = [a for a in self.actions(uid) if a["issue"] == body.issue and "answer" in a]
            diff = await runner.revision_diff(cfg, run, issue)
            prompt = reports.discussion_prompt(run, data, body.issue, body.mode, body.question, history, diff)
            answer = await runner.discuss(run["backend"], prompt)
            return self.record(uid, {**body.model_dump(), "answer": answer, "hasDiff": bool(diff)})
        except (OSError, ValueError, RuntimeError, TimeoutError, AttributeError) as exc:
            raise HTTPException(502, "Agent 未返回有效答复，请检查本机 CLI 和登录状态后重试。") from exc
        finally:
            self.discussing.discard(key)


def create_app(home=ROOT / ".review", config=None, sdd_home=None, graphify_home=None, dt_home=None, fvtool_home=None):
    @asynccontextmanager
    async def lifespan(app):
        path = ROOT / "review.local.json"
        local = config if config is not None else (json.loads(path.read_text("utf-8-sig")) if path.exists() else {})
        app.state.store = store = Reviews(home, local)
        sdd_dir = Path(sdd_home) if sdd_home is not None else (ROOT / ".sdd" if Path(home) == ROOT / ".review" else Path(home).parent / ".sdd")
        gf_dir = Path(graphify_home) if graphify_home is not None else (ROOT / ".graphify" if Path(home) == ROOT / ".review" else Path(home).parent / ".graphify")
        dt_dir = Path(dt_home) if dt_home is not None else (ROOT / ".dt" if Path(home) == ROOT / ".review" else Path(home).parent / ".dt")
        fv_dir = Path(fvtool_home) if fvtool_home is not None else (ROOT / ".fvtool" if Path(home) == ROOT / ".review" else Path(home).parent / ".fvtool")
        app.state.sdd = sdd_store = sdd_service.SddStore(sdd_dir, local)
        app.state.graphify = gf_store = graphify_service.GraphifyStore(gf_dir, local)
        app.state.dt = dt_store = dt_service.DtStore(dt_dir, local)
        app.state.dts = dts_service.DtsMcpClient(local)
        app.state.fvtool = fv_store = fvtool_service.FvtoolStore(fv_dir)
        try:
            yield
        finally:
            jobs = [*store.jobs.values(), *sdd_store.jobs.values(), *gf_store.jobs.values(), *dt_store.jobs.values()]
            for job in jobs:
                job.cancel()
            await asyncio.gather(*jobs, return_exceptions=True)
            store.db.close()
            sdd_store.db.close()
            gf_store.db.close()
            dt_store.close()
            fv_store.close()

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

    @app.middleware("http")
    async def local_only(request: Request, call_next):
        host = request.headers.get("host", "")
        origin = request.headers.get("origin")
        if (not re.fullmatch(r"(127\.0\.0\.1|localhost)(:\d+)?", host)
                or origin and origin != "http://" + host
                or request.headers.get("sec-fetch-site", "same-origin") not in ("same-origin", "none")
                or request.method == "POST" and request.headers.get("x-frontier") not in ("review", "sdd", "graphify", "dt", "dts", "fvtool")):
            return JSONResponse({"detail": "仅允许本机工作台访问。"}, status_code=403)
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        return response

    @app.get("/api/reviews")
    async def snapshot():
        return app.state.store.snapshot()

    @app.get("/api/reviews/events")
    async def events():
        async def stream():
            store = app.state.store
            version = -1
            while True:
                if version != store.version:
                    version = store.version
                    yield "data: " + json.dumps(store.snapshot()) + "\n\n"
                    if not store.jobs:
                        break
                await asyncio.sleep(.35)
        return StreamingResponse(stream(), media_type="text/event-stream", headers={"X-Accel-Buffering": "no"})

    @app.post("/api/reviews")
    async def start(body: Start):
        return await app.state.store.launch(body)

    @app.post("/api/reviews/{uid}/cancel")
    async def cancel(uid: str):
        store = app.state.store
        job = store.jobs.get(uid)
        if job and not job.done():
            job.cancel()
            await asyncio.gather(job, return_exceptions=True)
            if (run := store.get(uid))["status"] == "running":
                store.save(run, status="cancelled", ended=now())
        return store.snapshot()

    @app.get("/api/reviews/{uid}")
    async def report(uid: str):
        store = app.state.store
        _, view = store.content(store.get(uid))
        return {**view, "actions": store.actions(uid)}

    @app.post("/api/reviews/{uid}/discuss")
    async def discuss(uid: str, body: Discuss):
        return await app.state.store.action(uid, body)

    @app.post("/api/reviews/{uid}/decision")
    async def decide(uid: str, body: Decision):
        return await app.state.store.action(uid, body)

    @app.get("/api/reviews/{uid}/files/{name}")
    async def artifact(uid: str, name: str):
        store = app.state.store
        if name not in reports.FILES or name not in store.get(uid)["files"]:
            raise HTTPException(404)
        file = store.home / uid / name
        if not file.is_file() or file.resolve().parent != store.home / uid:
            raise HTTPException(404)
        return FileResponse(file, filename=name, media_type="application/octet-stream")

    app.include_router(evidence.router())
    app.include_router(sdd_service.router())
    app.include_router(graphify_service.router())
    app.include_router(dt_service.router())
    app.include_router(dts_service.router())
    app.include_router(fvtool_service.router())

    if (ROOT / "dist").exists():
        app.mount("/", StaticFiles(directory=ROOT / "dist", html=True))
    return app


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(create_app(), host="127.0.0.1", port=8765)
