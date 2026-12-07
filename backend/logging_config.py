from __future__ import annotations

import logging
import os
import sys

DEFAULT_LOG_LEVEL = "WARNING"
LOG_FORMAT = "%(asctime)s %(levelname)s [%(name)s] %(message)s"
DATE_FORMAT = "%H:%M:%S"

_CONFIGURED = False


def resolve_log_level(level: str | int | None = None) -> int:
    """A level name or number; ``DATAFORGE_LOG_LEVEL`` when omitted, the default when unknown."""
    if level is None:
        level = os.environ.get("DATAFORGE_LOG_LEVEL", DEFAULT_LOG_LEVEL)
    if isinstance(level, int):
        return level
    levels = logging.getLevelNamesMapping()
    return levels.get(str(level).strip().upper(), levels[DEFAULT_LOG_LEVEL])


def configure_logging(*, level: str | int | None = None) -> None:
    """Root handler and level. uvicorn's loggers take their level from the server scripts."""
    global _CONFIGURED

    resolved_level = resolve_log_level(level)
    root = logging.getLogger()

    if _CONFIGURED:
        root.setLevel(resolved_level)
        return

    handler = logging.StreamHandler(sys.stderr)
    handler.setFormatter(logging.Formatter(LOG_FORMAT, datefmt=DATE_FORMAT))

    root.setLevel(resolved_level)
    root.addHandler(handler)

    logging.getLogger("watchfiles").setLevel(logging.WARNING)

    _CONFIGURED = True
