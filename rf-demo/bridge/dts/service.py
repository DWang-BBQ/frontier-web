"""FastAPI router that proxies DTS ticket queries, detail/transition config, draft and execute calls."""

import asyncio
import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime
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
    expectedNodeNo: str = Field(default="", max_length=64)
    eventNo: str = Field(default="", max_length=64)
    targetNodeNo: str = Field(default="", max_length=64)
    dtsInfo: dict[str, Any] = Field(default_factory=dict)


class ExecuteTicketBody(SaveDraftBody):
    eventNo: str = Field(min_length=1, max_length=64)
    expectedNodeNo: str = Field(min_length=1, max_length=64)
    targetNodeNo: str = Field(min_length=1, max_length=64)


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


def _status_parts(raw: dict[str, Any]) -> tuple[str, str]:
    status = raw.get("dtsStatus")
    current = raw.get("currentNodeData") if isinstance(raw.get("currentNodeData"), dict) else {}
    code = status.get("nodeNo") if isinstance(status, dict) else status
    name = status.get("nodeName") if isinstance(status, dict) else None
    return str(code or current.get("nodeNo") or ""), str(name or raw.get("dtsStatusName") or current.get("nodeName") or "")


def _flow_config(raw: dict[str, Any]) -> list[dict[str, Any]]:
    nodes = raw.get("flowConfig") if isinstance(raw.get("flowConfig"), list) else []
    return [node for node in nodes if isinstance(node, dict)]


def _current_flow_node(raw: dict[str, Any], status_code: str = "") -> dict[str, Any]:
    if not status_code:
        status_code = _status_parts(raw)[0]
    for node in _flow_config(raw):
        if (node.get("nodeNo") == status_code if status_code else node.get("isCurrent") is True):
            return node
    return {}


def _node_data_records(raw: dict[str, Any], node_code: str = "") -> list[dict[str, Any]]:
    nodes = raw.get("nodeDatas") if isinstance(raw.get("nodeDatas"), list) else []
    records: list[dict[str, Any]] = []
    for node in nodes:
        if not isinstance(node, dict):
            continue
        if node_code and node.get("nodeNo") != node_code:
            continue
        for record in node.get("datas") or []:
            if isinstance(record, dict) and isinstance(record.get("data"), list):
                records.append({**record, "nodeNo": node.get("nodeNo", ""), "nodeName": node.get("nodeName", "")})
    return sorted(records, key=lambda item: str(item.get("lastHandleTime") or 0).zfill(16))


def _field_scalar(field: dict[str, Any]) -> Any:
    value = field.get("value")
    if isinstance(value, dict):
        return value.get("key", value.get("eventNo", value.get("value")))
    return value


def _values_from_fields(fields: list[dict[str, Any]]) -> dict[str, Any]:
    values: dict[str, Any] = {}
    for field in fields:
        if not isinstance(field, dict) or not field.get("fieldId"):
            continue
        if "value" in field:
            values[str(field["fieldId"])] = _field_scalar(field)
        for item in field.get("contains") or []:
            if isinstance(item, dict) and item.get("key") and "value" in item:
                values[str(item["key"])] = item.get("value")
    return values


def _latest_node_values(raw: dict[str, Any], node_code: str = "") -> dict[str, Any]:
    records = _node_data_records(raw, node_code)
    if not records:
        return {}
    return _values_from_fields(records[-1].get("data") or [])


def _all_latest_values(raw: dict[str, Any]) -> dict[str, Any]:
    latest = {}
    for record in _node_data_records(raw):
        latest.pop(record["nodeNo"], None)
        latest[record["nodeNo"]] = record
    values = {}
    for record in latest.values():
        values.update(_values_from_fields(record["data"]))
    return values


