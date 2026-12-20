"""Join local Review and DT evidence. No CodeHub or DTS MCP calls."""

from fastapi import APIRouter, HTTPException, Path, Request

from .dt.runner import SHA
from .dt.service import DtInput, StartDt
from .dts.service import DTS_NO_RE


def review_target(review, host):
    """A completed review can be tested even when it did not recommend approval."""
    if (not host or review.get("host") != host or review.get("status") != "completed"
            or review.get("stale") is not False or not SHA.fullmatch(review.get("head") or "")):
        return None
    return StartDt(project=review["project"], branch=review["head"].lower(), task_id=review.get("task", ""))


def match_dt(dt, target):
    run = dt.latest_for_task(target.project, target.task_id)
    if not run or run["status"] != "completed":
        return None
    # DT records predating site tracking were scoped only by project and task.
    if "codehub_host" in run and run["codehub_host"] != dt.codehub_host:
        return None
    report = run.get("report")
    if (not report or report.get("id") != run["id"] or report.get("project") != target.project
            or report.get("task_id", "") != target.task_id or report.get("commit_sha") != target.branch):
        return None
    stats = dt.summary(run)["stats"]
    verified = (
        stats["verdict"] == "PASS" and stats["exit_code"] == 0 and stats["workspace_dirty"] is False
        and stats["passed"] > 0 and stats["failed"] == 0 and stats["total"] == stats["passed"] + stats["skipped"]
    )
    return {"id": run["id"], "verified": verified, "stats": stats}


def dts_references(reviews, dt, task):
    """One candidate per MR, newest first. Never fall back to a previous green attempt."""
    seen = set()
    matches = {}
    references = []
    for review in reviews.for_task(task):
        key = review["project"], review["iid"]
        if key in seen:
            continue
        seen.add(key)
        target = review_target(review, reviews.host)
        if not target or review.get("recommendation") != "APPROVE":
            continue
        revision = target.project, target.branch
        if revision not in matches:
            matches[revision] = match_dt(dt, target)
        match = matches[revision]
        if not match or not match["verified"]:
            continue
        stats = match["stats"]
        references.append({
            "review_id": review["id"], "dt_id": match["id"], "project": target.project,
            "iid": review["iid"], "head": target.branch, "passed": stats["passed"],
            "skipped": stats["skipped"], "coverage": stats["coverage"],
        })
    return references


def router():
    api = APIRouter()

    @api.get("/api/dt/by-review/{uid}")
    async def review_dt(request: Request, uid: str):
        state = request.app.state
        target = review_target(state.store.get(uid), state.store.host)
        return {"eligible": target is not None, "match": match_dt(state.dt, target) if target else None}

    @api.post("/api/dt/by-review/{uid}")
    async def launch_review_dt(request: Request, uid: str, body: DtInput):
        state = request.app.state
        target = review_target(state.store.get(uid), state.store.host)
        if not target:
            raise HTTPException(409, "检视尚未完成、已过期或提交版本无法核实，请重新检视。")
        return await state.dt.launch(target)

    @api.get("/api/dts/tickets/{dts_no}/references")
    async def references(request: Request, dts_no: str = Path(pattern=DTS_NO_RE.pattern)):
        state = request.app.state
        return {"references": dts_references(state.store, state.dt, dts_no)}

    return api
