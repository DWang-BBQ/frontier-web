"""FastAPI router that proxies DTS ticket queries, detail/transition config, draft and execute calls."""

import asyncio
import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Literal
from urllib.parse import urlsplit

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field

DTS_NO_RE = re.compile(r"^[A-Za-z0-9_-]{3,40}$")
SAFE_REL_FILE_RE = re.compile(r"^/[A-Za-z0-9._/-]{1,400}$")
BLOB_URL_RE = re.compile(r"""(?:src|href)\s*=\s*["']\s*blob:""", re.IGNORECASE)

FIELDS = [
    "dtsBizNo",
    "briefDesc",
    "dtsStatus",
    "dtsStatusName",
    "flowState",
    "flowStateName",
    "serverityNo",
    "serverityNoName",
    "sProdNoName",
    "sProdRNoName",
    "outerLinkUrl",
]

FILTERS = {
    "myTodos": "myTodos",
    "myCreate": "myCreate",
    "myProcessed": "myProcessed",
    "myFollowed": "myFollowed",
    "ccToMe": "ccToMe",
    "myOverdue": "myOverdue",
}

FIELD_TOOL_MAP = {
    "dependency": "getDependencySelect",
    "pbiPath": "getPbiPath",
    "pbiLikeName": "getPbiLikeName",
}


class DtsInput(BaseModel):
    model_config = ConfigDict(extra="forbid")


class FieldOptionsBody(DtsInput):
    kind: Literal["dependency", "pbiPath", "pbiLikeName"]
    arguments: dict[str, Any] = Field(default_factory=dict)


class SaveDraftBody(DtsInput):
    eventNo: str = Field(default="", max_length=64)
    targetNodeNo: str = Field(default="", max_length=64)
    dtsInfo: dict[str, Any] = Field(default_factory=dict)


class ExecuteTicketBody(DtsInput):
    eventNo: str = Field(min_length=1, max_length=64)
    expectedNodeNo: str = Field(default="", max_length=64)
    targetNodeNo: str = Field(default="", max_length=64)
    dtsInfo: dict[str, Any] = Field(default_factory=dict)


def _validate_dts_no(dts_no: str) -> str:
    value = (dts_no or "").strip()
    if not DTS_NO_RE.fullmatch(value):
        raise HTTPException(400, "DTS 单号格式不合法。")
    return value


def _validate_rel_file_path(path: str) -> str:
    value = (path or "").strip()
    if not SAFE_REL_FILE_RE.fullmatch(value) or ".." in value.split("/"):
        raise HTTPException(400, "文件引用路径不合法。")
    return value


def _assert_no_blob_urls(dts_info: dict[str, Any]):
    for key, val in dts_info.items():
        if isinstance(val, str) and BLOB_URL_RE.search(val):
            raise HTTPException(400, f"字段 {key} 包含未上传完成的临时图片地址（blob:），禁止保存或提交。")
        if isinstance(val, list):
            for item in val:
                if isinstance(item, dict):
                    url = str(item.get("fileUrl") or "")
                    if url.lower().startswith("blob:"):
                        raise HTTPException(400, f"字段 {key} 包含临时文件地址，禁止保存或提交。")


def _parse_mcp_payload(body: str):
    text = body.strip()
    if not text:
        raise ValueError("empty response")
    if text.startswith("{"):
        return json.loads(text)
    data_lines = [line[5:].strip() for line in text.splitlines() if line.startswith("data:")]
    for raw in reversed(data_lines):
        if raw and raw != "[DONE]":
            return json.loads(raw)
    raise ValueError("unrecognized MCP payload")


