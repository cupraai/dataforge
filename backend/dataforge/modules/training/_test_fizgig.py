"""An in-memory Fizgig that answers as its web API does (src/fizgig/web/server.py)."""

from __future__ import annotations

import json
import uuid
from collections.abc import Callable, Generator
from contextlib import contextmanager
from functools import partial
from typing import Any
from unittest.mock import patch

import httpx

from dataforge.modules.training.fizgig_client import FizgigSession, forget_fizgig_tokens_for_tests

BASE_URL = "http://127.0.0.1:8081"


def page(token: str) -> str:
    return f'<html><head><meta name="fizgig-token" content="{token}"></head></html>'


class FakeFizgig:
    def __init__(self, run: dict[str, Any] | None = None, *, token: str | None = None) -> None:
        # Fizgig makes a new token at every start.
        self.token = token or f"token-{uuid.uuid4().hex[:8]}"
        self.running = True
        self.run: dict[str, Any] = run or {"state": "idle", "lora": "", "web_queue": {"items": []}}
        self.families = [
            {"key": "krea2", "display_name": "Krea 2"},
            {"key": "minimax_refmod", "display_name": "RefMod", "no_pause": True},
        ]
        self.samples: dict[str, Any] = {"items": [], "epoch_prompts": {}}
        self.loss: dict[str, Any] = {"points": [], "epochs": [], "steps": 0}
        self.page_reads = 0
        self.api_requests: list[tuple[str, str]] = []
        self.posts: list[tuple[str, dict[str, Any]]] = []
        self.samples_params: dict[str, str] = {}
        #: Called on every read of /api/run, so a test can move the run along.
        self.on_run_read: Callable[[FakeFizgig], None] | None = None
        self.save_refusal: str | None = None
        self.save_requested = False

    def handler(self, request: httpx.Request) -> httpx.Response:
        if not self.running:
            raise httpx.ConnectError("connection refused", request=request)
        path = request.url.path
        if path == "/":
            self.page_reads += 1
            return httpx.Response(200, text=page(self.token))
        self.api_requests.append((request.method, path))
        if request.headers.get("X-Fizgig-Token") != self.token:
            return httpx.Response(403, json={"error": "Reload the page."})
        if request.method == "POST":
            return self._post(path, json.loads(request.content or b"{}"))
        if path == "/api/run":
            if self.on_run_read is not None:
                self.on_run_read(self)
            return httpx.Response(200, json=self.run)
        if path == "/api/schema":
            return httpx.Response(200, json={"families": self.families})
        if path == "/api/samples":
            self.samples_params = dict(request.url.params)
            return httpx.Response(200, json=self.samples)
        if path == "/api/runs/loss":
            return httpx.Response(200, json=self.loss)
        return httpx.Response(404, json={"error": "not found"})

    def _post(self, path: str, body: dict[str, Any]) -> httpx.Response:
        self.posts.append((path, body))
        if path == "/api/run/now":
            if self.save_refusal is not None:
                return httpx.Response(400, json={"error": self.save_refusal})
            self.save_requested = True
        elif path == "/api/stop":
            self.run["state"] = "stopped"
        elif path == "/api/queue/remove":
            items = self.run["web_queue"]["items"]
            self.run["web_queue"]["items"] = [item for item in items if item["id"] != body["id"]]
        return httpx.Response(200, json={"ok": True})

    @property
    def posted_paths(self) -> list[str]:
        return [path for path, _ in self.posts]


@contextmanager
def serving(
    fake: FakeFizgig, module: str = "dataforge.modules.training.fizgig"
) -> Generator[FakeFizgig]:
    """Points ``module``'s sessions at ``fake``, with a token cache of their own."""
    forget_fizgig_tokens_for_tests()
    session = partial(FizgigSession, base_url=BASE_URL, transport=httpx.MockTransport(fake.handler))
    try:
        with patch(f"{module}.FizgigSession", session):
            yield fake
    finally:
        forget_fizgig_tokens_for_tests()
