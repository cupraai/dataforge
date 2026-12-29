from __future__ import annotations

import unittest
from unittest.mock import patch

import httpx

from dataforge.app.service_probe import probe_service as _probe_service
from dataforge.app.wire import ServiceProbeRequest
from dataforge.modules.training.fizgig_client import FizgigTokenStore
from dataforge.platform.settings import SettingsStore
from dataforge.platform.wire import AppSettingsUpdate
from testing_fixtures import create_test_db, forget_saved_settings, isolate_test_database

isolate_test_database()

_DB = create_test_db()
_SETTINGS = SettingsStore(db=_DB)
update_app_settings = _SETTINGS.update


def probe_service(request: ServiceProbeRequest, **kwargs):
    return _probe_service(request, settings=_SETTINGS.effective(), **kwargs)


_real_client = httpx.Client


def serving(handler):
    """Routes the probe's client to ``handler`` while keeping the base URL it was given."""

    def make_client(*_args: object, base_url: str = "", **kwargs: object) -> httpx.Client:
        return _real_client(
            base_url=base_url,
            headers=kwargs.get("headers"),
            transport=httpx.MockTransport(handler),
        )

    return patch("dataforge.app.service_probe.httpx.Client", make_client)


def serving_fizgig(handler):
    """The same for Fizgig, which has a client of its own."""

    def make_client(*_args: object, base_url: str = "", **_kwargs: object) -> httpx.Client:
        return _real_client(base_url=base_url, transport=httpx.MockTransport(handler))

    return patch("dataforge.modules.training.fizgig_client.httpx.Client", make_client)


