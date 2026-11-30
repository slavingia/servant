#!/usr/bin/env python3
"""Claude on Vertex (server/hermes_vertex.py) against a real, unmodified Hermes checkout.

Run with Hermes' Python: python scripts/test-hermes-vertex.py /path/to/hermes.
No network and no Google sign-in: credentials are test doubles and requests go to a mock
transport, so the test sees the exact request Hermes would send.
"""
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
if len(sys.argv) < 2:
    raise SystemExit("Usage: python scripts/test-hermes-vertex.py <hermes-source>")
HERMES = Path(sys.argv.pop(1)).resolve()
if not (HERMES / "hermes_cli/runtime_provider.py").is_file():
    raise SystemExit("Hermes source is required; this check cannot skip")
PROFILE = tempfile.TemporaryDirectory(prefix="servant-hermes-vertex-")
os.environ["HERMES_HOME"] = PROFILE.name
KEY_FILE = Path(PROFILE.name) / "sa.json"
KEY_FILE.write_text("{}")
CONFIG = {
    "model": {"default": "claude-test", "provider": "vertex-anthropic"},
    "vertex": {"project_id": "example-project", "region": "us"},
    "vertex_sa": {"project_id": "example-project", "region": "global", "credentials_file": str(KEY_FILE)},
    "fallback_providers": [{"provider": "vertex-anthropic-sa", "model": "claude-test-fallback"}],
}
(Path(PROFILE.name) / "config.yaml").write_text(json.dumps(CONFIG))
sys.path[:0] = [str(ROOT / "server"), str(HERMES)]

import httpx
import hermes_vertex
from google.auth.credentials import Credentials


class Refreshable(Credentials):
    def __init__(self, token):
        super().__init__()
        self._next = token

    def refresh(self, request):
        self.token = self._next


def reply(requests):
    def respond(request):
        requests.append(request)
        return httpx.Response(200, json={
            "id": "msg_test", "type": "message", "role": "assistant", "model": "claude-test",
            "content": [{"type": "text", "text": "OK"}], "stop_reason": "end_turn",
            "usage": {"input_tokens": 1, "output_tokens": 1}})
    return respond


class VertexClaude(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if hermes_vertex._native():
            raise SystemExit("This Hermes already has agent/vertex_anthropic.py; test against a stock checkout")
        assert hermes_vertex.install(CONFIG), "the profile names vertex-anthropic, so it should turn on"

    def send(self, client):
        requests = []
        client._client = httpx.Client(transport=httpx.MockTransport(reply(requests)))
        client.messages.create(model="claude-test", max_tokens=8, messages=[{"role": "user", "content": "hi"}])
        return requests[0]

    def test_off_unless_the_profile_names_it(self):
        self.assertFalse(hermes_vertex.wanted({"model": {"provider": "openrouter"}}))
        self.assertFalse(hermes_vertex.wanted({}))
        self.assertTrue(hermes_vertex.wanted({"model": {"provider": "openrouter"}, "fallback_providers": [{"provider": "vertex-anthropic-sa"}]}))

    def test_the_main_model_goes_to_vertex_signed_with_the_persons_google_sign_in(self):
        from hermes_cli.runtime_provider import resolve_runtime_provider
        from agent.anthropic_adapter import build_anthropic_client
        runtime = resolve_runtime_provider()  # from config.yaml, as Hermes does at startup
        self.assertEqual(runtime["api_mode"], "anthropic_messages")
        with patch("google.auth.default", return_value=(Refreshable("token-from-adc"), "some-other-project")):
            client = build_anthropic_client(runtime["api_key"], runtime["base_url"])
        request = self.send(client)
        self.assertEqual(request.url.host, "aiplatform.us.rep.googleapis.com")
        self.assertEqual(request.url.path, "/v1/projects/example-project/locations/us/publishers/anthropic/models/claude-test:rawPredict")
        self.assertEqual(request.headers["authorization"], "Bearer token-from-adc")
        self.assertNotIn("x-api-key", request.headers)
        self.assertNotIn("vertex-adc", request.headers.get("authorization", ""))
        self.assertEqual(json.loads(request.content)["anthropic_version"], "vertex-2023-10-16")

    def test_the_fallback_uses_the_service_account_file(self):
        from hermes_cli.runtime_provider import resolve_runtime_provider
        from agent.anthropic_adapter import build_anthropic_client
        runtime = resolve_runtime_provider(requested="vertex-anthropic-sa")
        with patch("google.oauth2.service_account.Credentials.from_service_account_file",
                   return_value=Refreshable("token-from-key-file")) as load:
            client = build_anthropic_client(runtime["api_key"], runtime["base_url"])
        self.assertEqual(load.call_args[0][0], str(KEY_FILE))
        request = self.send(client)
        self.assertEqual(request.url.host, "aiplatform.googleapis.com")
        self.assertEqual(request.headers["authorization"], "Bearer token-from-key-file")

    def test_hermes_fallback_chain_reaches_vertex_and_speaks_anthropic(self):
        # Hermes' own fallback code builds the client through resolve_provider_client, then picks
        # the API from the URL. Both have to land on Claude's messages API at Vertex.
        from agent.auxiliary_client import resolve_provider_client
        with patch("google.oauth2.service_account.Credentials.from_service_account_file",
                   return_value=Refreshable("token-from-key-file")):
            client, model = resolve_provider_client("vertex-anthropic-sa", "claude-test-fallback")
        self.assertEqual(model, "claude-test-fallback")
        self.assertTrue(str(client.base_url).rstrip("/").endswith("/anthropic"))

    def test_google_credentials_never_go_to_another_host(self):
        for url in ("https://evil.example/v1/projects/example-project/locations/us",
                    "https://aiplatform.googleapis.com/v1/projects/example-project/locations/us",
                    "http://aiplatform.us.rep.googleapis.com/v1/projects/example-project/locations/us",
                    "https://aiplatform.us.rep.googleapis.com/v1/projects/example-project/locations/us?x=1"):
            with self.assertRaises(ValueError, msg=url):
                hermes_vertex.build_client(url)

    def test_missing_settings_fail_with_what_to_add(self):
        with self.assertRaisesRegex(ValueError, "vertex.project_id"):
            hermes_vertex.resolve_runtime("vertex-anthropic", config={})
        with self.assertRaisesRegex(ValueError, "credentials_file"):
            hermes_vertex.resolve_runtime("vertex-anthropic-sa", config={"vertex_sa": {"project_id": "example-project", "region": "us"}})

    def test_other_providers_are_untouched(self):
        from hermes_cli.runtime_provider import resolve_runtime_provider
        from agent.anthropic_adapter import build_anthropic_client
        client = build_anthropic_client("sk-ant-test-not-real", "https://api.anthropic.com")
        self.assertNotEqual(type(client).__name__, "AnthropicVertex")
        os.environ["OPENROUTER_API_KEY"] = "test-not-real"
        self.assertEqual(resolve_runtime_provider(requested="openrouter")["provider"], "openrouter")


if __name__ == "__main__":
    unittest.main(verbosity=2)
