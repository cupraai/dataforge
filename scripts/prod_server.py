"""Production server: one uvicorn process serving the API and built UI on one origin.
Single process: the job manager and SSE broker hold state in memory."""

from __future__ import annotations

import argparse
import logging
import os
import sys
from pathlib import Path
from typing import Any

# Before any backend import: older interpreters die on PEP 695 with a bare SyntaxError.
from py_version import require_python

require_python()

ROOT = Path(__file__).resolve().parent.parent
BACKEND = ROOT / "backend"
DIST_INDEX = ROOT / "frontend" / "dist" / "index.html"

DEFAULT_HOST = "127.0.0.1"

# Same cap as the dev server: AppServer ends SSE streams, and the default waits forever.
GRACEFUL_SHUTDOWN_SECONDS = 2


def _parse_args(argv: list[str] | None, *, default_port: int) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Serve the DataForge API and built UI.")
    parser.add_argument(
        "--host",
        default=os.environ.get("DATAFORGE_API_HOST", DEFAULT_HOST),
        help=f"Interface to bind (default: {DEFAULT_HOST}, or DATAFORGE_API_HOST).",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=default_port,
        help=f"Port to bind (default: {default_port}, from DATAFORGE_UI_PORT).",
    )
    parser.add_argument(
        "--access-log",
        action="store_true",
        help="Log every request, even below DATAFORGE_LOG_LEVEL. Off by default.",
    )
    return parser.parse_args(argv)


def build_uvicorn_kwargs(
    *, host: str, port: int, access_log: bool, log_level: int
) -> dict[str, Any]:
    """``uvicorn.run`` kwargs, exposed so tests pin no reload and a finite shutdown."""
    return {
        "app": "main:app",
        "host": host,
        "port": port,
        "reload": False,
        "access_log": access_log,
        # Requests log at INFO, so --access-log needs at least that; uvicorn sets one level for all.
        "log_level": min(log_level, logging.INFO) if access_log else log_level,
        "timeout_graceful_shutdown": GRACEFUL_SHUTDOWN_SECONDS,
    }


if __name__ == "__main__":
    if not DIST_INDEX.is_file():
        print(
            f"No frontend build at {DIST_INDEX}. Build it first: cd frontend && npm run build",
            file=sys.stderr,
            flush=True,
        )
        raise SystemExit(1)

    os.chdir(BACKEND)
    sys.path.insert(0, str(BACKEND))

    # Set before main:app is imported, which is when it is read.
    os.environ["DATAFORGE_SERVE_UI"] = "1"

    from dataforge.app.app_server import run_app_server
    from dataforge.platform.env_file import load_env_file
    from dataforge.platform.logging_config import configure_logging, resolve_log_level

    load_env_file()
    configure_logging()

    from dataforge.app.server_settings import get_ui_port

    # Parsed after .env so DATAFORGE_UI_PORT can come from there.
    options = _parse_args(None, default_port=get_ui_port())
    # The request guard reads the bound address from here, and --host may have overridden it.
    os.environ["DATAFORGE_API_HOST"] = options.host

    print(
        f"DataForge on http://{options.host}:{options.port}  |  bundled UI, no hot reload",
        flush=True,
    )

    kwargs = build_uvicorn_kwargs(
        host=options.host,
        port=options.port,
        access_log=options.access_log,
        log_level=resolve_log_level(),
    )
    run_app_server(kwargs)
