from __future__ import annotations

import logging
import os
from pathlib import Path

from dataforge.platform.data_dir import BACKEND_ROOT, REPO_ROOT

logger = logging.getLogger(__name__)

_BACKEND_DIR = BACKEND_ROOT
_PROJECT_ROOT = REPO_ROOT

# First existing file wins.
_ENV_CANDIDATES = (
    _PROJECT_ROOT / ".env",
    _BACKEND_DIR / ".env",
)

# Set by the test runner so tests never read a developer .env.
_DISABLE_ENV_VAR = "DATAFORGE_DISABLE_DOTENV"

_loaded_path: Path | None = None
_load_attempted = False


def _dotenv_disabled() -> bool:
    return os.environ.get(_DISABLE_ENV_VAR, "").strip().lower() in {"1", "true", "yes", "on"}


def load_env_file(*, override: bool = False, force: bool = False) -> Path | None:
    """OS env wins unless override; ``DATAFORGE_DISABLE_DOTENV`` skips unless force."""
    global _loaded_path, _load_attempted

    if not force and _dotenv_disabled():
        return None

    if _load_attempted and not override and not force:
        return _loaded_path

    _load_attempted = True

    try:
        from dotenv import load_dotenv
    except ImportError:
        logger.warning("python-dotenv missing; skip .env load")
        return None

    for candidate in _ENV_CANDIDATES:
        if not candidate.is_file():
            continue
        load_dotenv(candidate, override=override)
        _loaded_path = candidate
        logger.info("Loaded environment from %s", candidate)
        return candidate

    _loaded_path = None
    return None


def env_str(name: str) -> str:
    return os.environ.get(name, "").strip()


def loaded_env_file() -> Path | None:
    return _loaded_path


def reset_env_file_state_for_tests() -> None:
    global _loaded_path, _load_attempted
    _loaded_path = None
    _load_attempted = False
