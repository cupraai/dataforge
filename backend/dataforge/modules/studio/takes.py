"""The files a story's prompts were rendered to, and what each was made with."""

from __future__ import annotations

import json
import os
import re
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path

from dataforge.assets.constants import (
    CAPTION_BACKUP_DIR_NAME,
    STAGING_DIR_NAME,
    STUDIO_PROJECT_SUFFIX,
    STUDIO_TAKE_SUFFIX,
    WATERMARK_DIR_NAME,
)
from dataforge.assets.numbered_files import NumberedNames
from dataforge.assets.project_files import project_file_stem
from dataforge.assets.stat_cache import cached_by_stat
from dataforge.modules.studio.constants import STUDIO_FILE_NAME_FIELDS
from dataforge.modules.studio.wire import StudioProject, StudioPrompt, StudioTakeRecord

_FIELD = re.compile(r"\{(\w+)\}")
#: Straight and curly; "keeper's" reads better as one word.
_APOSTROPHES = str.maketrans("", "", "'" + chr(0x2019))
#: Leaves room for the take's number and two extensions.
_MAX_STEM_LENGTH = 100


@dataclass(frozen=True)
class FoundTake:
    path: Path
    record: StudioTakeRecord


def takes_folder(project_path: Path) -> Path:
    """The folder named like the project, beside it."""
    name = project_path.name[: -len(STUDIO_PROJECT_SUFFIX)] or "story"
    # Files in these belong to the ones above them.
    taken = name.lower() in (STAGING_DIR_NAME, WATERMARK_DIR_NAME, CAPTION_BACKUP_DIR_NAME)
    return project_path.with_name(f"{name}-takes" if taken else name)


def _read_record(path: Path) -> StudioTakeRecord | None:
    raw = path.read_text(encoding="utf-8")
    try:
        return StudioTakeRecord.model_validate(json.loads(raw))
    except ValueError, RecursionError:
        return None


def read_takes(project_path: Path, project_id: str) -> list[FoundTake]:
    """By number. A file that was moved away took its record along, so it is no longer listed."""
    folder = takes_folder(project_path)
    try:
        with os.scandir(folder) as listing:
            entries = {entry.name: entry for entry in listing if entry.is_file()}
    except OSError:
        return []

    found: dict[str, FoundTake] = {}
    for name in sorted(entries):
        if not name.lower().endswith(STUDIO_TAKE_SUFFIX):
            continue
        media = entries.get(name[: -len(STUDIO_TAKE_SUFFIX)])
        if media is None:
            continue
        path = folder / name
        try:
            stat = entries[name].stat()
        except OSError:
            continue
        record = cached_by_stat(
            "studio-take",
            path,
            stat.st_mtime_ns,
            stat.st_size,
            lambda path=path: _read_record(path),
            lambda: None,
        )
        # A copied file brings a copy of its record; the first name stands for the take.
        if record is not None and record.project_id == project_id and record.id not in found:
            found[record.id] = FoundTake(path=folder / media.name, record=record)
    return sorted(found.values(), key=lambda take: take.record.number)


def shown_take(prompt: StudioPrompt, takes: Iterable[StudioTakeRecord]) -> StudioTakeRecord | None:
    """The take that stands for the prompt; ``takes`` are its own, by number."""
    own = list(takes)
    if not own:
        return None
    newest, choice = own[-1], prompt.chosen_take
    if choice is None or newest.number > choice.newest:
        return newest
    return next((take for take in own if take.id == choice.take_id), newest)


@dataclass(frozen=True)
class Shot:
    """The take on show of one prompt."""

    path: Path
    #: The name of the part it is the first one of.
    opens: str | None


def shots_of(project: StudioProject, project_path: Path) -> list[Shot]:
    """In story order, without the prompts that have no take."""
    takes: defaultdict[str, list[FoundTake]] = defaultdict(list)
    for take in read_takes(project_path, project.id):
        takes[take.record.prompt_id].append(take)
    shots: list[Shot] = []
    opens: str | None = None
    for item in project.items:
        if item.type == "part":
            opens = item.name.strip() or "Untitled part"
            continue
        own = {take.record.id: take.path for take in takes[item.id]}
        shown = shown_take(item, (take.record for take in takes[item.id]))
        if shown is not None:
            shots.append(Shot(path=own[shown.id], opens=opens))
            opens = None
    return shots


def _name_part(text: str) -> str:
    return re.sub(r"[\W_]+", "_", text.lower().translate(_APOSTROPHES)).strip("_")


def file_stem(project: StudioProject, prompt: StudioPrompt) -> str:
    """What a prompt's files are called, before the take's number."""
    ids: list[str] = []
    part = prompt_part = ""
    for item in project.items:
        if item.type == "part":
            part = item.name
            continue
        ids.append(item.id)
        if item.id == prompt.id:
            prompt_part = part
    number = str(ids.index(prompt.id) + 1).zfill(max(2, len(str(len(ids)))))
    texts = (number, *map(_name_part, (prompt.title, prompt_part, project.name)))
    values = dict(zip(STUDIO_FILE_NAME_FIELDS, texts, strict=True))
    name = _FIELD.sub(
        lambda match: values.get(match.group(1).lower(), ""), project.output.file_name
    )
    # An empty field leaves its separators behind.
    name = re.sub(r"([_\- ])\1+", r"\1", name).strip("_- .")[:_MAX_STEM_LENGTH].rstrip("_- .")
    return project_file_stem(name) if name else number


def take_names(project: StudioProject, prompt: StudioPrompt) -> NumberedNames:
    return NumberedNames(f"{file_stem(project, prompt)}_take", separator="", width=1)
