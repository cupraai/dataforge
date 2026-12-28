"""Recovery algorithms and disk-mark sweeping used by ``assets/changes.py``."""

from __future__ import annotations

import base64
import json
import logging
import os
from collections.abc import Callable, Sequence
from contextlib import suppress
from functools import partial
from pathlib import Path
from typing import Any

from dataforge.assets.change_stamps import (
    FALLBACK_STALE_SUFFIX,
    StampFactory,
    StampProtocol,
    finish_pending_edit_publishes,
    norm_key,
)
from dataforge.assets.claims import ClaimRegistry, MediaBusyError
from dataforge.assets.companions import CompanionRegistry, SweepResult
from dataforge.assets.rename_journal import RENAME_JOURNAL_NAME, rename_media_group
from dataforge.assets.rename_journal import (
    restore_interrupted_rename as restore_interrupted_rename_journal,
)
from dataforge.platform.db import Database
from dataforge.platform.files.publish import copy_creation_time, publish_replacing, unlink_quietly
from dataforge.platform.files.write import retry_while_locked

logger = logging.getLogger(__name__)


def protected_staged_paths(rows: Sequence[dict[str, Any]]) -> set[str]:
    protected: set[str] = set()
    for row in rows:
        try:
            payload = json.loads(row["payload"])
        except ValueError:
            continue
        for step in payload.get("steps") or ():
            staged = step.get("staged")
            if isinstance(staged, str):
                protected.add(norm_key(Path(staged)))
    return protected


def is_owned_by_media(companions: CompanionRegistry, owner: Path, candidate: Path) -> bool:
    owned = {os.path.normcase(path) for path in companions.media_group_paths(owner)[1:]}
    owned |= {os.path.normcase(path) for path in companions.publish_leftover_paths(owner)}
    owned -= {os.path.normcase(path) for path in companions.shared_stem_paths(owner)}
    return os.path.normcase(candidate) in owned


def sweep_disk_marks(
    folder: Path,
    *,
    companions: CompanionRegistry,
    claims: ClaimRegistry,
    db: Database,
    protected_staged: set[str] | None = None,
) -> tuple[list[Path], SweepResult]:
    is_busy = claims.is_claimed
    if (folder / RENAME_JOURNAL_NAME).exists():
        try:
            restore_interrupted_rename_journal(
                folder,
                rename_group=partial(rename_media_group, companions=companions, db=db),
                claims=claims,
            )
        except MediaBusyError:
            pass
        except OSError, ValueError:
            logger.warning("Could not restore interrupted rename in %s", folder, exc_info=True)
    finished = finish_pending_edit_publishes(folder, is_busy=is_busy)
    before_discard: Callable[[Path], bool] | None = None
    if protected_staged:

        def _is_protected(path: Path) -> bool:
            return norm_key(path) in protected_staged

        before_discard = _is_protected
    swept = companions.sweep_leftovers(folder, is_busy=is_busy, before_discard=before_discard)
    return finished, swept


def recover_undo(
    steps: Sequence[dict[str, Any]],
    matched_k: int,
    *,
    half_move: bool,
    created_dirs: Sequence[str] = (),
    write_bytes_fn: Callable[[Path, bytes], object],
    delete_path_fn: Callable[[Path], object],
    move_file_fn: Callable[..., object],
) -> None:
    """Undo rename/move/copy/import back to old names, or finish post-commit cleanups."""
    if any(step.get("commit_point") for step in steps[:matched_k]):
        # Once a commit-point cleanup or repoint write ran, finish forward.
        for step in steps[matched_k:]:
            kind = step["kind"]
            if kind == "write":
                content_b64 = step.get("content_b64")
                if isinstance(content_b64, str):
                    write_bytes_fn(Path(step["target"]), base64.b64decode(content_b64))
            elif kind == "remove":
                target = Path(step["target"])
                retry_while_locked(lambda p=target: p.unlink(missing_ok=True))
            elif kind == "trash":
                target = Path(step["target"])
                if target.exists():
                    delete_path_fn(target)
        return

    if half_move and matched_k < len(steps):
        dst = steps[matched_k].get("target")
        if isinstance(dst, str):
            unlink_quietly(Path(dst))
    for step in reversed(steps[:matched_k]):
        kind = step["kind"]
        if kind == "move":
            move_file_fn(Path(step["target"]), Path(step["source"]), overwrite=True)
        elif kind in {"copy", "create"}:
            retry_while_locked(lambda p=Path(step["target"]): p.unlink(missing_ok=True))
    for raw_dir in reversed(created_dirs):
        with suppress(OSError):
            Path(raw_dir).rmdir()


