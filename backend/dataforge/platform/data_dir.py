"""The folder the app keeps its own files in: database, logs and caches."""

from __future__ import annotations

import os
from pathlib import Path

#: Moves the whole folder; each item's own variable moves only that item.
DATA_DIR_ENV = "DATAFORGE_DATA_DIR"

#: Anchor for paths derived from the repository layout (``backend/`` and repo root).
BACKEND_ROOT = Path(__file__).resolve().parents[2]
REPO_ROOT = BACKEND_ROOT.parent


def data_dir() -> Path:
    override = os.environ.get(DATA_DIR_ENV)
    return Path(override) if override else BACKEND_ROOT / "data"


def data_path(name: str, override_env: str) -> Path:
    override = os.environ.get(override_env)
    return Path(override) if override else data_dir() / name