def _normalize_events(raw: dict[str, Any]) -> list[dict[str, str]]:
    node = _current_flow_node(raw)
    raw_events = node.get("eventList") if isinstance(node.get("eventList"), list) else []
    if not raw_events:
        current_node = raw.get("currentNodeData") if isinstance(raw.get("currentNodeData"), dict) else {}
        raw_events = current_node.get("eventList") if isinstance(current_node.get("eventList"), list) else []
    names = {str(item.get("nodeNo") or ""): str(item.get("nodeName") or "") for item in _flow_config(raw)}
    events: list[dict[str, str]] = []
    for event in raw_events:
        if not isinstance(event, dict) or not event.get("eventNo"):
            continue
        target = str(event.get("targetNodeNo") or "")
        events.append({
            "eventNo": str(event["eventNo"]),
            "label": str(event.get("label") or event.get("eventName") or event.get("name") or event["eventNo"]),
            "targetNodeNo": target,
            "targetNodeName": str(event.get("targetNodeName") or names.get(target, "")),
        })
    return events


FIELD_SECTIONS = {
    "eventNo": "flow",
    "sHandlers": "flow",
    "bIsNoModify": "flow",
    "sCopyers": "flow",
    "sCopyGroups": "flow",
    "sReasonAnalysis": "locate",
    "_defectCauseCategory": "locate",
    "_defectType": "locate",
    "pseudoUOughtQbiTrigger": "locate",
    "bIsNetLocation": "locate",
    "GenerateByAI": "locate",
    "bIsSuspectedVUL": "locate",
    "sReleaseByDeveloper": "locate",
    "sAttackVector": "locate",
    "scvss": "locate",
    "vulDraftUrl": "locate",
    "sAchieveDescibe": "modify",
    "sModifyDocument": "modify",
    "sHandleSuggest": "opinion",
    "sTestSuggest": "test",
    "sTestReport": "test",
    "sAttachment": "test",
}


def _field_control(field: dict[str, Any]) -> str:
    field_type = str(field.get("fieldType") or "")
    validator = str(field.get("validator") or "")
    if field_type in {"user_search_select", "group_search_select"}:
        return "handler" if field_type == "user_search_select" else "text"
    if field_type in {"rich_text"}:
        return "richtext"
    if field_type in {"text_area"}:
        return "multiline"
    if field_type in {"attachment"}:
        return "attachment"
    if field_type in {"cascade_select"}:
        return "cascade"
    if field_type in {"dependency_select"}:
        return "select"
    if field_type in {"date_picker"}:
        return "date"
    if field_type in {"input", "ppm"}:
        return "text"
    if field_type in {"select", "product_select", "limit_product_select", "product_project_team", "rally_select"}:
        if validator == "booleanType":
            return "boolean"
        contains = field.get("contains") if isinstance(field.get("contains"), list) else []
        if contains:
            return "cascade"
        if field.get("options") or field.get("cfSearcherType"):
            return "select"
        return "select" if field_type == "select" else "unknown"
    if field.get("options") or field.get("cfSearcherType"):
        return "select"
    return "unknown"


def _field_options(field: dict[str, Any]) -> list[dict[str, Any]]:
    options: list[dict[str, Any]] = []
    for option in field.get("options") or []:
        if not isinstance(option, dict) or option.get("key") is None:
            continue
        key = option["key"]
        options.append({
            "key": key if isinstance(key, bool) else str(key),
            "label": str(option.get("name") or option.get("nameCn") or option.get("label") or key),
        })
    return options


def _field_relations(field: dict[str, Any], relation_rules: list[dict[str, Any]]) -> list[dict[str, Any]]:
    relations: list[dict[str, Any]] = []
    field_id = str(field.get("fieldId") or "")
    for rule in relation_rules:
        if not isinstance(rule, dict) or rule.get("slave") != field_id:
            continue
        for relation in rule.get("relation") or []:
            if not isinstance(relation, dict):
                continue
            master = str(rule.get("master") or "")
            master_value = relation.get("masterValue") if isinstance(relation.get("masterValue"), dict) else {}
            if "key" in master_value:
                equals = master_value.get("key")
            elif "eventNo" in master_value:
                equals = master_value.get("eventNo")
                if master != "eventNo":
                    master = "eventNo"
            else:
                continue
            slave_data = relation.get("slaveData") if isinstance(relation.get("slaveData"), dict) else {}
            set_data = {
                key: slave_data[key]
                for key in ("hidden", "required")
                if key in slave_data
            }
            if not set_data:
                continue
            relations.append({"when": {"fieldId": master, "equals": equals}, "set": set_data})
    return relations


