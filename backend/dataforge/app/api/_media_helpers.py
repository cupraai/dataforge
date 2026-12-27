from collections.abc import Callable, Mapping
from pathlib import Path
from time import monotonic

from fastapi import HTTPException, Response

from dataforge.platform import events

_ORIGINAL_DESCRIPTION = (
    "Serve the untouched original kept beside an edited file, so the editor can work "
    "against the source its spec is expressed in rather than the last render"
)

_OPTIONAL_DESCRIPTION = (
    "Treat a file that is gone as normal: answer 204 rather than 404, "
    "so the browser does not log the failed load"
)

EDIT_EVENT_MIN_INTERVAL_SECONDS = 0.25

ErrorStatus = int | tuple[int, str]


def _gone() -> Response:
    """A 404 on `<img>` cannot be silenced, so this is a 204."""
    return Response(status_code=204, headers={"Cache-Control": "no-store"})


def _served_file(
    path: str,
    optional: bool,
    required: Callable[[str], Path],
    when_present: Callable[[str], Path | None],
) -> Path | None:
    """``None`` when an ``optional`` request finds it gone."""
    return when_present(path) if optional else required(path)


def _cache_control(version: str | None) -> str:
    """Unversioned URLs revalidate, or browsers keep old bytes."""
    return "public, max-age=31536000, immutable" if version else "no-cache, must-revalidate"


def _http_error(
    exc: Exception,
    statuses: Mapping[type[Exception], ErrorStatus],
    *,
    missing_tool: str | None = None,
) -> HTTPException:
    """``missing_tool`` is the RuntimeError text that means 503."""
    if missing_tool is not None and isinstance(exc, RuntimeError) and str(exc) == missing_tool:
        return HTTPException(status_code=503, detail=str(exc))
    for kind, status in statuses.items():
        if isinstance(exc, kind):
            code, detail = status if isinstance(status, tuple) else (status, str(exc))
            return HTTPException(status_code=code, detail=detail)
    return HTTPException(status_code=500, detail=str(exc))


def _edit_progress(tab: str, event: Callable[[float], dict[str, object]]):
    """Throttled, addressed to the asking tab."""
    if not tab:
        return None

    last_published = 0.0

    def publish(seconds: float) -> None:
        nonlocal last_published
        now = monotonic()
        if now - last_published < EDIT_EVENT_MIN_INTERVAL_SECONDS:
            return

        last_published = now
        events.publish_to_tabs([tab], event(seconds))

    return publish
