from __future__ import annotations

import faulthandler
import logging
import os
import sys
import threading
from datetime import UTC, datetime
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import TextIO

DEFAULT_LOG_LEVEL = "WARNING"
LOG_FORMAT = "%(asctime)s %(levelname)s [%(name)s] %(message)s"
DATE_FORMAT = "%H:%M:%S"

#: Logs kept on disk, in the data folder: the console's output, and native crash dumps.
LOG_DIR_NAME = "logs"
LOG_FILE_NAME = "backend.log"
CRASH_FILE_NAME = "crash.log"
FILE_LOG_FORMAT = "%(asctime)s %(levelname)s [%(name)s] (%(threadName)s) %(message)s"
LOG_FILE_MAX_BYTES = 5 * 1024 * 1024
LOG_FILE_BACKUPS = 2

_CONFIGURED = False
_crash_file: TextIO | None = None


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


def write_logs_to(folder: Path) -> None:
    """Also log to files in ``folder``, which outlive the console window; once per process.

    ``backend.log`` takes what the console shows, server errors included. ``crash.log`` takes
    faulthandler's dump of every thread when the process dies in native code, which no logger
    sees, under a line naming the process so a dump can be dated.
    """
    global _crash_file

    if _crash_file is not None:
        return
    folder.mkdir(parents=True, exist_ok=True)

    handler = RotatingFileHandler(
        folder / LOG_FILE_NAME,
        maxBytes=LOG_FILE_MAX_BYTES,
        backupCount=LOG_FILE_BACKUPS,
        encoding="utf-8",
        delay=True,
    )
    handler.setFormatter(logging.Formatter(FILE_LOG_FORMAT))
    logging.getLogger().addHandler(handler)
    # uvicorn's own loggers stop short of the root logger.
    logging.getLogger("uvicorn").addHandler(handler)

    crash_file = (folder / CRASH_FILE_NAME).open("a", encoding="utf-8")
    started = datetime.now(UTC).astimezone().isoformat(timespec="seconds")
    crash_file.write(f"{started} backend started, process {os.getpid()}\n")
    crash_file.flush()
    faulthandler.enable(crash_file, all_threads=True)
    _crash_file = crash_file

    threading.excepthook = _log_thread_exception


def _log_thread_exception(args: threading.ExceptHookArgs) -> None:
    """A thread's uncaught exception goes to the log files, not only to the console."""
    if args.exc_type is SystemExit or args.exc_value is None:
        return
    name = args.thread.name if args.thread is not None else "unknown"
    logging.getLogger(__name__).critical(
        "Uncaught exception in thread %s",
        name,
        exc_info=args.exc_value,
    )
