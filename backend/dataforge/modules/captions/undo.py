"""Undo a bulk caption job; a caption edited since is left alone."""

from __future__ import annotations

import base64
import os
from pathlib import Path

from dataforge.assets.changes import FileChange, current_changes
from dataforge.assets.claims import MediaBusyError, is_claimed
from dataforge.modules.captions.constants import CAPTION_CLAIM_WAIT_SECONDS
from dataforge.modules.captions.files import (
    CaptionUndo,
    batch_caption_undo_change,
    caption_claim_paths,
    caption_revision,
    read_caption_file,
    restore_caption,
)


def undo_record(undo: CaptionUndo) -> dict[str, object]:
    """JSON, with the replaced bytes as base64."""
    return {
        "path": str(undo.media_path),
        "caption": str(undo.caption_path),
        "previous": None if undo.previous is None else base64.b64encode(undo.previous).decode(),
        "revision": undo.revision,
    }


def _from_record(record: dict[str, object]) -> CaptionUndo:
    previous = record.get("previous")
    revision = record.get("revision")
    return CaptionUndo(
        Path(str(record["path"])),
        Path(str(record["caption"])),
        base64.b64decode(previous) if isinstance(previous, str) else None,
        revision if isinstance(revision, str) else None,
    )


def _collect_claim_paths(pending: list[tuple[dict[str, object], CaptionUndo]]) -> list[Path]:
    seen: set[str] = set()
    paths: list[Path] = []
    for _record, undo in pending:
        for path in caption_claim_paths(undo.media_path, undo.caption_path):
            key = os.path.normcase(os.path.abspath(path))
            if key not in seen:
                seen.add(key)
                paths.append(path)
    return paths


def _plan_caption_restores(
    pending: list[tuple[dict[str, object], CaptionUndo]], change: FileChange
) -> None:
    """Pre-plan every eligible write/remove so crash recovery finishes a partial batch."""
    seen_targets: set[str] = set()
    for _record, undo in pending:
        caption_path = undo.caption_path
        key = os.path.normcase(os.path.abspath(caption_path))
        if key in seen_targets:
            continue
        current = read_caption_file(caption_path)
        if current.read_error == "access":
            continue
        previous_revision = None if undo.previous is None else caption_revision(undo.previous)
        if current.revision == previous_revision or current.revision != undo.revision:
            continue
        seen_targets.add(key)
        if undo.previous is None:
            change.plan_remove(caption_path, commit_point=True)
        else:
            change.plan_write(caption_path, undo.previous, commit_point=True)


def undo_caption_writes(
    records: list[dict[str, object]],
) -> tuple[dict[str, object], list[dict[str, object]]]:
    """Failed restores are returned so a retry can take them again."""
    restored: list[str] = []
    changed: list[str] = []
    failed: list[dict[str, str]] = []
    retry: list[dict[str, object]] = []
    pending = [(record, _from_record(record)) for record in records]

    while pending:
        claim_paths = _collect_claim_paths(pending)
        try:
            with current_changes().begin(
                claim_paths,
                "caption",
                wait_s=CAPTION_CLAIM_WAIT_SECONDS,
                direction="replace",
            ) as change:
                _plan_caption_restores(pending, change)
                with batch_caption_undo_change(change):
                    for record, undo in pending:
                        try:
                            (restored if restore_caption(undo) else changed).append(
                                str(undo.media_path)
                            )
                        except (OSError, MediaBusyError) as exc:
                            failed.append({"path": str(undo.media_path), "detail": str(exc)})
                            retry.append(record)
            break
        except MediaBusyError as exc:
            busy_key = os.path.normcase(os.path.abspath(exc.path))
            remaining: list[tuple[dict[str, object], CaptionUndo]] = []
            for record, undo in pending:
                paths = caption_claim_paths(undo.media_path, undo.caption_path)
                keys = {os.path.normcase(os.path.abspath(path)) for path in paths}
                if busy_key in keys or any(is_claimed(path) for path in paths):
                    failed.append({"path": str(undo.media_path), "detail": str(exc)})
                    retry.append(record)
                else:
                    remaining.append((record, undo))
            if len(remaining) == len(pending):
                for record, undo in pending:
                    failed.append({"path": str(undo.media_path), "detail": str(exc)})
                    retry.append(record)
                break
            pending = remaining

    return {"restored": restored, "changed": changed, "failed": failed}, retry
