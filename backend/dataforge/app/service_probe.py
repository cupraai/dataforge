"""Whether a service answers at an address, before the user saves it."""

from __future__ import annotations

import json
from collections.abc import Callable
from urllib.parse import urlsplit

import httpx

from dataforge.app.wire import ServiceProbeRequest, ServiceProbeResponse
from dataforge.modules.training.fizgig_client import (
    FizgigTokenStore,
    FizgigUnavailable,
    probe_fizgig,
)
from dataforge.platform.settings import EffectiveSettings, url_origin, validate_url

PROBE_TIMEOUT_SECONDS = 10.0
PROBE_CONNECT_TIMEOUT_SECONDS = 4.0
MAX_PROBE_RESPONSE_BYTES = 2 * 1024 * 1024

_HEALTH_PATHS = {"comfy": "/system_stats", "ai_toolkit": "/api/gpu"}


def _same_vision_endpoint(candidate: str, configured: str) -> bool:
    """Match both origin and base path so multi-tenant hosts cannot receive another path's key."""
    if url_origin(candidate) != url_origin(configured):
        return False
    return urlsplit(candidate).path.rstrip("/") == urlsplit(configured).path.rstrip("/")


def _unreachable(detail: str) -> ServiceProbeResponse:
    return ServiceProbeResponse(reachable=False, detail=detail)


def _model_ids(raw: bytes) -> list[str]:
    try:
        parsed = json.loads(raw)
        entries = parsed.get("data", [])
    except ValueError, AttributeError:
        return []
    ids = {entry.get("id") for entry in entries if isinstance(entry, dict)}
    return sorted(model for model in ids if isinstance(model, str) and model)


def _read_bounded(response: httpx.Response, limit: int) -> bytes:
    chunks: list[bytes] = []
    total = 0
    for chunk in response.iter_bytes():
        total += len(chunk)
        if total > limit:
            return b""
        chunks.append(chunk)
    return b"".join(chunks)


def probe_service(
    request: ServiceProbeRequest,
    *,
    settings: EffectiveSettings,
    fizgig_tokens: FizgigTokenStore | None = None,
    probe_fizgig_fn: Callable[[str], None] | None = None,
) -> ServiceProbeResponse:
    """Raises ``ValueError`` for an unusable URL. Details never repeat the key."""
    base_url = validate_url(request.base_url)
    if request.service == "fizgig":
        # Fizgig's API wants the token its page carries, so it has its own client.
        try:
            if probe_fizgig_fn is not None:
                probe_fizgig_fn(base_url)
            else:
                probe_fizgig(base_url, tokens=fizgig_tokens)
        except FizgigUnavailable as error:
            return _unreachable(str(error))
        return ServiceProbeResponse(reachable=True)

    headers: dict[str, str] = {}
    if request.service == "vision":
        typed_key = (request.api_key or "").strip()
        if typed_key:
            headers["Authorization"] = f"Bearer {typed_key}"
        else:
            if _same_vision_endpoint(base_url, settings.vision_base_url):
                headers["Authorization"] = f"Bearer {settings.vision_api_key}"
        path = "/models"
    else:
        path = _HEALTH_PATHS[request.service]

    try:
        with (
            httpx.Client(
                base_url=base_url,
                headers=headers,
                timeout=httpx.Timeout(PROBE_TIMEOUT_SECONDS, connect=PROBE_CONNECT_TIMEOUT_SECONDS),
                follow_redirects=False,
            ) as client,
            client.stream("GET", path) as response,
        ):
            status = response.status_code
            is_success = response.is_success
            raw = (
                _read_bounded(response, MAX_PROBE_RESPONSE_BYTES)
                if is_success and request.service == "vision"
                else b""
            )
    except httpx.TimeoutException:
        return _unreachable(f"No answer within {PROBE_TIMEOUT_SECONDS:g} seconds")
    except httpx.ConnectError:
        return _unreachable("Connection refused")
    except httpx.HTTPError:
        return _unreachable("Could not connect")

    if status in {401, 403}:
        return _unreachable(f"HTTP {status}: check the API key")
    if not is_success:
        return _unreachable(f"HTTP {status}")

    models = _model_ids(raw) if request.service == "vision" else []
    return ServiceProbeResponse(reachable=True, models=models)
