"""Refuse requests a web page could forge against the local API (simple requests, DNS rebinding)."""

from __future__ import annotations

import os
from urllib.parse import urlsplit

from starlette.datastructures import Headers, MutableHeaders
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

API_HOST_ENV = "DATAFORGE_API_HOST"
DEFAULT_API_HOST = "127.0.0.1"

LOOPBACK_HOST_NAMES = frozenset({"localhost", "127.0.0.1", "[::1]"})
# Bound to every interface: other machines' names are unknown.
_WILDCARD_BINDS = frozenset({"0.0.0.0", "::", "[::]"})
_SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})
_CORP_HEADER = "cross-origin-resource-policy"
_CORP_VALUE = "same-site"


def allowed_host_names() -> frozenset[str] | None:
    """``None`` to accept any."""
    bind = os.environ.get(API_HOST_ENV, "").strip().lower() or DEFAULT_API_HOST
    if bind in _WILDCARD_BINDS:
        return None
    # An IPv6 literal is bracketed.
    named = f"[{bind}]" if ":" in bind and not bind.startswith("[") else bind
    return LOOPBACK_HOST_NAMES | {named}


def _host_name(host: str) -> str:
    """``host`` without its port: ``[::1]:8000`` is ``[::1]``."""
    host = host.strip().lower()
    if host.startswith("["):
        return host[: host.find("]") + 1] if "]" in host else host
    return host.rsplit(":", 1)[0] if host.count(":") == 1 else host


def _origin_of(url: str) -> str | None:
    parts = urlsplit(url.strip())
    if parts.scheme not in {"http", "https"} or not parts.netloc:
        return None
    return f"{parts.scheme.lower()}://{parts.netloc.lower()}"


class LocalRequestGuard:
    """Refuse an unknown Host, and cross-site requests to the local API."""

    def __init__(
        self,
        app: ASGIApp,
        *,
        allowed_origins: tuple[str, ...],
        allowed_hosts: frozenset[str] | None,
    ) -> None:
        self.app = app
        self.allowed_origins = frozenset(origin.lower() for origin in allowed_origins)
        self.allowed_hosts = allowed_hosts

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        headers = Headers(scope=scope)
        host = headers.get("host", "")
        if self.allowed_hosts is not None and _host_name(host) not in self.allowed_hosts:
            await self._refuse(scope, receive, send, "This server only answers to its own address")
            return

        method = scope["method"]
        origin = headers.get("origin")
        normalized_origin = origin.strip().lower() if origin is not None else None
        same_origin = (
            normalized_origin == f"{scope.get('scheme', 'http').lower()}://{host.strip().lower()}"
            if normalized_origin is not None
            else False
        )
        origin_allowed = (
            normalized_origin is None or same_origin or normalized_origin in self.allowed_origins
        )

        if method not in _SAFE_METHODS and not origin_allowed:
            await self._refuse(scope, receive, send, "Cross-site requests are not accepted")
            return

        is_api = scope.get("path", "").startswith("/api")
        if method in {"GET", "HEAD"}:
            if not origin_allowed:
                await self._refuse(scope, receive, send, "Cross-site requests are not accepted")
                return
            sec_fetch_site = headers.get("sec-fetch-site", "").strip().lower()
            sec_fetch_mode = headers.get("sec-fetch-mode", "").strip().lower()
            if sec_fetch_site == "cross-site" and (is_api or sec_fetch_mode != "navigate"):
                referer_origin = _origin_of(headers.get("referer", ""))
                if (
                    normalized_origin not in self.allowed_origins
                    and referer_origin not in self.allowed_origins
                ):
                    await self._refuse(scope, receive, send, "Cross-site requests are not accepted")
                    return

        if not is_api:
            await self.app(scope, receive, send)
            return

        async def send_with_corp(message: Message) -> None:
            if message["type"] == "http.response.start":
                response_headers = MutableHeaders(scope=message)
                if _CORP_HEADER not in response_headers:
                    response_headers[_CORP_HEADER] = _CORP_VALUE
            await send(message)

        await self.app(scope, receive, send_with_corp)

    @staticmethod
    async def _refuse(scope: Scope, receive: Receive, send: Send, detail: str) -> None:
        await JSONResponse({"detail": detail}, status_code=403)(scope, receive, send)
