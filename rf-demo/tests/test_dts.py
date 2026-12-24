import json
import tempfile
import unittest
import urllib.error
import urllib.request
from contextlib import ExitStack
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from fastapi.testclient import TestClient

from bridge.service import create_app

API = "/api/dts/tickets"
HEADERS = {"X-Frontier": "dts"}


def _dts_env(**values):
    # Patching all of os.environ drops empty Git configuration values on Windows.
    return patch("bridge.dts.service.os", SimpleNamespace(getenv=values.get))


class _FakeHttpResponse:
    def __init__(self, body: str | bytes, content_type: str = "application/json"):
        self._data = body.encode("utf-8") if isinstance(body, str) else body
        self.headers = {"Content-Type": content_type}

    def read(self, _limit=-1):
        return self._data

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False


def _mcp_wrap(result_obj):
    inner = {"status": "success", "result": result_obj}
    outer = {"jsonrpc": "2.0", "id": 1, "result": {"content": [{"type": "text", "text": json.dumps(inner, ensure_ascii=False)}]}}
    return json.dumps(outer, ensure_ascii=False)


class DtsBridgeTest(unittest.TestCase):
    def _client(self, config):
        scope = ExitStack()
        self.addCleanup(scope.close)
        root = Path(scope.enter_context(tempfile.TemporaryDirectory()))
        app = create_app(root / ".review", config, dt_home=root / ".dt")
        return scope.enter_context(TestClient(app, base_url="http://127.0.0.1:8765"))

    def test_requires_configured_url_and_token(self):
        with _dts_env():
            client = self._client({})
            res = client.get(API)
            self.assertEqual(res.status_code, 503)
            self.assertIn("DTS_MCP_URL", res.json()["detail"])

        with _dts_env(DTS_MCP_URL="file:///etc/passwd", DTS_MCP_X_AUTH_TOKEN="tok"):
            client = self._client({})
            res = client.get(API)
            self.assertEqual(res.status_code, 503)

        with _dts_env(DTS_MCP_URL="https://mcp.example.com/dts"):
            client = self._client({})
            res = client.get(API)
            self.assertEqual(res.status_code, 503)
            self.assertIn("DTS_MCP_X_AUTH_TOKEN", res.json()["detail"])

    def test_fetches_and_maps_tickets_from_json_and_sse_responses(self):
        result_obj = {
            "total": 1,
            "datas": [{
                "dtsBizNo": "DTS20261219001",
                "briefDesc": "DPD 异常告警",
                "dtsStatus": "DTS005",
                "dtsStatusName": "定位中",
                "flowState": "FS00",
                "flowStateName": "处理中",
                "serverityNo": "Major",
                "serverityNoName": "严重",
                "sProdNoName": "RF-DPD",
                "sProdRNoName": "27B",
                "outerLinkUrl": "https://dts.example.com/DTS20261219001",
            }],
        }
        payload = _mcp_wrap(result_obj)
        captured = {}

        def fake_urlopen(req, timeout=20):
            captured["url"] = req.full_url
            captured["headers"] = dict(req.header_items())
            return _FakeHttpResponse(payload)

        config = {"dts": {"url": "https://mcp.example.com/dts", "token": "cfg-token", "cookie": "sid=1"}}
        with _dts_env(DTS_MCP_URL="", DTS_MCP_X_AUTH_TOKEN="", DTS_MCP_COOKIE=""):
            client = self._client(config)
            with patch.object(urllib.request, "urlopen", side_effect=fake_urlopen):
                res = client.get(API, params={"filter": "myTodos", "page": 1, "page_size": 10})
            self.assertEqual(res.status_code, 200, res.text)
            body = res.json()
            self.assertEqual(body["total"], 1)
            self.assertEqual(body["tickets"][0]["id"], "DTS20261219001")
            self.assertEqual(body["tickets"][0]["title"], "DPD 异常告警")
            self.assertEqual(body["tickets"][0]["severityName"], "严重")
            self.assertEqual(captured["url"], "https://mcp.example.com/dts")
            self.assertEqual(captured["headers"]["X-auth-token"], "cfg-token")
            self.assertEqual(captured["headers"]["Cookie"], "sid=1")

        # SSE-formatted MCP response + env override
        sse_body = "event: message\ndata: " + payload + "\n\n"
        with _dts_env(DTS_MCP_URL="https://env.example.com/dts", DTS_MCP_X_AUTH_TOKEN="env-token"):
            client = self._client(config)
            with patch.object(urllib.request, "urlopen", return_value=_FakeHttpResponse(sse_body)) as mock_open:
                res = client.get(API)
            self.assertEqual(res.status_code, 200, res.text)
            self.assertEqual(mock_open.call_args[0][0].full_url, "https://env.example.com/dts")

    def test_related_info_transition_config_draft_and_execute_boundaries(self):
        ticket_raw = {
            "dtsBizNo": "DTS2026110300546",
            "briefDesc": "多载波深度休眠异常",
            "detailDesc": "<p>日志见 https://logs.example.com/a.log</p><img src=\"/202611/ok.png\">",
            "flowState": "FS00",
            "flowStateName": "处理中",
            "flowBaseInfo": {"flowConfigId": "flow-27B"},
            "dtsStatus": "DTS009",
            "dtsStatusName": "开发人员实施修改",
            "pbiId": "264892208",
            "sProdNoName": "RF-Platform",
            "sProdRNoName": "27B",
            "attachments": [{"fileUrl": "/202611/report.pdf", "fileName": "report.pdf"}],
            "draft": {
                "nodeCode": "DTS009",
                "values": {
                    "sTestReport": '<p><img src="/202611/draft-shot.png" image-id="img0"></p>',
                },
            },
            "currentNodeData": {
                "nodeNo": "DTS009",
                "eventList": [{"eventNo": "DTSE0910", "label": "提交审核", "targetNodeNo": "DTS010", "targetNodeName": "审核"}],
                "currentNodeFields": [
                    {
                        "fieldId": "prodInfo",
                        "name": "产品/项目信息",
                        "fieldType": "product_select",
                        "required": True,
                        "options": [],
                        "contains": [
                            {"key": "sProdNo", "name": "产品", "value": "264417998", "cfSearcherType": "PBI"},
                            {"key": "sProdRNo", "name": "R版本", "value": "264418000"},
                        ],
                        "value": "",
                    },
                    {
                        "fieldId": "sSubsystemNo",
                        "name": "子系统",
                        "fieldType": "dependency_select",
                        "required": True,
                        "options": [],
                        "dependencyParentFields": ["sProdRNo"],
                        "optionChildrenFields": ["sModuleNo"],
                        "cfSearcherType": "PBI",
                        "value": {"key": "1138652507", "name": "系统架构"},
                    },
                ],
                "initialValues": {"bIsNoModify": False},
            },
        }
        called_tools = []
        called_arguments = {}

        def fake_urlopen(req, timeout=20):
            if "/v1/nfs/downLoadFile" in req.full_url:
                return _FakeHttpResponse(b"%PDF-1.4", content_type="application/pdf")
            body = json.loads(req.data.decode("utf-8"))
            tool = body["params"]["name"]
            called_tools.append(tool)
            called_arguments[tool] = body["params"]["arguments"]
            if tool == "getTicket":
                return _FakeHttpResponse(_mcp_wrap(ticket_raw))
            if tool in ("saveExcuteDraft", "executeTicket", "getDependencySelect"):
                return _FakeHttpResponse(_mcp_wrap({"ok": True, "tool": tool}))
            return _FakeHttpResponse(_mcp_wrap({}))

        config = {"dts": {"url": "https://mcp.example.com/dts", "file_base_url": "https://files.example.com", "token": "tok"}}
        with _dts_env():
            client = self._client(config)
            with patch.object(urllib.request, "urlopen", side_effect=fake_urlopen):
                # Detail & transition config
                detail = client.get(f"{API}/DTS2026110300546/related-info")
                self.assertEqual(detail.status_code, 200, detail.text)
                self.assertTrue(detail.json()["canTransition"])

                tcfg = client.get(f"{API}/DTS2026110300546/transition-config")
                self.assertEqual(tcfg.status_code, 200, tcfg.text)
                self.assertEqual(tcfg.json()["currentNodeCode"], "DTS009")
                self.assertEqual(called_arguments["getTicket"], {"arg0": ticket_raw["dtsBizNo"]})
                self.assertIs(tcfg.json()["initialValues"]["bIsNoModify"], False)
                self.assertEqual(tcfg.json()["events"][0]["targetNodeName"], "审核")
                self.assertEqual(detail.json()["version"], "27B")
                fields = {item["fieldId"]: item for item in tcfg.json()["fields"]}
                self.assertEqual(fields["prodInfo"]["control"], "cascade")
                self.assertEqual(fields["sSubsystemNo"]["dependencyParentFields"], ["sProdRNo"])
                self.assertEqual(fields["sSubsystemNo"]["optionChildrenFields"], ["sModuleNo"])
                self.assertEqual(fields["sSubsystemNo"]["cfSearcherType"], "PBI")
                self.assertEqual(fields["prodInfo"]["cascadeDependencies"]["sProdNo"]["productType"], "PBI")
                self.assertEqual(tcfg.json()["initialValues"]["sProdNo"], "264417998")
                self.assertEqual(tcfg.json()["initialValues"]["sProdRNo"], "264418000")
                self.assertEqual(tcfg.json()["initialValues"]["sSubsystemNo"], "1138652507")

                # Missing X-Frontier header must be rejected with 403
                self.assertEqual(client.post(f"{API}/DTS2026110300546/draft", json={"dtsInfo": {}}).status_code, 403)

                # blob: URL in draft/execute is blocked with 400
                bad_draft = client.post(
                    f"{API}/DTS2026110300546/draft",
                    json={"eventNo": "DTSE0910", "dtsInfo": {"sTestReport": '<img src="blob:http://localhost/1">'}},
                    headers=HEADERS,
                )
                self.assertEqual(bad_draft.status_code, 400)

                # Valid draft invokes exact official tool name saveExcuteDraft
                ok_draft = client.post(
                    f"{API}/DTS2026110300546/draft",
                    json={"eventNo": "DTSE0910", "targetNodeNo": "DTS010", "dtsInfo": {"bIsNoModify": False}},
                    headers=HEADERS,
                )
                self.assertEqual(ok_draft.status_code, 200, ok_draft.text)
                self.assertIn("saveExcuteDraft", called_tools)
                draft_args = called_arguments["saveExcuteDraft"]
                self.assertEqual(
                    draft_args,
                    {
                        "arg0": "DTS2026110300546",
                        "arg1": False,
                        "arg2": [
                            {"fieldId": "eventNo", "value": "DTSE0910"},
                            {"fieldId": "bIsNoModify", "value": False},
                        ],
                        "arg3": "flow-27B",
                    },
                )

                # Execute aborts with 409 if expectedNodeNo mismatches latest node
                stale_exec = client.post(
                    f"{API}/DTS2026110300546/execute",
                    json={"eventNo": "DTSE0910", "expectedNodeNo": "DTS004", "targetNodeNo": "DTS010", "dtsInfo": {}},
                    headers=HEADERS,
                )
                self.assertEqual(stale_exec.status_code, 409)

                # Execute succeeds when node matches
                ok_exec = client.post(
                    f"{API}/DTS2026110300546/execute",
                    json={"eventNo": "DTSE0910", "expectedNodeNo": "DTS009", "targetNodeNo": "DTS010", "dtsInfo": {"bIsNoModify": False}},
                    headers=HEADERS,
                )
                self.assertEqual(ok_exec.status_code, 200, ok_exec.text)
                self.assertIn("executeTicket", called_tools)
                execute_args = called_arguments["executeTicket"]
                self.assertEqual(
                    execute_args,
                    {
                        "arg0": "DTS2026110300546",
                        "arg1": "flow-27B",
                        "arg2": False,
                        "arg3": [
                            {"fieldId": "eventNo", "value": "DTSE0910"},
                            {"fieldId": "bIsNoModify", "value": False},
                        ],
                    },
                )

                # "No code modification" must preserve the boolean marker and omit hidden modify fields
                no_modify_exec = client.post(
                    f"{API}/DTS2026110300546/execute",
                    json={
                        "eventNo": "DTSE0910",
                        "expectedNodeNo": "DTS009",
                        "targetNodeNo": "DTS010",
                        "dtsInfo": {"bIsNoModify": True, "sHandlers": "demo 00000001"},
                    },
                    headers=HEADERS,
                )
                self.assertEqual(no_modify_exec.status_code, 200, no_modify_exec.text)
                no_modify_args = called_arguments["executeTicket"]
                self.assertEqual(
                    no_modify_args,
                    {
                        "arg0": "DTS2026110300546",
                        "arg1": "flow-27B",
                        "arg2": False,
                        "arg3": [
                            {"fieldId": "eventNo", "value": "DTSE0910"},
                            {"fieldId": "bIsNoModify", "value": True},
                            {"fieldId": "sHandlers", "value": "demo 00000001"},
                        ],
                    },
                )

                # Controlled file proxy: blocks traversal and unauthorized paths, serves authorized ticket path
                self.assertEqual(client.get(f"{API}/DTS2026110300546/files", params={"path": "/../etc/passwd"}).status_code, 400)
                self.assertEqual(client.get(f"{API}/DTS2026110300546/files", params={"path": "/202611/other.pdf"}).status_code, 403)
                ok_file = client.get(f"{API}/DTS2026110300546/files", params={"path": "/202611/report.pdf"})
                self.assertEqual(ok_file.status_code, 200)
                self.assertEqual(ok_file.content, b"%PDF-1.4")
                ok_draft_img = client.get(f"{API}/DTS2026110300546/files", params={"path": "/202611/draft-shot.png"})
                self.assertEqual(ok_draft_img.status_code, 200)

                # Field options proxy
                opts = client.post("/api/dts/fields/options", json={"kind": "dependency", "arguments": {"field": "x"}}, headers=HEADERS)
                self.assertEqual(opts.status_code, 200)
                self.assertIn("getDependencySelect", called_tools)

    def test_revalidates_ticket_before_writing_draft_or_transition(self):
        ticket = {
            "dtsBizNo": "DTS-MOCK", "flowState": "FS00", "pbiId": "lab",
            "flowBaseInfo": {"flowConfigId": "flow"},
            "dtsStatus": {"nodeNo": "A", "nodeName": "开发"},
            "flowConfig": [{"nodeNo": "A", "eventList": [{"eventNo": "submit", "targetNodeNo": "B"}]}],
        }
        request = {"expectedNodeNo": "A", "eventNo": "submit", "targetNodeNo": "B"}
        with _dts_env():
            client = self._client({})
            for action in ("draft", "execute"):
                for update, payload, expected in (
                    ({"permission": {"handle_ticket": False}}, {}, 409),
                    ({"isCurrentHandler": False}, {}, 409),
                    ({"flowState": "closed"}, {}, 409),
                    ({"flowBaseInfo": {}}, {}, 409),
                    ({"dtsBizNo": "DTS-OTHER"}, {}, 409),
                    ({}, {"eventNo": "unexpected"}, 409),
                    ({}, {"expectedNodeNo": "stale"}, 409),
                    ({}, {"targetNodeNo": "C"}, 409),
                    ({}, {"dtsInfo": {"eventNo": "unexpected"}}, 400),
                ):
                    with self.subTest(action=action, update=update, payload=payload), patch(
                        "bridge.dts.service.DtsMcpClient._call", return_value={**ticket, **update}
                    ) as call:
                        result = client.post(f"{API}/DTS-MOCK/{action}", json={**request, **payload}, headers=HEADERS)
                        self.assertEqual(result.status_code, expected, result.text)
                        self.assertTrue(all(args[0] == "getTicket" for args, _ in call.call_args_list))

    def test_dynamic_config_preserves_explicit_values_and_current_node_draft(self):
        ticket = {
            "flowState": "FS00", "sProdNo": "P1", "flowName": "演示流程",
            "currentNodeData": {
                "nodeNo": "A", "nodeName": "开发",
                "eventList": [{"eventNo": "submit", "targetNodeNo": "B"}],
                "initialValues": {"enabled": True, "notes": "initial"},
                "currentNodeFields": [
                    {"fieldId": "enabled", "fieldType": "select", "validator": "booleanType", "value": False},
                    {"fieldId": "notes", "fieldType": "text_area"},
                    {"fieldId": "category", "fieldType": "cascade_select", "contains": [{"key": "leaf", "value": None}]},
                ],
                "draft": {"values": {"notes": "", "enabled": False, "leaf": None}},
            },
        }
        with _dts_env(), patch("bridge.dts.service.DtsMcpClient._call", return_value=ticket):
            client = self._client({})
            result = client.get(f"{API}/DTS-MOCK/transition-config")
            self.assertEqual(result.status_code, 200, result.text)
            config = result.json()
            self.assertTrue(config["canEdit"])
            self.assertEqual(config["detail"]["flowName"], "演示流程")
            self.assertEqual(config["currentNodeCode"], "A")
            self.assertIs(config["initialValues"]["enabled"], False)
            self.assertIsNone(config["initialValues"]["leaf"])
            self.assertEqual(config["initialValues"]["notes"], "initial")
            self.assertEqual(config["draft"]["values"], ticket["currentNodeData"]["draft"]["values"])

    def test_unknown_fields_fallback_to_select_when_options_or_searcher_exist(self):
        ticket = {
            "flowState": "FS00",
            "currentNodeData": {
                "nodeNo": "DTS009",
                "eventList": [{"eventNo": "submit", "targetNodeNo": "DTS010"}],
                "currentNodeFields": [
                    {
                        "fieldId": "impactOfCustomerInterfaceChanges",
                        "name": "客户界面变更影响",
                        "fieldType": "legacy_radio",
                        "options": [{"key": "none", "name": "无影响"}],
                    },
                    {
                        "fieldId": "sReleaseByDeveloper",
                        "name": "缺陷引入子版本",
                        "fieldType": "limit_product_select",
                        "validatorType": "regExp",
                        "validator": "^[;,a-zA-Z0-9_-]*$|^\\*$",
                        "options": [],
                        "contains": [],
                        "cfSearcherType": "PBI",
                    },
                ],
            },
        }
        with _dts_env(), patch("bridge.dts.service.DtsMcpClient._call", return_value=ticket):
            client = self._client({})
            result = client.get(f"{API}/DTS-MOCK/transition-config")
            self.assertEqual(result.status_code, 200, result.text)
            fields = {item["fieldId"]: item for item in result.json()["fields"]}
            self.assertEqual(fields["impactOfCustomerInterfaceChanges"]["control"], "select")
            self.assertEqual(fields["sReleaseByDeveloper"]["control"], "select")

    def test_validates_query_and_maps_upstream_errors(self):
        config = {"dts": {"url": "https://mcp.example.com/dts", "token": "tok"}}
        with _dts_env():
            client = self._client(config)
            self.assertEqual(client.get(API, params={"filter": "invalid"}).status_code, 422)
            err = urllib.error.HTTPError("https://mcp.example.com/dts", 500, "err", {}, BytesIO(b""))
            with patch.object(urllib.request, "urlopen", side_effect=err):
                res = client.get(API)
            self.assertEqual(res.status_code, 502)
            limited = urllib.error.HTTPError("https://mcp.example.com/dts", 429, "limited", {}, BytesIO(b""))
            with patch.object(urllib.request, "urlopen", side_effect=limited) as call:
                res = client.post("/api/dts/fields/options", json={"kind": "dependency"}, headers=HEADERS)
            self.assertEqual(res.status_code, 429)
            call.assert_called_once()


if __name__ == "__main__":
    unittest.main()