class ProbeTests(unittest.TestCase):
    def setUp(self) -> None:
        self.fizgig_tokens = FizgigTokenStore()

    def tearDown(self) -> None:
        forget_saved_settings(_SETTINGS)
        self.fizgig_tokens.clear()

    def test_the_vision_server_lists_its_models(self) -> None:
        seen: list[httpx.Request] = []

        def handler(request: httpx.Request) -> httpx.Response:
            seen.append(request)
            return httpx.Response(200, json={"data": [{"id": "qwen38"}, {"id": "gemma4"}]})

        with serving(handler):
            result = probe_service(
                ServiceProbeRequest(
                    service="vision", base_url="http://127.0.0.1:8888/v1/", api_key="sk-test"
                )
            )

        self.assertTrue(result.reachable)
        self.assertEqual(result.models, ["gemma4", "qwen38"])
        self.assertEqual(str(seen[0].url), "http://127.0.0.1:8888/v1/models")
        self.assertEqual(seen[0].headers["Authorization"], "Bearer sk-test")

    def test_without_a_typed_key_the_key_in_force_is_sent(self) -> None:
        seen: list[httpx.Request] = []

        def handler(request: httpx.Request) -> httpx.Response:
            seen.append(request)
            return httpx.Response(200, json={"data": []})

        with serving(handler), patch.dict("os.environ", {"OPENAI_API_KEY": "sk-env"}):
            probe_service(
                ServiceProbeRequest(service="vision", base_url="http://127.0.0.1:8888/v1")
            )

        self.assertEqual(seen[0].headers["Authorization"], "Bearer sk-env")

    def test_saved_key_is_not_sent_to_a_different_origin(self) -> None:
        seen: list[httpx.Request] = []

        def handler(request: httpx.Request) -> httpx.Response:
            seen.append(request)
            return httpx.Response(200, json={"data": []})

        with serving(handler), patch.dict("os.environ", {"OPENAI_API_KEY": "sk-secret"}):
            probe_service(
                ServiceProbeRequest(service="vision", base_url="https://other.example.com/v1")
            )
            probe_service(
                ServiceProbeRequest(service="vision", base_url="http://127.0.0.1:9999/v1")
            )

        for request in seen:
            self.assertNotIn("Authorization", request.headers)

    def test_a_refused_key_says_so_without_repeating_it(self) -> None:
        with serving(lambda _request: httpx.Response(401)):
            result = probe_service(
                ServiceProbeRequest(
                    service="vision", base_url="http://127.0.0.1:8888/v1", api_key="sk-wrong"
                )
            )

        self.assertFalse(result.reachable)
        self.assertEqual(result.detail, "HTTP 401: check the API key")
        self.assertNotIn("sk-wrong", result.model_dump_json())

    def test_an_unreachable_service_reads_as_refused(self) -> None:
        def handler(request: httpx.Request) -> httpx.Response:
            raise httpx.ConnectError("refused", request=request)

        with serving(handler):
            result = probe_service(
                ServiceProbeRequest(service="comfy", base_url="http://127.0.0.1:9000")
            )

        self.assertFalse(result.reachable)
        self.assertEqual(result.detail, "Connection refused")

    def test_each_integration_is_asked_its_health_path(self) -> None:
        paths: list[str] = []

        def handler(request: httpx.Request) -> httpx.Response:
            paths.append(request.url.path)
            return httpx.Response(200, json={})

        with serving(handler):
            for service in ("comfy", "ai_toolkit"):
                result = probe_service(
                    ServiceProbeRequest(service=service, base_url="http://127.0.0.1:9000")
                )
                self.assertTrue(result.reachable)
                self.assertEqual(result.models, [])

        self.assertEqual(paths, ["/system_stats", "/api/gpu"])

    def test_fizgig_is_reachable_only_when_its_page_carries_the_token(self) -> None:
        def fizgig(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/":
                return httpx.Response(200, text='<meta name="fizgig-token" content="abc123">')
            if request.headers.get("X-Fizgig-Token") != "abc123":
                return httpx.Response(403, json={"error": "Reload the page."})
            return httpx.Response(200, json={"state": "idle"})

        def another_app(_request: httpx.Request) -> httpx.Response:
            return httpx.Response(200, text="<html>Some other app</html>")

        request = ServiceProbeRequest(service="fizgig", base_url="http://127.0.0.1:8081")
        with serving_fizgig(fizgig):
            self.assertTrue(probe_service(request, fizgig_tokens=self.fizgig_tokens).reachable)
        self.fizgig_tokens.clear()
        with serving_fizgig(another_app):
            result = probe_service(request, fizgig_tokens=self.fizgig_tokens)

        self.assertFalse(result.reachable)
        self.assertEqual(result.detail, "Not a Fizgig server")

    def test_fizgig_reports_http_status_when_token_page_fails(self) -> None:
        request = ServiceProbeRequest(service="fizgig", base_url="http://127.0.0.1:8081")
        with serving_fizgig(lambda _request: httpx.Response(503)):
            result = probe_service(request, fizgig_tokens=self.fizgig_tokens)

        self.assertFalse(result.reachable)
        self.assertEqual(result.detail, "HTTP 503")

    def test_fizgig_on_another_computer_is_refused_before_any_request(self) -> None:
        def handler(request: httpx.Request) -> httpx.Response:
            raise AssertionError(f"unexpected request to {request.url}")

        with serving_fizgig(handler):
            result = probe_service(
                ServiceProbeRequest(service="fizgig", base_url="http://192.0.2.10:8081")
            )

        self.assertFalse(result.reachable)
        self.assertEqual(result.detail, "Fizgig only answers addresses on this computer")

    def test_an_unusable_url_is_refused_before_any_request(self) -> None:
        with self.assertRaises(ValueError):
            probe_service(ServiceProbeRequest(service="comfy", base_url="localhost:9000"))

    def test_saved_key_requires_matching_origin_and_base_path(self) -> None:
        seen_auth: list[str | None] = []

        def handler(request: httpx.Request) -> httpx.Response:
            seen_auth.append(request.headers.get("Authorization"))
            return httpx.Response(200, json={"data": [{"id": "demo-model"}]})

        update_app_settings(
            AppSettingsUpdate(
                vision_base_url="http://127.0.0.1:8080/v1",
                vision_api_key="top-secret",
            )
        )
        with patch(
            "dataforge.app.service_probe.httpx.Client",
            lambda **kwargs: _real_client(**kwargs, transport=httpx.MockTransport(handler)),
        ):
            probe_service(
                ServiceProbeRequest(service="vision", base_url="http://127.0.0.1:8080/other")
            )
            probe_service(
                ServiceProbeRequest(service="vision", base_url="http://127.0.0.1:8080/v1")
            )

        self.assertEqual(seen_auth, [None, "Bearer top-secret"])

    def test_probe_does_not_follow_redirects(self) -> None:
        def handler(_request: httpx.Request) -> httpx.Response:
            return httpx.Response(302, headers={"Location": "http://127.0.0.1:9999/steal"})

        with patch(
            "dataforge.app.service_probe.httpx.Client",
            lambda **kwargs: _real_client(**kwargs, transport=httpx.MockTransport(handler)),
        ):
            result = probe_service(
                ServiceProbeRequest(service="vision", base_url="http://127.0.0.1:8080/v1")
            )

        self.assertFalse(result.reachable)

    def test_probe_rejects_userinfo_query_and_fragment_urls(self) -> None:
        for service, url in (
            ("vision", "http://user:pass@127.0.0.1:8080/v1"),
            ("vision", "http://127.0.0.1:8080/v1?x=1"),
            ("comfy", "http://127.0.0.1:9000#frag"),
        ):
            with self.subTest(service=service, url=url), self.assertRaises(ValueError):
                probe_service(ServiceProbeRequest(service=service, base_url=url))  # type: ignore[arg-type]


if __name__ == "__main__":
    unittest.main()