def _normalize_fields(raw: dict[str, Any]) -> list[dict[str, Any]]:
    current_node = raw.get("currentNodeData") if isinstance(raw.get("currentNodeData"), dict) else {}
    raw_fields = current_node.get("currentNodeFields") if isinstance(current_node.get("currentNodeFields"), list) else []
    relation_rules = current_node.get("relation") if isinstance(current_node.get("relation"), list) else []
    fields: list[dict[str, Any]] = []
    for field in raw_fields:
        if not isinstance(field, dict) or not field.get("fieldId") or field.get("fieldId") == "eventNo":
            continue
        field_id = str(field["fieldId"])
        if field.get("control") and not field.get("fieldType"):
            fields.append(field)
            continue
        control = _field_control(field)
        options = _field_options(field)
        contains = field.get("contains") if isinstance(field.get("contains"), list) else []
        normalized: dict[str, Any] = {
            "fieldId": field_id,
            "label": str(field.get("name") or field_id),
            "section": FIELD_SECTIONS.get(field_id, "other"),
            "control": control,
            "required": bool(field.get("required")),
            "hidden": bool(field.get("hidden")),
            "editable": field.get("editable") is not False and not field.get("readonly"),
            "options": options,
        }
        if isinstance(field.get("dependencyParentFields"), list):
            normalized["dependencyParentFields"] = [
                str(item) for item in field["dependencyParentFields"] if item
            ]
        if isinstance(field.get("optionChildrenFields"), list):
            normalized["optionChildrenFields"] = [
                str(item) for item in field["optionChildrenFields"] if item
            ]
        if field.get("cfSearcherType"):
            normalized["cfSearcherType"] = str(field["cfSearcherType"])
        if field.get("placeHolder") is not None:
            normalized["placeholder"] = str(field.get("placeHolder"))
        if field.get("tips"):
            normalized["help"] = str(field.get("tips"))
        if control == "cascade" and contains:
            normalized["cascadeKeys"] = [str(item.get("key")) for item in contains if isinstance(item, dict) and item.get("key")]
            normalized["cascadeLabels"] = [str(item.get("name") or item.get("key") or "") for item in contains if isinstance(item, dict)]
            normalized["cascadeDependencies"] = {
                str(item.get("key")): {
                    "parentFields": [str(parent) for parent in item.get("dependencyParentFields") or [] if parent],
                    "children": [str(child) for child in item.get("optionChildrenFields") or [] if child],
                    "required": bool(item.get("required")),
                    "productType": str(item.get("cfSearcherType") or ""),
                }
                for item in contains
                if isinstance(item, dict) and item.get("key")
            }
        relations = _field_relations(field, relation_rules)
        if relations:
            normalized["relations"] = relations
        if control == "boolean" and options:
            normalized["booleanLabels"] = [
                next((option["label"] for option in options if option["key"] is True), "是"),
                next((option["label"] for option in options if option["key"] is False), "否"),
            ]
        fields.append(normalized)
    return fields


def _normalize_draft(raw: dict[str, Any], status_code: str, current_handler: str) -> dict[str, Any] | None:
    if not raw.get("isExistDraft"):
        return None
    current_node = raw.get("currentNodeData") if isinstance(raw.get("currentNodeData"), dict) else {}
    raw_fields = current_node.get("currentNodeFields") if isinstance(current_node.get("currentNodeFields"), list) else []
    values = _values_from_fields(raw_fields)
    if not values:
        return None
    return {
        "source": "远端 DTS 草稿",
        "updatedAt": "",
        "eventNo": str(values.get("eventNo") or ""),
        "nodeCode": status_code,
        "handler": current_handler,
        "values": values,
    }


