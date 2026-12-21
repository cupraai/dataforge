"""Whether a service answers at an address, before the user saves it."""

from __future__ import annotations

from urllib.parse import urlsplit

import httpx

from app_settings import effective_settings, validate_url
from external.fizgig_client import FizgigUnavailable, probe_fizgig
from schemas import ServiceProbeRequest, ServiceProbeResponse

PROBE_TIMEOUT_SECONDS = 5.0

_HEALTH_PATHS = {"comfy": "/system_stats", "ai_toolkit": "/api/gpu"}


def _url_origin(url: str) -> tuple[str, str, int] | None:
    parts = urlsplit(url.strip())
    if parts.scheme not in {"http", "https"} or not parts.hostname:
        return None
    try:
        port = parts.port
    except ValueError:
        return None
    default_port = 443 if parts.scheme == "https" else 80
    return (parts.scheme.lower(), parts.hostname.lower(), port or default_port)


def _unreachable(detail: str) -> ServiceProbeResponse:
    return ServiceProbeResponse(reachable=False, detail=detail)


def _model_ids(response: httpx.Response) -> list[str]:
    try:
        entries = response.json().get("data", [])
    except ValueError, AttributeError:
        return []
    ids = {entry.get("id") for entry in entries if isinstance(entry, dict)}
    return sorted(model for model in ids if isinstance(model, str) and model)


def probe_service(request: ServiceProbeRequest) -> ServiceProbeResponse:
    """Raises ``ValueError`` for an unusable URL. Details never repeat the key."""
    base_url = validate_url(request.base_url)
    if request.service == "fizgig":
        # Fizgig's API wants the token its page carries, so it has its own client.
        try:
            probe_fizgig(base_url)
        except FizgigUnavailable as error:
            return _unreachable(str(error))
        return ServiceProbeResponse(reachable=True)

    headers: dict[str, str] = {}
    if request.service == "vision":
        typed_key = (request.api_key or "").strip()
        if typed_key:
            headers["Authorization"] = f"Bearer {typed_key}"
        else:
            settings = effective_settings()
            if _url_origin(base_url) == _url_origin(settings.vision_base_url):
                headers["Authorization"] = f"Bearer {settings.vision_api_key}"
        path = "/models"
    else:
        path = _HEALTH_PATHS[request.service]

    try:
        with httpx.Client(
            base_url=base_url, headers=headers, timeout=PROBE_TIMEOUT_SECONDS
        ) as client:
            response = client.get(path)
    except httpx.TimeoutException:
        return _unreachable(f"No answer within {PROBE_TIMEOUT_SECONDS:g} seconds")
    except httpx.ConnectError:
        return _unreachable("Connection refused")
    except httpx.HTTPError:
        return _unreachable("Could not connect")

    if response.status_code in {401, 403}:
        return _unreachable(f"HTTP {response.status_code}: check the API key")
    if not response.is_success:
        return _unreachable(f"HTTP {response.status_code}")

    models = _model_ids(response) if request.service == "vision" else []
    return ServiceProbeResponse(reachable=True, models=models)
