"""Project files beside the media they use, saved by revision so two windows never overwrite.

Shared by every kind of project; each kind brings its own model, file names and summaries.
"""

from __future__ import annotations

import json
import logging
import uuid
from collections.abc import Callable, Iterable
from datetime import UTC, datetime
from pathlib import Path

from dataforge.assets.changes import Changes
from dataforge.assets.wire import ProjectRecord, ProjectSummary
from dataforge.platform.files.paths import is_plain_filename, sanitize_entry_name

logger = logging.getLogger(__name__)

#: Numbered names tried before giving up; far beyond anything a person makes by hand.
MAX_NUMBERED_NAMES = 9999
MAX_PROJECT_FILE_BYTES = 16 * 1024 * 1024
PROJECT_CREATE_LOCK_NAME = ".df-project-create.lock"

UNREADABLE_PROJECT_MESSAGE = "This project file cannot be read"
CONFLICT_MESSAGE = (
    "This project was saved from another window since you opened it, so saving here would "
    "discard those edits"
)


class ProjectConflictError(Exception):
    """A save named an older revision than the one on disk."""


def now_iso() -> str:
    return datetime.now(tz=UTC).isoformat()


def new_id() -> str:
    return uuid.uuid4().hex[:12]


def numbered_name(stem: str, index: int, suffix: str) -> str:
    return f"{stem}{suffix}" if index == 1 else f"{stem}-{index}{suffix}"


def project_file_stem(name: str) -> str:
    """``name`` as every platform lets a file be called."""
    cleaned = "".join(ch if ch.isalnum() or ch in "-_ " else "-" for ch in name).strip(" .")
    return sanitize_entry_name(cleaned) or "project"


def allocate_project_path(folder: Path, stem: str, suffix: str) -> Path:
    for index in range(1, MAX_NUMBERED_NAMES + 1):
        candidate = folder / numbered_name(stem, index, suffix)
        if not candidate.exists():
            return candidate
    raise ValueError("No free name is left for another copy of this project")


def resolve_project_source_path(folder: Path, name: str) -> Path:
    """Resolve a project source strictly to a non-symlink file inside ``folder``."""
    if not is_plain_filename(name) or sanitize_entry_name(name) is None:
        raise ValueError("A project source must be a plain file name in the project folder")
    root = folder.resolve()
    candidate = root / name
    if candidate.is_symlink():
        raise ValueError("Project sources cannot be symbolic links")
    resolved = candidate.resolve(strict=False)
    if resolved.parent != root:
        raise ValueError("A project source must reside inside the project folder")
    return candidate


def first_source_file(folder: Path, names: Iterable[str]) -> str | None:
    """The first of a project's sources that is still there."""
    for name in names:
        try:
            candidate = resolve_project_source_path(folder, name)
        except ValueError:
            continue
        if candidate.is_file():
            return str(candidate)
    return None


def summarize_projects[S: ProjectSummary](
    paths: Iterable[Path], summarize: Callable[[Path], S | None]
) -> list[S]:
    """Newest first, without the files that cannot be read."""
    summaries = [summary for path in paths if (summary := summarize(path))]
    summaries.sort(key=lambda summary: summary.updated_at, reverse=True)
    return summaries


def project_files_in(folder: Path, matches: Callable[[Path], bool]) -> list[Path]:
    try:
        return [entry for entry in folder.iterdir() if matches(entry)]
    except OSError:
        return []


def read_project[P: ProjectRecord](path: Path, model: type[P]) -> P:
    """Raises ``ValueError`` for a file that is not a valid project, ``OSError`` if unreadable."""
    if path.stat().st_size > MAX_PROJECT_FILE_BYTES:
        raise ValueError(UNREADABLE_PROJECT_MESSAGE)
    raw = path.read_text(encoding="utf-8")
    try:
        return model.model_validate(json.loads(raw))
    except (ValueError, RecursionError) as exc:
        logger.warning("Unreadable project %s", path.name, exc_info=True)
        raise ValueError(UNREADABLE_PROJECT_MESSAGE) from exc


def serialize_project(project: ProjectRecord) -> str:
    return json.dumps(project.model_dump(mode="json"), indent=2, allow_nan=False)


def save_project_file[P: ProjectRecord](
    folder: Path,
    path: Path | None,
    base_revision: int | None,
    project: P,
    *,
    allocate: Callable[[], Path],
    changes: Changes,
    run_id: str | None = None,
) -> tuple[Path, P]:
    """Write the next revision; a file not at ``base_revision`` on disk is refused.

    Without a ``path`` the project is new, and ``allocate`` finds it a free one in ``folder``.
    """
    if path is None:
        with changes.claims.claim([folder / PROJECT_CREATE_LOCK_NAME], "caption", wait_s=5.0):
            target = allocate()
            saved = project.model_copy(update={"revision": 1, "updated_at": now_iso()})
            with changes.begin(
                [target], "caption", wait_s=5.0, run_id=run_id, direction="replace"
            ) as change:
                change.write(target, serialize_project(saved))
        return target, saved

    with changes.begin([path], "caption", wait_s=5.0, run_id=run_id, direction="replace") as change:
        if path.exists():
            current = read_project(path, type(project))
            if current.id != project.id or current.revision != base_revision:
                raise ProjectConflictError(CONFLICT_MESSAGE)
            revision = current.revision + 1
        else:
            revision = (base_revision or 0) + 1
        saved = project.model_copy(update={"revision": revision, "updated_at": now_iso()})
        change.write(path, serialize_project(saved))
    return path, saved


def delete_project_file(path: Path, *, changes: Changes) -> None:
    """Only the project's own file; the media it uses are not touched."""
    with changes.begin([path], "delete", wait_s=5.0, direction="delete") as change:
        change.remove(path, commit_point=True)