def _extract_node_records(raw: dict[str, Any]) -> list[dict[str, Any]]:
    records = raw.get("nodeRecords") or raw.get("handleRecords") or []
    if isinstance(records, list) and records:
        return records
    derived = []
    if raw.get("dts009ReasonAnalysis") or raw.get("sReasonAnalysis") or raw.get("sAchieveDescibe") or raw.get("sTestReport"):
        derived.append({
            "nodeCode": "DTS009",
            "nodeName": "开发修改",
            "handler": raw.get("dts009Handler") or raw.get("currentHandler") or "",
            "handledAt": raw.get("dts009HandleTime") or "",
            "eventName": raw.get("dts009EventName") or "",
            "reasonAnalysis": raw.get("dts009ReasonAnalysis") or raw.get("sReasonAnalysis") or "",
            "modifyDocument": raw.get("sModifyDocument") or "",
            "achieveDescribe": raw.get("sAchieveDescibe") or "",
            "testReport": raw.get("sTestReport") or "",
            "testSuggest": raw.get("sTestSuggest") or "",
            "reviewerSuggest": "",
            "handleSuggest": raw.get("dts009HandleSuggest") or "",
        })
    if raw.get("sSuggestByReviewer") or raw.get("dts010HandleSuggest"):
        derived.append({
            "nodeCode": "DTS010",
            "nodeName": "审核修改",
            "handler": raw.get("dts010Handler") or "",
            "handledAt": raw.get("dts010HandleTime") or "",
            "eventName": raw.get("dts010EventName") or "",
            "reasonAnalysis": "",
            "modifyDocument": "",
            "achieveDescribe": "",
            "testReport": "",
            "testSuggest": "",
            "reviewerSuggest": raw.get("sSuggestByReviewer") or "",
            "handleSuggest": raw.get("dts010HandleSuggest") or "",
        })
    return derived


def _normalize_detail(dts_no: str, raw: dict[str, Any]) -> dict[str, Any]:
    current_node_data = raw.get("currentNodeData") if isinstance(raw.get("currentNodeData"), dict) else {}
    flow_state = str(raw.get("flowState") or "")
    status_code = str(raw.get("dtsStatus") or current_node_data.get("nodeNo") or "")
    events = current_node_data.get("eventList") if isinstance(current_node_data.get("eventList"), list) else []
    has_draft = bool(raw.get("draft") or current_node_data.get("draft") or raw.get("excuteDraft"))
    can_transition = flow_state == "FS00" and bool(events) and bool(raw.get("pbiId") or raw.get("sProdNo"))
    disabled_reason = ""
    if flow_state and flow_state != "FS00":
        disabled_reason = "当前状态不可走单"
    elif not can_transition:
        disabled_reason = "当前节点配置、产品信息或可用动作不完整"

    attachments = raw.get("attachments") or raw.get("sAttachment") or []
    if not isinstance(attachments, list):
        attachments = []

    return {
        "id": str(raw.get("dtsBizNo") or dts_no),
        "title": str(raw.get("briefDesc") or raw.get("sBriefDescription") or dts_no),
        "flowName": str(raw.get("flowName") or raw.get("sConfigFlowTypeName") or ""),
        "flowState": flow_state,
        "flowStateName": str(raw.get("flowStateName") or ""),
        "statusCode": status_code,
        "statusName": str(raw.get("dtsStatusName") or current_node_data.get("nodeName") or ""),
        "severity": str(raw.get("serverityNo") or raw.get("sSeverityNo") or ""),
        "severityName": str(raw.get("serverityNoName") or raw.get("sSeverityNoName") or ""),
        "product": str(raw.get("sProdNoName") or ""),
        "version": str(raw.get("sProdRNoName") or raw.get("sProdBNoName") or ""),
        "creator": str(raw.get("creator") or raw.get("sCreateUser") or ""),
        "createdAt": str(raw.get("createTime") or raw.get("dCreateTime") or ""),
        "currentHandler": str(raw.get("currentHandler") or raw.get("sHandlers") or ""),
        "remoteUrl": str(raw.get("outerLinkUrl") or ""),
        "pbiId": str(raw.get("pbiId") or ""),
        "detailDesc": str(raw.get("detailDesc") or raw.get("sDetailDescription") or ""),
        "recurrenceCondition": str(raw.get("sRecurrenceCondition") or ""),
        "recurrenceType": str(raw.get("uRecurrenceName") or raw.get("uRecurrence") or ""),
        "recurrenceTimes": str(raw.get("problemRecurrencesTimes") or ""),
        "nodeRecords": _extract_node_records(raw),
        "flowLogs": raw.get("flowLog") if isinstance(raw.get("flowLog"), list) else [],
        "bizLogs": raw.get("bizLog") if isinstance(raw.get("bizLog"), list) else [],
        "attachments": attachments,
        "autoLog": str(raw.get("autoLog") or ""),
        "logfilesAndKeywords": str(raw.get("logfilesAndKeywords") or ""),
        "relatedTickets": raw.get("relatedTickets") if isinstance(raw.get("relatedTickets"), list) else [],
        "hasDraft": has_draft,
        "canTransition": can_transition,
        "transitionDisabledReason": disabled_reason,
    }


