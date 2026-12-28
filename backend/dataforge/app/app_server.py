"""uvicorn's server, with the SSE streams ended as shutdown starts."""

from __future__ import annotations

import socket
import sys
from contextlib import suppress
from typing import Any

import uvicorn
from uvicorn.main import STARTUP_FAILURE


class AppServer(uvicorn.Server):
    """uvicorn tells the app it is stopping only after every response has ended, and an SSE
    stream never ends on its own: each reload or Ctrl+C sat out the graceful timeout, then
    logged the cancelled stream as an error.
    """

    async def shutdown(self, sockets: list[socket.socket] | None = None) -> None:
        loaded = getattr(self.config, "loaded_app", None) or getattr(self.config, "app", None)
        while loaded is not None:
            context = getattr(getattr(loaded, "state", None), "context", None)
            hub = getattr(context, "events", None)
            if hub is not None:
                hub.close_streams()
                break
            nxt = getattr(loaded, "app", None)
            loaded = nxt if nxt is not loaded else None
        await super().shutdown(sockets)


def run_app_server(kwargs: dict[str, Any]) -> None:
    """``uvicorn.run`` without a reloader, on ``AppServer``."""
    server = AppServer(uvicorn.Config(**kwargs))
    with suppress(KeyboardInterrupt):
        server.run()
    if not server.started:
        sys.exit(STARTUP_FAILURE)
