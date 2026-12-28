"""Single-file media rename routed through :class:`Changes` for crash recovery."""

from __future__ import annotations

import os
from pathlib import Path

from dataforge.assets.changes import Changes, FileChange
from dataforge.assets.rename_journal import (
    RENAME_TEMP_PREFIX,
    check_rename_conflicts,
    rename_media_group,
)
from dataforge.platform.errors import ConflictError, InvalidInputError, StorageError
from dataforge.platform.files.paths import resolve_path, sanitize_entry_name


def _rename_by_case_only(
    source_media: Path, target_media: Path, *, changes: Changes, change: FileChange
) -> None:
    """Case-insensitive disks see both names as equal."""
    hop = source_media.with_name(f"{RENAME_TEMP_PREFIX}{source_media.name}")
    rename_media_group(
        source_media,
        hop,
        companions=changes.companions,
        db=changes.db,
        change=change,
        repoint=False,
    )
    try:
        rename_media_group(
            hop,
            target_media,
            companions=changes.companions,
            db=changes.db,
            change=change,
            repoint_from=source_media,
        )
    except OSError:
        rename_media_group(
            hop, source_media, companions=changes.companions, db=changes.db, repoint=False
        )
        raise


def rename_media_file(source: Path, stem: str, *, changes: Changes) -> dict[str, str]:
    if sanitize_entry_name(stem) is None:
        raise InvalidInputError("Invalid file name")

    target = source.with_name(stem + source.suffix)
    result = {"source": str(source), "destination": str(target)}
    # Paths compare equal across a change of case on Windows.
    if target.name == source.name:
        return result

    group = changes.companions.media_group_paths(source)
    try:
        # A running render or accept would write back under the old name.
        with changes.begin([*group, target], "rename", direction="undo") as change:
            check_rename_conflicts(
                source,
                target,
                {resolve_path(path) for path in group},
                companions=changes.companions,
            )
            if os.path.normcase(target) == os.path.normcase(source):
                _rename_by_case_only(source, target, changes=changes, change=change)
            else:
                rename_media_group(
                    source,
                    target,
                    companions=changes.companions,
                    db=changes.db,
                    change=change,
                )
    except ValueError as exc:
        raise ConflictError(str(exc)) from exc
    except OSError as exc:
        raise StorageError(f"Failed to rename {source.name}: {exc}") from exc

    return result
