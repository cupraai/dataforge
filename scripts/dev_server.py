"""Development server with hot reload; test modules are excluded.
``--no-reload`` freezes it; ``AppServer`` ends SSE streams so a reload does not wait on them."""

from __future__ import annotations

import argparse
import logging
import os
import signal
import sys
from contextlib import suppress
from multiprocessing.context import SpawnProcess
from pathlib import Path
from typing import Any

import uvicorn
from uvicorn._subprocess import get_subprocess
from uvicorn.supervisors import ChangeReload

# Before any backend import: older interpreters die on PEP 695 with a bare SyntaxError.
from py_version import require_python

require_python()

BACKEND = Path(__file__).resolve().parent.parent / "backend"

DEFAULT_HOST = "127.0.0.1"

# Glob patterns for uvicorn's watchfiles filter (pathlib Path.match). Only *.py files reach it.
RELOAD_EXCLUDES = [
    "test_*.py",
    "_test_*.py",
    "testing_fixtures.py",
    # Excludes must be absolute: FileFilter compares them to the absolute paths watchfiles reports.
    str(BACKEND / ".venv"),
    str(BACKEND / "data"),
]

# watchfiles debounces ~1.6s; this widens it so a multi-file save lands as one restart.
RELOAD_DELAY = 1.0

# Cap how long a reload waits for responses still open; AppServer has already ended SSE streams.
GRACEFUL_SHUTDOWN_SECONDS = 2

# Past the graceful cap and the lifespan's own second, a worker still running is stuck exiting.
WORKER_EXIT_SECONDS = GRACEFUL_SHUTDOWN_SECONDS + 8
WORKER_KILL_SECONDS = 5

logger = logging.getLogger("uvicorn.error")


def wait_for_worker_exit(process: SpawnProcess) -> bool:
    """False when the worker outlives a kill too, and is left behind.

    A worker that used CUDA can hang in the GPU driver while exiting, and Windows then cannot
    finish killing it either (seen for hours). Waiting on it would keep the port with no server.
    """
    process.join(WORKER_EXIT_SECONDS)
    if not process.is_alive():
        return True
    logger.warning(
        "API worker %s did not exit within %s s; killing it", process.pid, WORKER_EXIT_SECONDS
    )
    process.kill()
    process.join(WORKER_KILL_SECONDS)
    if not process.is_alive():
        return True
    logger.warning(
        "API worker %s survived a kill, likely stuck in a driver; leaving it behind", process.pid
    )
    return False


class BoundedReload(ChangeReload):
    """uvicorn's reloader, except that it stops waiting for a worker that will not exit.

    uvicorn 0.55 joins the old worker with no timeout. The signalling is copied from its
    ``restart`` and ``shutdown``.
    """

    def restart(self) -> None:
        if sys.platform == "win32":
            self.is_restarting = True
            if self.process.pid is not None:
                os.kill(self.process.pid, signal.CTRL_C_EVENT)
            # The worker only handles the Ctrl+C event after a write to the console.
            sys.stdout.write(" ")
            sys.stdout.flush()
        else:
            self.process.terminate()
        wait_for_worker_exit(self.process)

        self.process = get_subprocess(config=self.config, target=self.target, sockets=self.sockets)
        self.process.start()

    def shutdown(self) -> None:
        # On Windows the console's Ctrl+C has reached the worker already.
        if sys.platform == "win32":
            self.should_exit.set()
        else:
            self.process.terminate()
        wait_for_worker_exit(self.process)

        for sock in self.sockets:
            sock.close()


def serve(kwargs: dict[str, Any]) -> None:
    """``uvicorn.run`` on ``AppServer``, with ``BoundedReload`` in place of its reloader."""
    # backend/ is on sys.path by now; spawn copies it, so the reload worker can unpickle AppServer.
    from dataforge.app.app_server import AppServer, run_app_server

    if not kwargs["reload"]:
        run_app_server(kwargs)
        return
    config = uvicorn.Config(**kwargs)
    server = AppServer(config=config)
    with suppress(KeyboardInterrupt):
        BoundedReload(config, target=server.run, sockets=[config.bind_socket()]).run()

def _parse_args(
    argv: list[str] | None, *, default_port: int, default_reload: bool
) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Run the DataForge API with hot reload.")
    parser.add_argument(
        "--host",
        default=os.environ.get("DATAFORGE_API_HOST", DEFAULT_HOST),
        help=f"Interface to bind (default: {DEFAULT_HOST}, or DATAFORGE_API_HOST).",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=default_port,
        help=f"Port to bind (default: {default_port}, from DATAFORGE_API_PORT).",
    )
    reload_flags = parser.add_mutually_exclusive_group()
    reload_flags.add_argument(
        "--reload",
        dest="reload",
        action="store_true",
        default=None,
        help="Force hot reload on (the default).",
    )
    reload_flags.add_argument(
        "--no-reload",
        dest="reload",
        action="store_false",
        help="Run without the reloader. Use while a long job is running.",
    )
    args = parser.parse_args(argv)
    if args.reload is None:
        args.reload = default_reload
    return args


def build_uvicorn_kwargs(*, host: str, port: int, reload: bool, log_level: int) -> dict[str, Any]:
    """``uvicorn.run`` kwargs, exposed so tests pin the finite graceful shutdown."""
    kwargs: dict[str, Any] = {
        "app": "main:app",
        "host": host,
        "port": port,
        "reload": reload,
        # uvicorn otherwise logs every request at INFO, the UI's health polls included.
        "log_level": log_level,
        # Always finite: Ctrl+C with an open SSE stream must not hang either.
        "timeout_graceful_shutdown": GRACEFUL_SHUTDOWN_SECONDS,
    }
    if reload:
        # uvicorn warns about these when reload is off.
        kwargs["reload_excludes"] = list(RELOAD_EXCLUDES)
        kwargs["reload_delay"] = RELOAD_DELAY
    return kwargs


if __name__ == "__main__":
    os.chdir(BACKEND)
    sys.path.insert(0, str(BACKEND))
    from dataforge.platform.env_file import load_env_file
    from dataforge.platform.logging_config import configure_logging, resolve_log_level

    load_env_file()
    configure_logging()

    from dataforge.app.server_settings import get_api_port, reload_enabled

    # Parsed after .env so DATAFORGE_API_PORT can come from there.
    options = _parse_args(None, default_port=get_api_port(), default_reload=reload_enabled())

    # The request guard reads the bound address from here, and --host may have overridden it.
    os.environ["DATAFORGE_API_HOST"] = options.host

    reload_state = "on" if options.reload else "off (--no-reload)"
    print(
        f"DataForge API on http://{options.host}:{options.port}  |  hot reload: {reload_state}",
        flush=True,
    )

    kwargs = build_uvicorn_kwargs(
        host=options.host,
        port=options.port,
        reload=options.reload,
        log_level=resolve_log_level(),
    )
    serve(kwargs)
