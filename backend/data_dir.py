"""The folder the app keeps its own files in: database, caches, models and the user's terms."""

from __future__ import annotations

import os
from pathlib import Path

#: Moves the whole folder; each item's own variable moves only that item.
DATA_DIR_ENV = "DATAFORGE_DATA_DIR"


def data_dir() -> Path:
    override = os.environ.get(DATA_DIR_ENV)
    return Path(override) if override else Path(__file__).resolve().parent / "data"


def data_path(name: str, override_env: str) -> Path:
    override = os.environ.get(override_env)
    return Path(override) if override else data_dir() / name
