"""Local Graphify state store and FastAPI router mounted alongside Review and SDD."""
import asyncio
import json
import sqlite3
import tempfile
import time
import uuid
from contextlib import contextmanager
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from .. import runner
from . import analyzer, runner as gf_runner


class GraphifyInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class CreateGraphify(GraphifyInput):
    project: str = Field(min_length=1, max_length=256)
    subpath: str = Field(default="", max_length=240)
    mode: Literal["auto", "cli", "static", "existing"] = "auto"
    force_rebuild: bool = False
    task_id: str = Field(default="", max_length=80)


class GraphQuery(GraphifyInput):
    level: Literal["auto", "file", "function"] = "auto"
    kind: Literal["bfs", "path", "explain"] = "bfs"
    query: str = Field(default="", max_length=240)
    source: str = Field(default="", max_length=320)
    target: str = Field(default="", max_length=320)
    depth: int = Field(default=2, ge=1, le=3)


def now():
    return int(time.time() * 1000)


class GraphifyStore:
    def __init__(self, home, config):
        self.home = Path(home).resolve()
        self.home.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.db = sqlite3.connect(self.home / "graphify.sqlite")
        self.db.execute("CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, data TEXT)")
        self.projects = {k: runner.Project(**v) for k, v in config.get("projects", {}).items()}
        self.jobs = {}
        self.pending = set()
        self.version = 0
        for item in self.all():
            if item.get("status") == "running":
                item.update(status="failed", stage="执行中断", error="本地服务曾中断，请重新构建图谱。", ended=now())
                self.save(item)

    def _folder(self, uid):
        folder = self.home / uid
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        return folder

    def save(self, run, outputs=None):
        run["updated"] = max(now(), run.get("updated", 0) + 1)
        folder = self._folder(run["id"])
        outputs = dict(outputs or {})
        run["files"] = [name for name in analyzer.FILES if name in outputs or (folder / name).is_file()]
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
                            backup.write_bytes(dest.read_bytes())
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
        rows = [json.loads(row[0]) for row in self.db.execute("SELECT data FROM runs ORDER BY rowid DESC")]
        return sorted(rows, key=lambda item: item.get("started", 0), reverse=True)

    def get(self, uid):
        row = self.db.execute("SELECT data FROM runs WHERE id=?", (uid,)).fetchone()
        if not row:
            raise HTTPException(404, "找不到这次 Graphify 图谱记录。")
        return json.loads(row[0])

    def _summary(self, run):
        return {
            "id": run["id"],
            "project": run["project"],
            "subpath": run.get("subpath", ""),
            "task_id": run.get("task_id", ""),
            "mode": run.get("mode", "auto"),
            "engine": run.get("engine", ""),
            "status": run["status"],
            "stage": run.get("stage", ""),
            "error": run.get("error", ""),
            "stats": run.get("stats"),
            "started": run["started"],
            "ended": run.get("ended"),
            "updated": run.get("updated", run["started"]),
            "files": run.get("files", []),
        }

    def snapshot(self):
        cli = gf_runner.detect_cli()
        projects = {}
        for key, cfg in self.projects.items():
            try:
                cfg.check_repo()
                existing = gf_runner.inspect_existing(cfg.repo_path)
                valid = True
            except ValueError:
                existing = {"available": False, "files": [], "updated": None}
                valid = False
            projects[key] = {
                "profile": cfg.profile,
                "valid": valid,
                "has_existing": existing["available"],
                "existing_files": existing["files"],
                "existing_updated": existing["updated"],
            }
        return {
            "cli": cli["available"],
            "cli_label": cli["label"] or "未安装（自动回退静态分析）",
            "projects": projects,
            "runs": [self._summary(r) for r in self.all()],
        }

    def _load_normalized(self, uid, run=None):
        folder = self.home / uid
        path = folder / "normalized.json"
        if path.is_file():
            data = json.loads(path.read_text(encoding="utf-8"))
            if data.get("layout_version") == analyzer.LAYOUT_VERSION:
                return data
        # Transparently upgrade older snapshots in place from preserved raw graph.json
        raw_path = folder / "graph.json"
        if not raw_path.is_file():
            return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else None
        raw = json.loads(raw_path.read_text(encoding="utf-8"))
        report_path = folder / "GRAPH_REPORT.md"
        report_md = report_path.read_text(encoding="utf-8", errors="replace") if report_path.is_file() else ""
        meta = run or self.get(uid)
        repo_label = f"{meta['project']}" + (f" / {meta['subpath']}" if meta.get("subpath") else "")
        upgraded = analyzer.normalize_graph(raw, repo_label, meta.get("engine") or "static-ast", meta.get("source_note") or "", report_md)
        path.write_text(json.dumps(upgraded, ensure_ascii=False), encoding="utf-8")
        return upgraded

    def detail(self, uid):
        run = self.get(uid)
        graph = self._load_normalized(uid, run)
        return {**run, "graph": graph}

    @contextmanager
    def _reserve(self, key):
        if key in self.pending:
            raise HTTPException(409, "同一仓库正在构建图谱，请稍候。")
        self.pending.add(key)
        try:
            yield
        finally:
            self.pending.discard(key)

    async def launch(self, body: CreateGraphify):
        if body.project not in self.projects:
            raise HTTPException(400, "本地服务尚未配置这个项目。")
        cfg = self.projects[body.project]
        try:
            target, rel_subpath = gf_runner.resolve_target(cfg.repo_path, body.subpath)
            cli = gf_runner.detect_cli()
            existing = gf_runner.inspect_existing(target)
            if body.mode == "existing" and not existing["available"]:
                raise ValueError("目标目录下未发现已生成的 graphify-out/graph.json。")
            if body.mode == "cli" and not cli["available"]:
                raise ValueError("本机未检测到 graphify CLI，可安装 graphifyy 或切换自动/静态分析模式。")
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc

        uid = uuid.uuid4().hex
        run = {
            "schema_version": "graphify.v1",
            "id": uid,
            "project": body.project,
            "subpath": rel_subpath,
            "task_id": body.task_id,
            "mode": body.mode,
            "engine": "",
            "source_note": "",
            "status": "running",
            "stage": "准备代码架构解析",
            "logs": ["准备代码架构解析"],
            "error": "",
            "stats": None,
            "started": now(),
            "ended": None,
            "updated": now(),
            "files": [],
        }
        self.save(run)
        task = asyncio.create_task(self._execute(cfg, run, target, body))
        self.jobs[uid] = task

        def done(finished):
            if self.jobs.get(uid) is finished:
                del self.jobs[uid]
            if finished.cancelled():
                if run["status"] == "running":
                    run.update(status="cancelled", stage="已停止", error="已手动停止构建。", ended=now())
                    self.save(run)
            elif finished.exception() is not None and run["status"] == "running":
                run.update(status="failed", stage="执行失败", error="图谱构建异常，请检查本机日志。", ended=now())
                self.save(run)

        task.add_done_callback(done)
        return {"id": uid}

    async def _execute(self, cfg, run, target: Path, body: CreateGraphify):
        folder = self._folder(run["id"])

        def log(stage):
            if stage and stage != run["stage"]:
                run["stage"] = stage
                run["logs"] = (run["logs"] + [stage])[-40:]
                self.save(run)

        try:
            cli = gf_runner.detect_cli()
            existing = gf_runner.inspect_existing(target)
            repo_label = f"{run['project']}" + (f" / {run['subpath']}" if run["subpath"] else "")

            use_existing = (
                body.mode == "existing"
                or (body.mode == "auto" and not body.force_rebuild and existing["available"])
            )
            use_cli = body.mode == "cli" or (body.mode == "auto" and not use_existing and cli["available"])

            if use_existing:
                log("读取仓库已有 graphify-out/graph.json")
                raw_graph, report_md, graph_html = await run_in_threadpool(gf_runner.load_existing_artifacts, target)
                engine = "graphify-existing"
                source_note = "直接加载仓库已有 graphify-out/ 产物（零重跑开销）"
            elif use_cli:
                raw_graph, report_md, graph_html = await gf_runner.run_cli(target, folder, log, force_rebuild=body.force_rebuild)
                engine = "graphify-cli"
                source_note = "由本机 Graphify CLI（extract --code-only + cluster-only）实时构建，零污染目标仓库"
            else:
                log("未检测到本机 graphify CLI，启用内置静态分析引擎" if body.mode == "auto" else "启动内置静态分析引擎")
                raw_graph = await run_in_threadpool(analyzer.build_static_graph, target, Path(cfg.repo_path))
                report_md = ""
                graph_html = ""
                engine = "static-ast"
                source_note = (
                    "本机未安装 graphify CLI，已自动回退内置 AST/静态图谱分析（支持 C/C++、Python、TS/JS 与文档）"
                    if body.mode == "auto" else "使用内置零依赖 AST/静态分析构建"
                )

            log("计算社区聚类、枢纽节点与跨模块耦合")
            normalized = await run_in_threadpool(
                analyzer.normalize_graph, raw_graph, repo_label, engine, source_note, report_md
            )
            final_html = graph_html or await run_in_threadpool(analyzer.render_graph_html, normalized)
            outputs = {
                "graph.json": json.dumps(raw_graph, ensure_ascii=False, indent=2),
                "GRAPH_REPORT.md": normalized["report_md"],
                "graph.html": final_html,
                "normalized.json": json.dumps(normalized, ensure_ascii=False),
            }
            run.update(
                engine=engine,
                source_note=source_note,
                stats=normalized["stats"],
                status="completed",
                stage="构建完成",
                logs=(run["logs"] + ["构建完成"])[-40:],
                ended=now(),
            )
            self.save(run, outputs)
        except asyncio.CancelledError:
            run.update(status="cancelled", stage="已停止", error="已手动停止构建。", ended=now())
            self.save(run)
        except TimeoutError:
            run.update(status="failed", stage="执行超时", error="Graphify 解析超时，建议指定子目录缩小范围。", ended=now())
            self.save(run)
        except Exception as exc:
            run.update(status="failed", stage="执行失败", error=str(exc) or "图谱构建失败，请检查仓库配置。", ended=now())
            self.save(run)

    async def cancel(self, uid):
        job = self.jobs.get(uid)
        if job and not job.done():
            job.cancel()
            await asyncio.gather(job, return_exceptions=True)
        return self.snapshot()

    def query(self, uid, body: GraphQuery):
        run = self.get(uid)
        if run["status"] != "completed":
            raise HTTPException(409, "当前图谱尚未构建完成。")
        graph = self._load_normalized(uid)
        if not graph:
            raise HTTPException(404, "找不到已归一化的图谱数据。")
        try:
            return analyzer.query_graph(
                graph, body.kind, query=body.query, source=body.source, target=body.target, depth=body.depth, level=body.level
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc


def router():
    api = APIRouter(prefix="/api/graphify")

    @api.get("")
    async def snapshot(request: Request):
        return request.app.state.graphify.snapshot()

    @api.get("/events")
    async def events(request: Request):
        async def stream():
            store = request.app.state.graphify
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
    async def launch(request: Request, body: CreateGraphify):
        return await request.app.state.graphify.launch(body)

    @api.get("/{uid}")
    async def detail(request: Request, uid: str):
        return request.app.state.graphify.detail(uid)

    @api.post("/{uid}/query")
    async def query(request: Request, uid: str, body: GraphQuery):
        return request.app.state.graphify.query(uid, body)

    @api.post("/{uid}/cancel")
    async def cancel(request: Request, uid: str):
        return await request.app.state.graphify.cancel(uid)

    @api.get("/{uid}/files/{name}")
    async def artifact(request: Request, uid: str, name: str):
        store = request.app.state.graphify
        run = store.get(uid)
        if name not in analyzer.FILES or name not in run.get("files", []):
            raise HTTPException(404)
        file = store.home / uid / name
        if not file.is_file() or file.resolve().parent != store.home / uid:
            raise HTTPException(404)
        return FileResponse(file, filename=name, media_type="application/octet-stream")

    @api.get("/{uid}/preview")
    async def preview_html(request: Request, uid: str):
        store = request.app.state.graphify
        run = store.get(uid)
        if "graph.html" not in run.get("files", []):
            raise HTTPException(404)
        file = store.home / uid / "graph.html"
        if not file.is_file() or file.resolve().parent != store.home / uid:
            raise HTTPException(404)
        # Render external/generated graph.html in an opaque sandboxed origin so it cannot access local APIs.
        return HTMLResponse(
            file.read_text(encoding="utf-8", errors="replace"),
            headers={"Content-Security-Policy": "sandbox allow-scripts"},
        )

    return api
