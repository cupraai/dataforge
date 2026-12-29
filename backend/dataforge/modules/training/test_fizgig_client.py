from __future__ import annotations

import unittest

import httpx

from dataforge.modules.training._test_fizgig import BASE_URL, FakeFizgig, page
from dataforge.modules.training.fizgig_client import (
    LOCAL_ONLY_MESSAGE,
    NOT_FIZGIG_MESSAGE,
    PASSWORD_PROTECTED_MESSAGE,
    FizgigRefused,
    FizgigSession,
    FizgigTokenStore,
    FizgigUnavailable,
)


def _session(handler, tokens: FizgigTokenStore | None = None) -> FizgigSession:
    return FizgigSession(base_url=BASE_URL, tokens=tokens, transport=httpx.MockTransport(handler))


class FizgigSessionTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tokens = FizgigTokenStore()

    def tearDown(self) -> None:
        self.tokens.clear()

    def test_reads_the_token_from_the_page_once(self) -> None:
        fake = FakeFizgig()

        with _session(fake.handler, self.tokens) as session:
            session.get_json("/api/run")
        with _session(fake.handler, self.tokens) as session:
            session.get_json("/api/run")

        self.assertEqual(fake.page_reads, 1)

    def test_a_restarted_fizgig_is_asked_for_its_new_token_once(self) -> None:
        fake = FakeFizgig()
        with _session(fake.handler, self.tokens) as session:
            session.get_json("/api/run")

        fake.token = "token-2"
        with _session(fake.handler, self.tokens) as session:
            self.assertEqual(session.get_json("/api/run")["state"], "idle")

        self.assertEqual(fake.page_reads, 2)

    def test_gives_up_when_a_new_token_is_refused_too(self) -> None:
        def handler(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/":
                return httpx.Response(200, text=page("never-accepted"))
            return httpx.Response(403, json={"error": "Reload the page."})

        api_calls = 0

        def counting(request: httpx.Request) -> httpx.Response:
            nonlocal api_calls
            api_calls += request.url.path != "/"
            return handler(request)

        with _session(counting) as session, self.assertRaises(FizgigUnavailable):
            session.get_json("/api/run")

        self.assertEqual(api_calls, 2)

    def test_a_host_fizgig_refuses_is_not_retried_with_a_new_token(self) -> None:
        reads = 0

        def handler(request: httpx.Request) -> httpx.Response:
            nonlocal reads
            if request.url.path == "/":
                reads += 1
                return httpx.Response(200, text=page("token-1"))
            return httpx.Response(403, json={"error": "bad host"})

        with _session(handler) as session, self.assertRaises(FizgigUnavailable) as raised:
            session.get_json("/api/run")

        self.assertEqual(str(raised.exception), LOCAL_ONLY_MESSAGE)
        self.assertEqual(reads, 1)

    def test_names_the_password_when_fizgig_asks_for_a_login(self) -> None:
        def handler(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/":
                return httpx.Response(200, text=page("token-1"))
            return httpx.Response(401, json={"error": "Log in first.", "login": True})

        with _session(handler) as session, self.assertRaises(FizgigUnavailable) as raised:
            session.get_json("/api/run")

        self.assertEqual(str(raised.exception), PASSWORD_PROTECTED_MESSAGE)

    def test_another_app_on_the_port_is_not_fizgig(self) -> None:
        for response in (
            httpx.Response(200, text="<html>Some other app</html>"),
            httpx.Response(200, json={"ok": True}),
        ):
            with self.subTest(body=response.text):
                with (
                    _session(lambda _request, resp=response: resp) as session,
                    self.assertRaises(FizgigUnavailable) as raised,
                ):
                    session.get_json("/api/run")

                self.assertEqual(str(raised.exception), NOT_FIZGIG_MESSAGE)

    def test_reports_http_errors_from_the_token_page(self) -> None:
        for status in (503, 500, 404):
            with self.subTest(status=status):
                with (
                    _session(lambda _request, code=status: httpx.Response(code)) as session,
                    self.assertRaises(FizgigUnavailable) as raised,
                ):
                    session.get_json("/api/run")

                self.assertEqual(str(raised.exception), f"HTTP {status}")

    def test_forbidden_token_page_reports_local_only(self) -> None:
        with (
            _session(lambda _request: httpx.Response(403)) as session,
            self.assertRaises(FizgigUnavailable) as raised,
        ):
            session.get_json("/api/run")

        self.assertEqual(str(raised.exception), LOCAL_ONLY_MESSAGE)

    def test_passes_on_fizgigs_own_refusal(self) -> None:
        fake = FakeFizgig()
        fake.save_refusal = "Nothing is training right now."

        with _session(fake.handler) as session, self.assertRaises(FizgigRefused) as raised:
            session.post_json("/api/run/now", {"what": "save"})

        self.assertEqual(str(raised.exception), "Nothing is training right now.")

    def test_a_stopped_fizgig_is_unavailable(self) -> None:
        def handler(request: httpx.Request) -> httpx.Response:
            raise httpx.ConnectError("refused", request=request)

        with _session(handler) as session, self.assertRaises(FizgigUnavailable):
            session.get_json("/api/run")

    def test_session_refuses_remote_host(self) -> None:
        with self.assertRaises(FizgigUnavailable):
            FizgigSession(base_url="http://192.168.1.50:8000")


if __name__ == "__main__":
    unittest.main()
