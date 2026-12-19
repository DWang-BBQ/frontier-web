import json
import os
import tempfile
import unittest
import urllib.error
import urllib.request
from contextlib import ExitStack
from io import BytesIO
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from bridge.service import create_app

API = "/api/dts/tickets"
HEADERS = {"X-Frontier": "dts"}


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
        with patch.dict(os.environ, {"DTS_MCP_URL": "", "DTS_MCP_X_AUTH_TOKEN": "", "DTS_MCP_COOKIE": ""}):
            client = self._client({})
            res = client.get(API)
            self.assertEqual(res.status_code, 503)
            self.assertIn("DTS_MCP_URL", res.json()["detail"])

        with patch.dict(os.environ, {"DTS_MCP_URL": "file:///etc/passwd", "DTS_MCP_X_AUTH_TOKEN": "tok"}):
            client = self._client({})
            res = client.get(API)
            self.assertEqual(res.status_code, 503)

        with patch.dict(os.environ, {"DTS_MCP_URL": "https://mcp.example.com/dts", "DTS_MCP_X_AUTH_TOKEN": ""}):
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
        with patch.dict(os.environ, {"DTS_MCP_URL": "", "DTS_MCP_X_AUTH_TOKEN": "", "DTS_MCP_COOKIE": ""}):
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
        with patch.dict(os.environ, {"DTS_MCP_URL": "https://env.example.com/dts", "DTS_MCP_X_AUTH_TOKEN": "env-token"}):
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
                "currentNodeFields": [],
                "initialValues": {"bIsNoModify": False},
            },
        }
        called_tools = []

        def fake_urlopen(req, timeout=20):
            if "/v1/nfs/downLoadFile" in req.full_url:
                return _FakeHttpResponse(b"%PDF-1.4", content_type="application/pdf")
            body = json.loads(req.data.decode("utf-8"))
            tool = body["params"]["name"]
            called_tools.append(tool)
            if tool == "getTicket":
                return _FakeHttpResponse(_mcp_wrap(ticket_raw))
            if tool in ("saveExcuteDraft", "executeTicket", "getDependencySelect"):
                return _FakeHttpResponse(_mcp_wrap({"ok": True, "tool": tool}))
            return _FakeHttpResponse(_mcp_wrap({}))

        config = {"dts": {"url": "https://mcp.example.com/dts", "file_base_url": "https://files.example.com", "token": "tok"}}
        with patch.dict(os.environ, {"DTS_MCP_URL": "", "DTS_FILE_BASE_URL": "", "DTS_MCP_X_AUTH_TOKEN": ""}):
            client = self._client(config)
            with patch.object(urllib.request, "urlopen", side_effect=fake_urlopen):
                # Detail & transition config
                detail = client.get(f"{API}/DTS2026110300546/related-info")
                self.assertEqual(detail.status_code, 200, detail.text)
                self.assertTrue(detail.json()["canTransition"])

                tcfg = client.get(f"{API}/DTS2026110300546/transition-config")
                self.assertEqual(tcfg.status_code, 200, tcfg.text)
                self.assertEqual(tcfg.json()["currentNodeCode"], "DTS009")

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

    def test_validates_query_and_maps_upstream_errors(self):
        config = {"dts": {"url": "https://mcp.example.com/dts", "token": "tok"}}
        with patch.dict(os.environ, {"DTS_MCP_URL": "", "DTS_MCP_X_AUTH_TOKEN": ""}):
            client = self._client(config)
            self.assertEqual(client.get(API, params={"filter": "invalid"}).status_code, 422)
            err = urllib.error.HTTPError("https://mcp.example.com/dts", 500, "err", {}, BytesIO(b""))
            with patch.object(urllib.request, "urlopen", side_effect=err):
                res = client.get(API)
            self.assertEqual(res.status_code, 502)


if __name__ == "__main__":
    unittest.main()