def replace_reached_commit[S: StampProtocol](
    steps: Sequence[dict[str, Any]],
    matched_k: int,
    *,
    stamp_cls: StampFactory[S],
    stamp_file_fn: Callable[..., S],
    stamps_match_fn: Callable[..., bool],
) -> bool:
    """True if the primary replace landed or a complete staged file is ready to finish."""
    for index, step in enumerate(steps):
        if index < matched_k and (step["kind"] == "replace" or step.get("commit_point")):
            return True
        if index >= matched_k and step["kind"] == "replace":
            staged_raw = step.get("staged")
            staged_stamp_raw = step.get("staged_stamp")
            if not isinstance(staged_raw, str) or not isinstance(staged_stamp_raw, dict):
                continue
            expected_staged = stamp_cls.from_dict(staged_stamp_raw)
            if step.get("status") == "started" and stamps_match_fn(
                stamp_file_fn(Path(staged_raw)), expected_staged
            ):
                return True
    return False


def recover_replace[S: StampProtocol](
    steps: Sequence[dict[str, Any]],
    matched_k: int,
    *,
    stamp_cls: StampFactory[S],
    stamp_file_fn: Callable[..., S],
    stamps_match_fn: Callable[..., bool],
    companions: CompanionRegistry,
    write_bytes_fn: Callable[[Path, bytes], object],
    delete_path_fn: Callable[[Path], object],
    restore_from_trash_fn: Callable[[Path], bool],
) -> None:
    if replace_reached_commit(
        steps,
        matched_k,
        stamp_cls=stamp_cls,
        stamp_file_fn=stamp_file_fn,
        stamps_match_fn=stamps_match_fn,
    ):
        for step in steps[matched_k:]:
            kind = step["kind"]
            if kind == "replace":
                target = Path(step["target"])
                staged = Path(step["staged"])
                stale = Path(step.get("stale") or f"{target}{FALLBACK_STALE_SUFFIX}")
                if staged.is_file():
                    if step.get("keep_created") and target.is_file():
                        with suppress(OSError):
                            copy_creation_time(target, staged)
                    publish_replacing(staged, target, stale)
            elif kind == "write":
                content_b64 = step.get("content_b64")
                if isinstance(content_b64, str):
                    write_bytes_fn(Path(step["target"]), base64.b64decode(content_b64))
            elif kind == "remove":
                target = Path(step["target"])
                retry_while_locked(lambda p=target: p.unlink(missing_ok=True))
            elif kind == "trash":
                target = Path(step["target"])
                if target.exists():
                    delete_path_fn(target)
            elif kind == "restore":
                target = Path(step["target"])
                if target.exists():
                    continue
                if restore_from_trash_fn(target):
                    owner_raw = step.get("owner_media")
                    if isinstance(owner_raw, str) and not is_owned_by_media(
                        companions, Path(owner_raw), target
                    ):
                        delete_path_fn(target)
    else:
        # Roll back newly created pre-commit files (such as an unreferenced `.bak`).
        for step in reversed(steps[:matched_k]):
            if step["kind"] == "create" and step.get("rollback_remove"):
                target = Path(step["target"])
                retry_while_locked(lambda p=target: p.unlink(missing_ok=True))
        for step in steps[matched_k:]:
            staged = step.get("staged")
            if isinstance(staged, str):
                unlink_quietly(Path(staged))


def recover_create(steps: Sequence[dict[str, Any]], matched_k: int) -> None:
    """Keep finished creations (< matched_k); drop any unfinished staged temps."""
    for step in steps[matched_k:]:
        staged = step.get("staged")
        if isinstance(staged, str):
            unlink_quietly(Path(staged))
