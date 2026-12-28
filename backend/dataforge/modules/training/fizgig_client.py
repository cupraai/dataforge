"""Requests to a Fizgig server.

Fizgig's API is its own page's: unversioned, and guarded by a token the server makes at every start
and writes only into the page it serves.
"""

from __future__ import annotations

import re
import threading
from types import TracebackType
from typing import Any
from urllib.parse import urlsplit

import httpx

from dataforge.platform.settings import resolve_env_settings

FIZGIG_READ_TIMEOUT_SECONDS = 3.0
FIZGIG_CONTROL_TIMEOUT_SECONDS = 10.0
# Fizgig rebuilds the loss graph from the whole step log on every read: seconds for a long run.
FIZGIG_LOSS_TIMEOUT_SECONDS = 10.0
MAX_FIZGIG_RESPONSE_BYTES = 8 * 1024 * 1024

# Fizgig without a password answers only requests addressed to these (its LOCAL_HOSTS).
FIZGIG_LOCAL_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})

_TOKEN_HEADER = "X-Fizgig-Token"
_TOKEN_META = re.compile(r'<meta\s+name="fizgig-token"\s+content="([A-Za-z0-9_-]+)"')
# The 403 for an old token; its other 403 ("bad host") would fail again with a new one.
_STALE_TOKEN_ERROR = "Reload the page."
_BAD_HOST_ERROR = "bad host"

PASSWORD_PROTECTED_MESSAGE = "Fizgig asks for a password; DataForge works with it without one"
LOCAL_ONLY_MESSAGE = "Fizgig only answers addresses on this computer"
NOT_FIZGIG_MESSAGE = "Not a Fizgig server"


class FizgigTokenStore:
    """Thread-safe cache mapping Fizgig base URLs to their current session token."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._tokens: dict[str, str] = {}

    def get(self, base_url: str) -> str | None:
        with self._lock:
            return self._tokens.get(base_url)

    def set(self, base_url: str, token: str) -> None:
        with self._lock:
            self._tokens[base_url] = token

    def clear(self) -> None:
        with self._lock:
            self._tokens.clear()


class FizgigUnavailable(Exception):
    """Fizgig is not there, or not reachable the way DataForge talks to it."""


class FizgigRefused(Exception):
    """Fizgig understood the request and said no; the message is its own."""


def is_local_url(base_url: str) -> bool:
    return (urlsplit(base_url).hostname or "").lower() in FIZGIG_LOCAL_HOSTS


def _error_text(response: httpx.Response) -> str:
    try:
        payload = response.json()
    except ValueError:
        return ""
    error = payload.get("error") if isinstance(payload, dict) else None
    return error if isinstance(error, str) else ""


def _payload(response: httpx.Response) -> dict[str, Any]:
    if response.status_code == 400:
        raise FizgigRefused(_error_text(response) or "Fizgig refused the request")
    if response.status_code == 401:
        raise FizgigUnavailable(PASSWORD_PROTECTED_MESSAGE)
    if response.status_code == 403 and _error_text(response) == _BAD_HOST_ERROR:
        raise FizgigUnavailable(LOCAL_ONLY_MESSAGE)
    if not response.is_success:
        raise FizgigUnavailable(f"HTTP {response.status_code}")
    content = getattr(response, "content", None)
    if isinstance(content, (bytes, bytearray)) and len(content) > MAX_FIZGIG_RESPONSE_BYTES:
        raise FizgigUnavailable(NOT_FIZGIG_MESSAGE)
    try:
        payload = response.json()
    except (ValueError, RecursionError) as error:
        raise FizgigUnavailable(NOT_FIZGIG_MESSAGE) from error
    if not isinstance(payload, dict):
        raise FizgigUnavailable(NOT_FIZGIG_MESSAGE)
    return payload


class FizgigSession:
    """One conversation with Fizgig. Every failure is ``FizgigUnavailable`` or ``FizgigRefused``."""

    def __init__(
        self,
        timeout: float = FIZGIG_READ_TIMEOUT_SECONDS,
        *,
        base_url: str | None = None,
        transport: httpx.BaseTransport | None = None,
        tokens: FizgigTokenStore | None = None,
    ) -> None:
        self.base_url = base_url or resolve_env_settings().fizgig_base_url
        if not is_local_url(self.base_url):
            raise FizgigUnavailable(LOCAL_ONLY_MESSAGE)
        self._tokens = tokens if tokens is not None else FizgigTokenStore()
        self._client = httpx.Client(base_url=self.base_url, timeout=timeout, transport=transport)

    def __enter__(self) -> FizgigSession:
        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        traceback: TracebackType | None,
    ) -> None:
        self._client.close()

    @property
    def server_token(self) -> str:
        """Names the running server: it changes when Fizgig restarts."""
        return self._token(refresh=False)

    def get_json(self, path: str, **params: str) -> dict[str, Any]:
        return self._request("GET", path, params=params or None)

    def post_json(self, path: str, body: dict[str, Any]) -> dict[str, Any]:
        return self._request("POST", path, json=body)

    def _request(self, method: str, path: str, **kwargs: Any) -> dict[str, Any]:
        response = self._send(method, path, self._token(refresh=False), **kwargs)
        if response.status_code == 403 and _error_text(response) == _STALE_TOKEN_ERROR:
            # Fizgig restarted since the token was read.
            response = self._send(method, path, self._token(refresh=True), **kwargs)
        return _payload(response)

    def _send(self, method: str, path: str, token: str, **kwargs: Any) -> httpx.Response:
        try:
            return self._client.request(method, path, headers={_TOKEN_HEADER: token}, **kwargs)
        except httpx.HTTPError as error:
            raise FizgigUnavailable("Fizgig is not running") from error

    def _token(self, *, refresh: bool) -> str:
        if not refresh:
            cached = self._tokens.get(self.base_url)
            if cached is not None:
                return cached

        token = self._read_token()
        self._tokens.set(self.base_url, token)
        return token

    def _read_token(self) -> str:
        try:
            response = self._client.get("/")
        except httpx.HTTPError as error:
            raise FizgigUnavailable("Fizgig is not running") from error
        if response.status_code == 403:
            raise FizgigUnavailable(LOCAL_ONLY_MESSAGE)
        if len(response.content) > MAX_FIZGIG_RESPONSE_BYTES:
            raise FizgigUnavailable(NOT_FIZGIG_MESSAGE)
        match = _TOKEN_META.search(response.text) if response.is_success else None
        if match is None:
            raise FizgigUnavailable(NOT_FIZGIG_MESSAGE)
        return match.group(1)


def probe_fizgig(
    base_url: str,
    *,
    tokens: FizgigTokenStore | None = None,
    transport: httpx.BaseTransport | None = None,
) -> None:
    """Raises ``FizgigUnavailable`` with what is wrong, before the address is saved."""
    if not is_local_url(base_url):
        raise FizgigUnavailable(LOCAL_ONLY_MESSAGE)
    with FizgigSession(base_url=base_url, tokens=tokens, transport=transport) as session:
        session.get_json("/api/run")
