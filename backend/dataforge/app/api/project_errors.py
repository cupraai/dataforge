"""What a project file that cannot be read or written answers a request with."""

from __future__ import annotations

from collections.abc import Generator
from contextlib import contextmanager

from fastapi import HTTPException

from dataforge.assets.project_files import ProjectConflictError


@contextmanager
def project_open_errors() -> Generator[None]:
    try:
        yield
    except (ValueError, OSError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@contextmanager
def project_write_errors(action: str) -> Generator[None]:
    """``action`` completes "The project could not be ..."."""
    try:
        yield
    except ProjectConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except OSError as exc:
        raise HTTPException(
            status_code=500, detail=f"The project could not be {action}: {exc}"
        ) from exc