def _coerce_draft(draft: Any, status_code: str, current_handler: str) -> dict[str, Any] | None:
    if not isinstance(draft, dict) or not isinstance(draft.get("values"), dict):
        return None
    return {
        "source": str(draft.get("source") or "远端 DTS 草稿"),
        "updatedAt": str(draft.get("updatedAt") or ""),
        "eventNo": str(draft.get("eventNo") or ""),
        "nodeCode": str(draft.get("nodeCode") or status_code),
        "handler": str(draft.get("handler") or current_handler),
        "values": draft["values"],
    }


def _format_timestamp(value: Any) -> str:
    if isinstance(value, (int, float)) and value > 10_000_000_000:
        return datetime.fromtimestamp(value / 1000).strftime("%Y-%m-%d %H:%M:%S")
    return str(value or "")


def _remote_node_records(raw: dict[str, Any]) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    for record in _node_data_records(raw):
        values = _values_from_fields(record.get("data") or [])
        event_name = ""
        for field in record.get("data") or []:
            if isinstance(field, dict) and field.get("fieldId") == "eventNo" and isinstance(field.get("value"), dict):
                event_name = str(field["value"].get("name") or "")
        records.append({
            "nodeCode": str(record.get("nodeNo") or ""),
            "nodeName": str(record.get("nodeName") or ""),
            "handler": str(record.get("handler") or ""),
            "handledAt": _format_timestamp(record.get("lastHandleTime")),
            "eventName": event_name,
            "reasonAnalysis": str(values.get("sReasonAnalysis") or ""),
            "modifyDocument": str(values.get("sModifyDocument") or ""),
            "achieveDescribe": str(values.get("sAchieveDescibe") or ""),
            "testReport": str(values.get("sTestReport") or ""),
            "testSuggest": str(values.get("sTestSuggest") or ""),
            "reviewerSuggest": str(values.get("sSuggestByReviewer") or ""),
            "handleSuggest": str(values.get("sHandleSuggest") or ""),
        })
    return records


