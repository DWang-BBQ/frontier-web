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


class _FakeHttpResponse:
    def __init__(self, body: str):
        self._data = body.encode("utf-8")

    def read(self):
        return self._data

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False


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
        inner = {
            "status": "success",
            "result": {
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
            },
        }
        outer = {"jsonrpc": "2.0", "id": 1, "result": {"content": [{"type": "text", "text": json.dumps(inner, ensure_ascii=False)}]}}
        captured = {}

        def fake_urlopen(req, timeout=20):
            captured["url"] = req.full_url
            captured["headers"] = dict(req.header_items())
            return _FakeHttpResponse(json.dumps(outer, ensure_ascii=False))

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
        sse_body = "event: message\ndata: " + json.dumps(outer, ensure_ascii=False) + "\n\n"
        with patch.dict(os.environ, {"DTS_MCP_URL": "https://env.example.com/dts", "DTS_MCP_X_AUTH_TOKEN": "env-token"}):
            client = self._client(config)
            with patch.object(urllib.request, "urlopen", return_value=_FakeHttpResponse(sse_body)) as mock_open:
                res = client.get(API)
            self.assertEqual(res.status_code, 200, res.text)
            self.assertEqual(mock_open.call_args[0][0].full_url, "https://env.example.com/dts")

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
