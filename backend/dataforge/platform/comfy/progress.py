"""ComfyUI's step counts while it runs a prompt."""

from __future__ import annotations

import json
import logging
import threading
from collections.abc import Callable, Generator
from contextlib import contextmanager
from urllib.parse import quote

from websockets.exceptions import WebSocketException
from websockets.sync.client import connect

from dataforge.platform.comfy.settings import get_comfy_base_url
from dataforge.platform.settings import EffectiveSettings

logger = logging.getLogger(__name__)

_OPEN_TIMEOUT_SECONDS = 5.0
#: How long a silent connection takes to notice that the prompt is done.
_POLL_SECONDS = 0.5
#: ComfyUI sends its preview images over the same connection.
_MAX_MESSAGE_BYTES = 32 * 1024 * 1024


def _step_of(message: str | bytes) -> tuple[int, int] | None:
    if isinstance(message, bytes):
        return None
    try:
        payload = json.loads(message)
    except ValueError, RecursionError:
        return None
    if not isinstance(payload, dict) or payload.get("type") != "progress":
        return None
    data = payload.get("data")
    step, steps = (data.get("value"), data.get("max")) if isinstance(data, dict) else (None, None)
    if isinstance(step, int | float) and isinstance(steps, int | float) and steps > 0:
        return int(step), int(steps)
    return None


@contextmanager
def step_progress(
    client_id: str, on_step: Callable[[int, int], None], *, settings: EffectiveSettings
) -> Generator[None]:
    """Reports each step of the prompts ``client_id`` submits while the block runs, from a thread.

    Only ComfyUI's WebSocket has them. Without a connection the block runs all the same.
    """
    base_url = get_comfy_base_url(settings).rstrip("/")
    url = f"ws{base_url.removeprefix('http')}/ws?clientId={quote(client_id, safe='')}"
    ended = threading.Event()
    reporting = threading.Lock()

    def listen() -> None:
        try:
            with connect(
                url,
                open_timeout=_OPEN_TIMEOUT_SECONDS,
                close_timeout=1,
                max_size=_MAX_MESSAGE_BYTES,
                proxy=None,
            ) as socket:
                while not ended.is_set():
                    try:
                        step = _step_of(socket.recv(timeout=_POLL_SECONDS))
                    except TimeoutError:
                        continue
                    with reporting:
                        if step is not None and not ended.is_set():
                            on_step(*step)
        except OSError, WebSocketException:
            logger.debug("No step counts from ComfyUI", exc_info=True)

    threading.Thread(target=listen, name="comfy-progress", daemon=True).start()
    try:
        yield
    finally:
        # Under the lock, so no step is reported once the block has ended.
        with reporting:
            ended.set()