def _normalize_detail(dts_no: str, raw: dict[str, Any]) -> dict[str, Any]:
    current_node_data = raw.get("currentNodeData") if isinstance(raw.get("currentNodeData"), dict) else {}
    flow_base = raw.get("flowBaseInfo") if isinstance(raw.get("flowBaseInfo"), dict) else {}
    status_code, status_name = _status_parts(raw)
    flow_state = str(raw.get("flowState") or "")
    events = _normalize_events(raw)
    values = _all_latest_values(raw)
    has_draft = bool(raw.get("isExistDraft") or raw.get("draft") or current_node_data.get("draft") or raw.get("excuteDraft"))
    permission = raw.get("permission") if isinstance(raw.get("permission"), dict) else {}
    can_handle = permission.get("handle_ticket", True) is True and raw.get("isCurrentHandler", True) is True
    product_id = raw.get("pbiId") or raw.get("sProdNo") or values.get("sProdNo")
    can_transition = bool(flow_state == "FS00" and status_code and events and product_id and can_handle)
    disabled_reason = ""
    if flow_state and flow_state != "FS00":
        disabled_reason = "当前状态不可走单"
    elif not can_handle:
        disabled_reason = "当前账号没有该节点的走单权限"
    elif not can_transition:
        disabled_reason = "当前节点配置、产品信息或可用动作不完整"

    attachments = values.get("sAttachment") or raw.get("attachments") or raw.get("sAttachment") or []
    if not isinstance(attachments, list):
        attachments = []

    return {
        "id": str(raw.get("dtsBizNo") or dts_no),
        "title": str(raw.get("briefDesc") or values.get("sBriefDescription") or raw.get("sBriefDescription") or dts_no),
        "flowName": str(raw.get("flowName") or flow_base.get("flowNameCn") or raw.get("sConfigFlowTypeName") or ""),
        "flowState": flow_state,
        "flowStateName": str(raw.get("flowStateName") or ""),
        "statusCode": status_code,
        "statusName": status_name,
        "severity": str(values.get("sSeverityNo") or raw.get("serverityNo") or raw.get("sSeverityNo") or ""),
        "severityName": str(values.get("sSeverityNoName") or raw.get("serverityNoName") or raw.get("sSeverityNoName") or ""),
        "product": str(values.get("sProdNoName") or raw.get("sProdNoName") or ""),
        "version": str(values.get("sProdRNoName") or values.get("sProdBNoName") or raw.get("sProdRNoName") or raw.get("sProdBNoName") or ""),
        "creator": str(raw.get("submitUser") or raw.get("creator") or values.get("sCreateUser") or raw.get("sCreateUser") or ""),
        "createdAt": str(raw.get("createTime") or raw.get("dCreateTime") or ""),
        "currentHandler": str(raw.get("currentHandler") or raw.get("sHandlers") or ""),
        "remoteUrl": str(raw.get("outerLinkUrl") or ""),
        "pbiId": str(raw.get("pbiId") or ""),
        "detailDesc": str(values.get("sDetailDescription") or raw.get("detailDesc") or raw.get("sDetailDescription") or ""),
        "recurrenceCondition": str(values.get("sRecurrenceCondition") or raw.get("sRecurrenceCondition") or ""),
        "recurrenceType": str(values.get("uRecurrenceName") or raw.get("uRecurrenceName") or raw.get("uRecurrence") or ""),
        "recurrenceTimes": str(values.get("problemRecurrencesTimes") or raw.get("problemRecurrencesTimes") or ""),
        "nodeRecords": _remote_node_records(raw) or _extract_node_records(raw),
        "flowLogs": raw.get("flowLog") if isinstance(raw.get("flowLog"), list) else [],
        "bizLogs": raw.get("bizLog") if isinstance(raw.get("bizLog"), list) else [],
        "attachments": attachments,
        "autoLog": str(values.get("autoLog") or raw.get("autoLog") or ""),
        "logfilesAndKeywords": str(values.get("logfilesAndKeywords") or raw.get("logfilesAndKeywords") or ""),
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


def _mcp_dts_info(event_no: str, dts_info: dict[str, Any]) -> list[dict[str, Any]]:
    if dts_info.get("eventNo", event_no) != event_no:
        raise HTTPException(400, "处理方式与提交内容不一致。")
    values = {"eventNo": event_no, **dts_info}
    return [{"fieldId": key, "value": value} for key, value in values.items()]


def _checked_flow_id(dts_no: str, raw: Any, body: SaveDraftBody) -> str:
    if not isinstance(raw, dict):
        raise HTTPException(502, "DTS 节点配置返回格式异常。")
    detail = _normalize_detail(dts_no, raw)
    if detail["id"] != dts_no or not detail["canTransition"]:
        raise HTTPException(409, detail["transitionDisabledReason"] or "单据编号不一致，请刷新核对。")
    if body.expectedNodeNo and detail["statusCode"] != body.expectedNodeNo:
        raise HTTPException(409, "单据节点已变化，请刷新核对。")
    if body.eventNo or body.targetNodeNo:
        if not any(event["eventNo"] == body.eventNo and event["targetNodeNo"] == body.targetNodeNo
                   for event in _normalize_events(raw)):
            raise HTTPException(409, "处理方式或目标节点已变化，请刷新核对。")
    base = raw.get("flowBaseInfo")
    flow_id = str(base.get("flowConfigId") or "").strip() if isinstance(base, dict) else ""
    if not flow_id:
        raise HTTPException(409, "缺少流程配置编号，请刷新核对。")
    return flow_id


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
            raise HTTPException(429 if exc.code == 429 else 502, f"DTS MCP 网关返回 HTTP {exc.code}。") from exc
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
        if not isinstance(inner, dict):
            raise HTTPException(502, "DTS MCP 返回格式异常。")
        if inner.get("status") != "success":
            raise HTTPException(502, inner.get("error") or "DTS 问题单查询失败。")
        return inner.get("result")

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
        if not isinstance(result, dict):
            raise HTTPException(502, "DTS 问题单列表返回格式异常。")
        rows = result.get("datas") or []
        tickets = [
            {
                "id": row.get("dtsBizNo", ""),
                "title": row.get("briefDesc", ""),
                "status": _status_parts(row)[0],
                "statusName": _status_parts(row)[1],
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
        raw = await asyncio.to_thread(self._call, "getTicket", {"arg0": dts_no})
        return _normalize_detail(dts_no, raw if isinstance(raw, dict) else {})

    async def transition_config(self, dts_no: str):
        dts_no = _validate_dts_no(dts_no)
        raw = await asyncio.to_thread(self._call, "getTicket", {"arg0": dts_no})
        if not isinstance(raw, dict):
            raise HTTPException(502, "DTS 节点配置返回格式异常。")
        detail = _normalize_detail(dts_no, raw)
        events = _normalize_events(raw)
        fields = _normalize_fields(raw)
        base_values = _all_latest_values(raw)
        current_values = _latest_node_values(raw, detail["statusCode"])
        current_node = raw.get("currentNodeData") if isinstance(raw.get("currentNodeData"), dict) else {}
        current_fields = current_node.get("currentNodeFields") if isinstance(current_node.get("currentNodeFields"), list) else []
        current_field_values = _values_from_fields(current_fields)
        defaults = current_node.get("initialValues")
        initial_values = {
            **base_values, **current_values,
            **(defaults if isinstance(defaults, dict) else {}), **current_field_values,
        }
        draft = next((item for data in (raw.get("draft"), current_node.get("draft"), raw.get("excuteDraft"))
                      if (item := _coerce_draft(data, detail["statusCode"], detail["currentHandler"]))), None)
        draft = draft or _normalize_draft(raw, detail["statusCode"], detail["currentHandler"])
        # A past node action is not the default action for this transition.
        initial_values["eventNo"] = current_field_values.get("eventNo") or (events[0]["eventNo"] if events else "")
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
        return await self._write_ticket(dts_no, body, draft=True)

    async def execute_ticket(self, dts_no: str, body: ExecuteTicketBody):
        return await self._write_ticket(dts_no, body, draft=False)

    async def _write_ticket(self, dts_no: str, body: SaveDraftBody, *, draft: bool):
        dts_no = _validate_dts_no(dts_no)
        _assert_no_blob_urls(body.dtsInfo)
        fields = _mcp_dts_info(body.eventNo, body.dtsInfo)
        lock = self._lock_for(dts_no)
        if lock.locked():
            raise HTTPException(409, "该单据正在保存或走单，请等待本次结果返回后再确认。")
        async with lock:
            latest = await asyncio.to_thread(self._call, "getTicket", {"arg0": dts_no})
            flow_id = _checked_flow_id(dts_no, latest, body)
            if draft:
                tool, flag = "saveExcuteDraft", "saved"
                payload = {"arg0": dts_no, "arg1": False, "arg2": fields, "arg3": flow_id}
            else:
                tool, flag = "executeTicket", "executed"
                payload = {"arg0": dts_no, "arg1": flow_id, "arg2": False, "arg3": fields}
            result = await asyncio.to_thread(self._call, tool, payload)
            if result is False or (isinstance(result, dict) and result.get("ok") is False):
                raise HTTPException(502, "DTS 未确认操作成功，请刷新核对。")
            return {"id": dts_no, flag: True, "result": result}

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
        raw = await asyncio.to_thread(self._call, "getTicket", {"arg0": dts_no})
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