def _collect_ticket_file_paths(raw: dict[str, Any]) -> set[str]:
    allowed: set[str] = set()

    def scan(obj: Any):
        if isinstance(obj, str):
            for match in re.findall(r"""src\s*=\s*["'](/[^"'\s]+)["']""", obj, re.IGNORECASE):
                if SAFE_REL_FILE_RE.fullmatch(match) and ".." not in match.split("/"):
                    allowed.add(match)
        elif isinstance(obj, list):
            for item in obj:
                scan(item)
        elif isinstance(obj, dict):
            file_url = obj.get("fileUrl")
            if isinstance(file_url, str):
                clean = file_url.strip()
                if SAFE_REL_FILE_RE.fullmatch(clean) and ".." not in clean.split("/"):
                    allowed.add(clean)
            for value in obj.values():
                scan(value)

    scan(raw)
    return allowed


class DtsMcpClient:
    def __init__(self, config=None):
        cfg = config.get("dts", {}) if isinstance(config, dict) and isinstance(config.get("dts"), dict) else {}
        self._cfg_url = str(cfg.get("url") or "").strip()
        self._cfg_file_base = str(cfg.get("file_base_url") or "").strip()
        self._cfg_token = str(cfg.get("token") or "").strip()
        self._cfg_cookie = str(cfg.get("cookie") or "").strip()
        self._execute_locks: dict[str, asyncio.Lock] = {}

    def _lock_for(self, dts_no: str) -> asyncio.Lock:
        lock = self._execute_locks.get(dts_no)
        if lock is None:
            lock = asyncio.Lock()
            self._execute_locks[dts_no] = lock
        return lock

    def _endpoint(self):
        url = (os.getenv("DTS_MCP_URL") or self._cfg_url).strip().rstrip("/")
        if not url:
            raise HTTPException(503, "未配置 DTS_MCP_URL，请在环境变量或 review.local.json 中配置。")
        parsed = urlsplit(url)
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            raise HTTPException(503, "DTS_MCP_URL 配置无效，仅支持 http/https 地址。")
        return url

    def _file_base_url(self):
        base = (os.getenv("DTS_FILE_BASE_URL") or self._cfg_file_base).strip().rstrip("/")
        if not base:
            raise HTTPException(503, "未配置 DTS_FILE_BASE_URL，无法代理下载 DTS 附件或图片。")
        parsed = urlsplit(base)
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            raise HTTPException(503, "DTS_FILE_BASE_URL 配置无效，仅支持 http/https 地址。")
        return base

    def _headers(self):
        token = (os.getenv("DTS_MCP_X_AUTH_TOKEN") or self._cfg_token).strip()
        cookie = (os.getenv("DTS_MCP_COOKIE") or self._cfg_cookie).strip()
        if not token:
            raise HTTPException(503, "未配置 DTS_MCP_X_AUTH_TOKEN，请先配置认证 Token。")
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
            "MCP-Protocol-Version": "2025-03-26",
            "x-auth-token": token,
        }
        if cookie:
            headers["cookie"] = cookie
        return headers

    def _call(self, tool, arguments):
        url = self._endpoint()
        headers = self._headers()
        payload = json.dumps(
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {"name": tool, "arguments": arguments},
            },
            ensure_ascii=False,
        ).encode("utf-8")
        request = urllib.request.Request(url, data=payload, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(request, timeout=20) as response:
                outer = _parse_mcp_payload(response.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            raise HTTPException(502, f"DTS MCP 网关返回 HTTP {exc.code}。") from exc
        except (urllib.error.URLError, TimeoutError) as exc:
            raise HTTPException(502, "无法连接 DTS MCP 网关。") from exc
        except (ValueError, KeyError) as exc:
            raise HTTPException(502, "DTS MCP 返回格式异常。") from exc

        if outer.get("error"):
            raise HTTPException(502, outer["error"].get("message", "DTS MCP 调用失败。"))
        try:
            text = outer["result"]["content"][0]["text"]
            inner = json.loads(text)
        except (KeyError, IndexError, TypeError, ValueError) as exc:
            raise HTTPException(502, "DTS MCP 未返回有效问题单数据。") from exc
        if inner.get("status") != "success":
            raise HTTPException(502, inner.get("error") or "DTS 问题单查询失败。")
        return inner.get("result") or {}

    async def tickets(self, page, page_size, filter_id, brief):
        arguments = {
            "arg0": page,
            "arg1": page_size,
            "arg2": "",
            "arg3": "PBI",
            "arg4": FILTERS[filter_id],
            "arg5": "",
            "arg6": brief,
            "arg7": [],
            "arg8": [],
            "arg9": [],
            "arg10": False,
            "arg11": FIELDS,
            "arg12": [],
            "arg13": [],
            "arg14": True,
            "arg15": True,
        }
        result = await asyncio.to_thread(self._call, "listByVersionAndHead", arguments)
        rows = result.get("datas") or []
        tickets = [
            {
                "id": row.get("dtsBizNo", ""),
                "title": row.get("briefDesc", ""),
                "status": row.get("dtsStatus", ""),
                "statusName": row.get("dtsStatusName", ""),
                "flowState": row.get("flowState", ""),
                "flowStateName": row.get("flowStateName", ""),
                "severity": row.get("serverityNo", ""),
                "severityName": row.get("serverityNoName", ""),
                "product": row.get("sProdNoName") or "",
                "version": row.get("sProdRNoName") or "",
                "url": row.get("outerLinkUrl") or "",
            }
            for row in rows
            if row.get("dtsBizNo")
        ]
        return {
            "tickets": tickets,
            "total": result.get("total", len(tickets)),
            "page": page,
            "pageSize": page_size,
            "filter": filter_id,
        }

    async def related_info(self, dts_no: str):
        dts_no = _validate_dts_no(dts_no)
        raw = await asyncio.to_thread(self._call, "getTicket", {"dtsBizNo": dts_no})
        return _normalize_detail(dts_no, raw if isinstance(raw, dict) else {})

    async def transition_config(self, dts_no: str):
        dts_no = _validate_dts_no(dts_no)
        raw = await asyncio.to_thread(self._call, "getTicket", {"dtsBizNo": dts_no})
        if not isinstance(raw, dict):
            raise HTTPException(502, "DTS 节点配置返回格式异常。")
        detail = _normalize_detail(dts_no, raw)
        node_data = raw.get("currentNodeData") if isinstance(raw.get("currentNodeData"), dict) else {}
        events = node_data.get("eventList") if isinstance(node_data.get("eventList"), list) else []
        fields = node_data.get("currentNodeFields") if isinstance(node_data.get("currentNodeFields"), list) else []
        draft = raw.get("draft") or node_data.get("draft") or raw.get("excuteDraft") or None
        initial_values = node_data.get("initialValues") if isinstance(node_data.get("initialValues"), dict) else {}
        return {
            "id": detail["id"],
            "title": detail["title"],
            "flowState": detail["flowState"],
            "flowStateName": detail["flowStateName"],
            "currentNodeCode": detail["statusCode"],
            "currentNodeName": detail["statusName"],
            "currentHandler": detail["currentHandler"],
            "canEdit": detail["canTransition"],
            "readOnlyReason": detail["transitionDisabledReason"],
            "pbiId": detail["pbiId"],
            "product": detail["product"],
            "version": detail["version"],
            "events": events,
            "fields": fields,
            "initialValues": initial_values,
            "draft": draft,
            "detail": detail,
        }

    async def field_options(self, body: FieldOptionsBody):
        tool = FIELD_TOOL_MAP[body.kind]
        result = await asyncio.to_thread(self._call, tool, body.arguments)
        return {"kind": body.kind, "result": result}

    async def save_draft(self, dts_no: str, body: SaveDraftBody):
        dts_no = _validate_dts_no(dts_no)
        _assert_no_blob_urls(body.dtsInfo)
        payload = {
            "dtsBizNo": dts_no,
            "eventNo": body.eventNo,
            "targetNodeNo": body.targetNodeNo,
            "dtsInfo": body.dtsInfo,
        }
        result = await asyncio.to_thread(self._call, "saveExcuteDraft", payload)
        return {"id": dts_no, "saved": True, "result": result}

    async def execute_ticket(self, dts_no: str, body: ExecuteTicketBody):
        dts_no = _validate_dts_no(dts_no)
        _assert_no_blob_urls(body.dtsInfo)
        lock = self._lock_for(dts_no)
        if lock.locked():
            raise HTTPException(409, "该单据正在提交走单，请等待本次结果返回后再确认。")
        async with lock:
            latest = await asyncio.to_thread(self._call, "getTicket", {"dtsBizNo": dts_no})
            latest_detail = _normalize_detail(dts_no, latest if isinstance(latest, dict) else {})
            if latest_detail["flowState"] != "FS00":
                raise HTTPException(409, f"单据当前状态为 {latest_detail['flowStateName'] or latest_detail['flowState']}，已不可走单。")
            if body.expectedNodeNo and latest_detail["statusCode"] and latest_detail["statusCode"] != body.expectedNodeNo:
                raise HTTPException(
                    409,
                    f"单据节点已变化（预期 {body.expectedNodeNo}，最新 {latest_detail['statusCode']}），已中止提交，请刷新核对。",
                )
            payload = {
                "dtsBizNo": dts_no,
                "eventNo": body.eventNo,
                "targetNodeNo": body.targetNodeNo,
                "dtsInfo": body.dtsInfo,
            }
            result = await asyncio.to_thread(self._call, "executeTicket", payload)
            return {"id": dts_no, "executed": True, "result": result}

    def _download_file(self, base: str, rel_path: str):
        headers = self._headers()
        query = urllib.parse.urlencode({"filePath": rel_path})
        target = f"{base}/v1/nfs/downLoadFile?{query}"
        request = urllib.request.Request(target, headers={"x-auth-token": headers["x-auth-token"], **({"cookie": headers["cookie"]} if "cookie" in headers else {})}, method="GET")
        try:
            with urllib.request.urlopen(request, timeout=20) as resp:
                data = resp.read(20 * 1024 * 1024 + 1)
                if len(data) > 20 * 1024 * 1024:
                    raise HTTPException(413, "文件体积超过 20MB 预览上限。")
                content_type = resp.headers.get("Content-Type", "application/octet-stream")
                return data, content_type
        except urllib.error.HTTPError as exc:
            raise HTTPException(502, f"DTS 文件下载返回 HTTP {exc.code}。") from exc
        except (urllib.error.URLError, TimeoutError) as exc:
            raise HTTPException(502, "无法连接 DTS 文件服务。") from exc

    async def proxy_file(self, dts_no: str, file_path: str):
        dts_no = _validate_dts_no(dts_no)
        rel_path = _validate_rel_file_path(file_path)
        base = self._file_base_url()
        raw = await asyncio.to_thread(self._call, "getTicket", {"dtsBizNo": dts_no})
        allowed = _collect_ticket_file_paths(raw if isinstance(raw, dict) else {})
        if rel_path not in allowed:
            raise HTTPException(403, "请求的文件引用不在当前单据授权清单内。")
        data, content_type = await asyncio.to_thread(self._download_file, base, rel_path)
        return Response(content=data, media_type=content_type)


def router():
    api = APIRouter(prefix="/api/dts")

    def client_of(request: Request) -> DtsMcpClient:
        return getattr(request.app.state, "dts", None) or DtsMcpClient()

    @api.get("/tickets")
    async def tickets(
        request: Request,
        page: int = Query(1, ge=1, le=100),
        page_size: int = Query(20, ge=1, le=200),
        filter: Literal["myTodos", "myCreate", "myProcessed", "myFollowed", "ccToMe", "myOverdue"] = "myTodos",
        brief: str = Query("", max_length=200),
    ):
        return await client_of(request).tickets(page, page_size, filter, brief.strip())

    @api.get("/tickets/{dts_no}/related-info")
    async def related_info(request: Request, dts_no: str):
        return await client_of(request).related_info(dts_no)

    @api.get("/tickets/{dts_no}/transition-config")
    async def transition_config(request: Request, dts_no: str):
        return await client_of(request).transition_config(dts_no)

    @api.post("/fields/options")
    async def field_options(request: Request, body: FieldOptionsBody):
        return await client_of(request).field_options(body)

    @api.post("/tickets/{dts_no}/draft")
    async def save_draft(request: Request, dts_no: str, body: SaveDraftBody):
        return await client_of(request).save_draft(dts_no, body)

    @api.post("/tickets/{dts_no}/execute")
    async def execute_ticket(request: Request, dts_no: str, body: ExecuteTicketBody):
        return await client_of(request).execute_ticket(dts_no, body)

    @api.get("/tickets/{dts_no}/files")
    async def proxy_file(request: Request, dts_no: str, path: str = Query(..., min_length=2, max_length=400)):
        return await client_of(request).proxy_file(dts_no, path)

    return api
