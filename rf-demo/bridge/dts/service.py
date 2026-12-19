"""FastAPI router that proxies DTS ticket queries to a configured DTS MCP gateway."""

import asyncio
import json
import os
import urllib.error
import urllib.request
from typing import Literal
from urllib.parse import urlsplit

from fastapi import APIRouter, HTTPException, Query, Request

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


class DtsMcpClient:
    def __init__(self, config=None):
        cfg = config.get("dts", {}) if isinstance(config, dict) and isinstance(config.get("dts"), dict) else {}
        self._cfg_url = str(cfg.get("url") or "").strip()
        self._cfg_token = str(cfg.get("token") or "").strip()
        self._cfg_cookie = str(cfg.get("cookie") or "").strip()

    def _endpoint(self):
        url = (os.getenv("DTS_MCP_URL") or self._cfg_url).strip().rstrip("/")
        if not url:
            raise HTTPException(503, "未配置 DTS_MCP_URL，请在环境变量或 review.local.json 中配置。")
        parsed = urlsplit(url)
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            raise HTTPException(503, "DTS_MCP_URL 配置无效，仅支持 http/https 地址。")
        return url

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


def router():
    api = APIRouter(prefix="/api/dts")

    @api.get("/tickets")
    async def tickets(
        request: Request,
        page: int = Query(1, ge=1, le=100),
        page_size: int = Query(20, ge=1, le=200),
        filter: Literal["myTodos", "myCreate", "myProcessed", "myFollowed", "ccToMe", "myOverdue"] = "myTodos",
        brief: str = Query("", max_length=200),
    ):
        client = getattr(request.app.state, "dts", None) or DtsMcpClient()
        return await client.tickets(page, page_size, filter, brief.strip())

    return api
