"""Journaled file changes with volume-aware, recognition-only crash recovery.

Every mutation is recorded in the ``file_changes`` SQLite table before disk is touched, storing
the volume identity and disk-read size/mtime/digest of each touched path. Recovery acts only on
files it recognizes against the simulated state at the crash point (or one step further), leaving
anything unexpected untouched while notifying the user once.

Disk marks (``.edit.json`` with ``published``, temp/stale suffixes, and markers) remain the primary
on-disk record so ``sweep(folder)`` repairs a folder even when the database is lost or an older
version ran in between.
"""

from __future__ import annotations

import base64
import ctypes
import errno
import hashlib
import json
import logging
import os
import shutil
import sys
import threading
import uuid
from collections.abc import Callable, Iterable, Mapping, Sequence
from contextlib import ExitStack, contextmanager, suppress
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from functools import partial
from pathlib import Path
from typing import Any, Literal

from dataforge.assets.claims import ClaimActivity, ClaimRegistry, MediaBusyError
from dataforge.assets.companions import CompanionRegistry, SweepResult
from dataforge.assets.constants import (
    EDIT_SIDECAR_SUFFIX,
    EDIT_STALE_SUFFIX,
    EDIT_TEMP_SUFFIX,
)
from dataforge.assets.rename_journal import (
    RENAME_JOURNAL_NAME,
    rename_media_group,
)
from dataforge.assets.rename_journal import (
    restore_interrupted_rename as _restore_interrupted_rename_journal,
)
from dataforge.platform.db import Database
from dataforge.platform.files.paths import resolve_path
from dataforge.platform.files.publish import copy_creation_time, publish_replacing, unlink_quietly
from dataforge.platform.files.trash import TrashService, delete_path, restore_from_trash
from dataforge.platform.files.write import publish_new_file, retry_while_locked, write_bytes_atomic

logger = logging.getLogger(__name__)

Direction = Literal["replace", "undo", "create", "delete"]
StepKind = Literal["replace", "create", "write", "move", "copy", "remove", "trash", "restore"]
StepStatus = Literal["planned", "started", "done"]

#: Files up to this size carry a SHA-256 content digest alongside size and mtime.
_HASH_LIMIT_BYTES = 64 * 1024 * 1024
_HASH_CHUNK_BYTES = 64 * 1024
#: FAT32 and similar filesystems round mtimes to 2-second boundaries.
_TWO_SECOND_NS = 2_000_000_000
_FALLBACK_STALE_SUFFIX = ".change-stale"
#: Errnos returned by ``os.link`` on POSIX filesystems without hard links (exFAT, SMB, etc.).
_NO_HARDLINK_ERRNOS: frozenset[int] = frozenset(
    code
    for code in (
        errno.EPERM,
        errno.ENOSYS,
        errno.EMLINK,
        getattr(errno, "EOPNOTSUPP", None),
        getattr(errno, "ENOTSUP", None),
    )
    if isinstance(code, int)
)

_SCHEMA = """
CREATE TABLE IF NOT EXISTS file_changes (
    id TEXT PRIMARY KEY,
    folder TEXT NOT NULL,
    volume_id TEXT NOT NULL,
    activity TEXT NOT NULL,
    direction TEXT NOT NULL,
    run_id TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    notified INTEGER NOT NULL DEFAULT 0,
    warning TEXT,
    payload TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_file_changes_folder_status
    ON file_changes (folder, status);
CREATE INDEX IF NOT EXISTS idx_file_changes_volume_status
    ON file_changes (volume_id, status);
"""


def init_file_changes_table(db: Database) -> None:
    with db.get_connection() as conn:
        conn.executescript(_SCHEMA)
        conn.commit()


def register_tables(db: Database) -> None:
    """Register the ``file_changes`` table hook on ``db``."""
    db.register_table("file_changes", lambda: init_file_changes_table(db))


_ROW_COLUMNS = (
    "id",
    "folder",
    "volume_id",
    "activity",
    "direction",
    "run_id",
    "status",
    "notified",
    "warning",
    "payload",
    "created_at",
    "updated_at",
)
_SELECT_COLUMNS = ", ".join(_ROW_COLUMNS)


def _row_to_dict(row: tuple[Any, ...]) -> dict[str, Any]:
    return dict(zip(_ROW_COLUMNS, row, strict=True))


def _utc_now() -> str:
    return datetime.now(tz=UTC).isoformat()


def _norm_key(path: Path) -> str:
    return os.path.normcase(str(path))


def _existing_ancestor(path: Path) -> Path | None:
    current = path
    while True:
        try:
            if current.exists():
                return current
        except OSError:
            return None
        parent = current.parent
        if parent == current:
            return None
        current = parent


def os_volume_id(path: Path) -> str | None:
    """Identify the mounted volume holding ``path``, or ``None`` when the drive is missing."""
    anchor = _existing_ancestor(path)
    if anchor is None:
        return None
    if sys.platform == "win32":
        from ctypes import wintypes

        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        root_buf = ctypes.create_unicode_buffer(32768)
        if not kernel32.GetVolumePathNameW(os.fspath(anchor), root_buf, len(root_buf)):
            return None
        mount_root = root_buf.value
        serial = wintypes.DWORD(0)
        if not kernel32.GetVolumeInformationW(
            mount_root, None, 0, ctypes.byref(serial), None, None, None, 0
        ):
            return None
        return f"win32:{mount_root.upper()}:{serial.value:08x}"
    try:
        st = os.stat(anchor)
    except OSError:
        return None
    return f"posix:{st.st_dev}"


def _sha256_file(path: Path) -> str | None:
    digest = hashlib.sha256()
    try:
        with path.open("rb") as handle:
            while chunk := handle.read(_HASH_CHUNK_BYTES):
                digest.update(chunk)
    except OSError:
        return None
    return digest.hexdigest()


@dataclass(frozen=True)
class FileStamp:
    """Disk-read identity of one file path."""

    exists: bool
    size: int = 0
    mtime_ns: int = 0
    sha256: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, raw: dict[str, Any]) -> FileStamp:
        return cls(
            exists=bool(raw.get("exists", False)),
            size=int(raw.get("size", 0)),
            mtime_ns=int(raw.get("mtime_ns", 0)),
            sha256=raw.get("sha256"),
        )


def stamp_file(path: Path, *, force_hash: bool = False) -> FileStamp:
    """Read ``path``'s size, mtime, and optional SHA-256 directly from its drive."""
    try:
        if not path.is_file():
            return FileStamp(exists=False)
        st = path.stat()
    except OSError:
        return FileStamp(exists=False)
    digest = _sha256_file(path) if (force_hash or st.st_size <= _HASH_LIMIT_BYTES) else None
    return FileStamp(exists=True, size=st.st_size, mtime_ns=st.st_mtime_ns, sha256=digest)


def stamps_match(
    actual: FileStamp,
    expected: FileStamp,
    *,
    cross_volume: bool = False,
) -> bool:
    """Compare disk state against expected state; cross-volume compares size + content."""
    if actual.exists != expected.exists:
        return False
    if not expected.exists:
        return True
    if expected.size < 0:
        # Sentinel for an in-flight ``restore`` whose trashed file's size was not known beforehand.
        return True
    if actual.size != expected.size:
        return False
    if cross_volume:
        if actual.sha256 is not None and expected.sha256 is not None:
            return actual.sha256 == expected.sha256
        return True
    if (
        actual.sha256 is not None
        and expected.sha256 is not None
        and actual.sha256 != expected.sha256
    ):
        return False
    if expected.mtime_ns == 0 and expected.sha256 is not None:
        # Written bytes whose target mtime was not known prior to commit: digest proves identity.
        return actual.sha256 == expected.sha256
    if actual.mtime_ns == expected.mtime_ns:
        return True
    return (
        abs(actual.mtime_ns - expected.mtime_ns) <= _TWO_SECOND_NS
        and actual.sha256 is not None
        and actual.sha256 == expected.sha256
    )


@dataclass
class SweepOutcome:
    """Summary of sweeping disk marks and settling rows for one folder."""

    finished_publishes: list[Path] = field(default_factory=list)
    restored: list[Path] = field(default_factory=list)
    discarded: list[Path] = field(default_factory=list)
    kept: list[Path] = field(default_factory=list)
    closed_changes: int = 0


def _copy_new_file_exclusive(source: Path, target: Path) -> None:
    """Create ``target`` exclusively and copy ``source`` into it (no hardlink required)."""
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL
    if hasattr(os, "O_BINARY"):
        flags |= os.O_BINARY
    fd = os.open(target, flags, 0o666)
    try:
        with os.fdopen(fd, "wb") as dst_handle, source.open("rb") as src_handle:
            shutil.copyfileobj(src_handle, dst_handle)
        with suppress(OSError):
            shutil.copystat(source, target)
    except BaseException:
        unlink_quietly(target)
        raise


def _copy_file_raw(source: Path, target: Path) -> None:
    try:
        retry_while_locked(lambda: shutil.copy2(source, target))
    except OSError:
        unlink_quietly(target)
        raise


def _move_file_raw(source: Path, target: Path, *, overwrite: bool) -> None:
    if not overwrite and target.exists():
        raise FileExistsError(errno.EEXIST, os.strerror(errno.EEXIST), str(target))
    try:
        if overwrite:
            retry_while_locked(lambda: os.replace(source, target))
        else:
            if not publish_new_file(source, target):
                raise FileExistsError(errno.EEXIST, os.strerror(errno.EEXIST), str(target))
            # On POSIX publish_new_file links source to target without removing source.
            if os.name != "nt":
                retry_while_locked(source.unlink)
        return
    except OSError as exc:
        if exc.errno == errno.EXDEV:
            pass
        elif os.name != "nt" and not overwrite and exc.errno in _NO_HARDLINK_ERRNOS:
            # Filesystems without hard links (exFAT, some SMB shares): exclusive copy then unlink.
            _copy_new_file_exclusive(source, target)
            retry_while_locked(source.unlink)
            return
        else:
            raise
    # Cross-drive move: copy, verify size, then remove source.
    try:
        if overwrite:
            retry_while_locked(lambda: shutil.copy2(source, target))
        else:
            _copy_new_file_exclusive(source, target)
        retry_while_locked(source.unlink)
    except OSError:
        unlink_quietly(target)
        raise


def _finish_pending_edit_publishes(folder: Path, *, is_busy: Callable[[Path], bool]) -> list[Path]:
    """Complete any ``.edit-tmp`` already named by ``.edit.json`` (works with no database)."""
    finished: list[Path] = []
    if not folder.is_dir():
        return finished
    with suppress(OSError):
        temps = sorted(folder.glob(f"*{EDIT_TEMP_SUFFIX}"), key=lambda p: p.name)
        for temp_path in temps:
            media = temp_path.with_name(temp_path.name.removesuffix(EDIT_TEMP_SUFFIX))
            if is_busy(media):
                continue
            spec_path = media.with_name(f"{media.name}{EDIT_SIDECAR_SUFFIX}")
            try:
                data = json.loads(spec_path.read_bytes())
                published = data.get("published") if isinstance(data, dict) else None
                if not isinstance(published, dict):
                    continue
                pub_size = published.get("size")
                pub_us = published.get("modified_us")
                if not isinstance(pub_size, int) or not isinstance(pub_us, int):
                    continue
                temp_stat = temp_path.stat()
                if temp_stat.st_size != pub_size or temp_stat.st_mtime_ns // 1000 != pub_us:
                    continue
                with suppress(OSError):
                    media_stat = media.stat()
                    if media_stat.st_size == pub_size and media_stat.st_mtime_ns // 1000 == pub_us:
                        unlink_quietly(temp_path)
                        continue
            except OSError, ValueError:
                continue
            stale = media.with_name(f"{media.name}{EDIT_STALE_SUFFIX}")
            try:
                logger.warning("Finishing the interrupted edit of %s", media.name)
                publish_replacing(temp_path, media, stale)
                finished.append(media)
            except OSError:
                logger.warning(
                    "Could not finish the interrupted edit of %s", media.name, exc_info=True
                )
    return finished


def _simulate_steps(
    initial: dict[str, FileStamp],
    steps: Sequence[dict[str, Any]],
) -> tuple[dict[str, FileStamp], dict[str, Path], dict[str, bool], dict[str, FileStamp]]:
    """Simulate disk state after applying ``steps`` onto ``initial``.

    Maps are keyed by ``_norm_key(Path(...))`` so case-equivalent paths on Windows share one slot
    while ``paths`` preserves the latest concrete path spelling for disk reads. Tracks cross-volume
    destinations and untouched hard-linked ``create`` temp files on POSIX.
    """
    state: dict[str, FileStamp] = {}
    paths: dict[str, Path] = {}
    for raw_path, stamp in initial.items():
        path_obj = Path(raw_path)
        key = _norm_key(path_obj)
        state[key] = stamp
        paths[key] = path_obj
    cross_vol_paths: dict[str, bool] = {}
    optional_staged: dict[str, FileStamp] = {}
    for step in steps:
        kind = step["kind"]
        cross = bool(step.get("cross_volume", False))
        src = step.get("source")
        dst = step.get("target")
        staged = step.get("staged")
        after_dst = (
            FileStamp.from_dict(step["after_target"])
            if isinstance(step.get("after_target"), dict)
            else None
        )
        staged_stamp = (
            FileStamp.from_dict(step["staged_stamp"])
            if isinstance(step.get("staged_stamp"), dict)
            else None
        )
        if kind == "move" and isinstance(src, str) and isinstance(dst, str):
            src_path = Path(src)
            dst_path = Path(dst)
            src_key = _norm_key(src_path)
            dst_key = _norm_key(dst_path)
            touch = bool(step.get("touch_mtime", False))
            if after_dst is not None:
                carried = after_dst
            else:
                src_stamp = state.get(src_key, FileStamp(False))
                carried = (
                    FileStamp(
                        exists=True,
                        size=src_stamp.size,
                        mtime_ns=0,
                        sha256=src_stamp.sha256,
                    )
                    if touch and src_stamp.exists and src_stamp.sha256 is not None
                    else src_stamp
                )
            paths[dst_key] = dst_path
            state[dst_key] = carried
            if src_key != dst_key:
                paths[src_key] = src_path
                state[src_key] = FileStamp(exists=False)
            optional_staged.pop(src_key, None)
            optional_staged.pop(dst_key, None)
            if cross or (touch and after_dst is None):
                cross_vol_paths[dst_key] = True
        elif kind == "copy" and isinstance(src, str) and isinstance(dst, str):
            src_key = _norm_key(Path(src))
            dst_path = Path(dst)
            dst_key = _norm_key(dst_path)
            touch = bool(step.get("touch_mtime", False))
            if after_dst is not None:
                carried = after_dst
            else:
                src_stamp = state.get(src_key, FileStamp(False))
                carried = (
                    FileStamp(
                        exists=True,
                        size=src_stamp.size,
                        mtime_ns=0,
                        sha256=src_stamp.sha256,
                    )
                    if touch and src_stamp.exists and src_stamp.sha256 is not None
                    else src_stamp
                )
            paths[dst_key] = dst_path
            state[dst_key] = carried
            optional_staged.pop(dst_key, None)
            if cross or (touch and after_dst is None):
                cross_vol_paths[dst_key] = True
        elif kind in {"replace", "create"} and isinstance(dst, str):
            dst_path = Path(dst)
            dst_key = _norm_key(dst_path)
            landed = after_dst if after_dst is not None else staged_stamp
            if landed is not None:
                paths[dst_key] = dst_path
                state[dst_key] = landed
            optional_staged.pop(dst_key, None)
            if isinstance(staged, str):
                staged_path = Path(staged)
                staged_key = _norm_key(staged_path)
                paths[staged_key] = staged_path
                state[staged_key] = FileStamp(exists=False)
                if kind == "create" and staged_stamp is not None:
                    optional_staged[staged_key] = staged_stamp
                else:
                    optional_staged.pop(staged_key, None)
        elif kind == "write" and isinstance(dst, str):
            dst_path = Path(dst)
            dst_key = _norm_key(dst_path)
            landed = after_dst if after_dst is not None else staged_stamp
            if landed is not None:
                paths[dst_key] = dst_path
                state[dst_key] = landed
                if after_dst is None and landed.mtime_ns == 0 and landed.sha256 is not None:
                    cross_vol_paths[dst_key] = True
            optional_staged.pop(dst_key, None)
        elif kind in {"remove", "trash"} and isinstance(dst, str):
            dst_path = Path(dst)
            dst_key = _norm_key(dst_path)
            paths[dst_key] = dst_path
            state[dst_key] = FileStamp(exists=False)
            optional_staged.pop(dst_key, None)
        elif kind == "restore" and isinstance(dst, str):
            dst_path = Path(dst)
            dst_key = _norm_key(dst_path)
            paths[dst_key] = dst_path
            if after_dst is not None:
                state[dst_key] = after_dst
            else:
                state[dst_key] = FileStamp(exists=True, size=-1, mtime_ns=0)
            optional_staged.pop(dst_key, None)
    return state, paths, cross_vol_paths, optional_staged


def _matches_expected(
    expected: dict[str, FileStamp],
    paths: Mapping[str, Path],
    cross_vol_paths: dict[str, bool],
    optional_staged: Mapping[str, FileStamp] | None = None,
) -> bool:
    for key, stamp in expected.items():
        cross = cross_vol_paths.get(key, False)
        actual = stamp_file(paths[key], force_hash=cross)
        if stamps_match(actual, stamp, cross_volume=cross):
            continue
        alt = optional_staged.get(key) if optional_staged is not None else None
        if alt is not None and stamps_match(actual, alt, cross_volume=cross):
            continue
        return False
    return True


def _matches_half_move(
    initial: dict[str, FileStamp],
    steps: Sequence[dict[str, Any]],
    completed: int,
) -> bool:
    """True if a move left both ``source`` and ``target`` with ``source``'s stamp before unlink.

    Covers both cross-drive ``copy2`` + ``unlink`` and same-volume POSIX ``link`` + ``unlink``.
    """
    if completed >= len(steps):
        return False
    step = steps[completed]
    if step.get("kind") != "move" or step.get("status") != "started":
        return False
    cross = bool(step.get("cross_volume", False))
    if not cross and bool(step.get("overwrite", False)):
        return False
    src = step.get("source")
    dst = step.get("target")
    if not isinstance(src, str) or not isinstance(dst, str):
        return False
    expected, paths, cross_vol, optional_staged = _simulate_steps(initial, steps[:completed])
    src_key = _norm_key(Path(src))
    dst_path = Path(dst)
    dst_key = _norm_key(dst_path)
    src_stamp = expected.get(src_key)
    if src_stamp is None or not src_stamp.exists:
        return False
    prev_dst = expected.get(dst_key)
    if prev_dst is not None and prev_dst.exists:
        return False
    paths[dst_key] = dst_path
    expected[dst_key] = src_stamp
    if cross:
        cross_vol[dst_key] = True
    return _matches_expected(expected, paths, cross_vol, optional_staged)


class FileChange:
    """Active journaled change returned by :meth:`Changes.begin`."""

    def __init__(
        self,
        manager: Changes,
        *,
        change_id: str,
        folders: list[Path],
        volumes: dict[str, str],
        activity: ClaimActivity,
        direction: Direction,
        run_id: str | None,
    ) -> None:
        self._manager = manager
        self.id = change_id
        self.folders = folders
        self.volumes = volumes
        self.activity = activity
        self.direction = direction
        self.run_id = run_id
        self._initial: dict[str, dict[str, Any]] = {}
        self._steps: list[dict[str, Any]] = []
        self._created_dirs: list[str] = []
        self._closed = False

    @property
    def trash_service(self) -> TrashService | None:
        return self._manager.trash

    def record_created_dir(self, directory: Path) -> None:
        """Remember a newly created subdirectory so undo recovery can remove it when empty."""
        resolved = str(resolve_path(directory))
        if resolved not in self._created_dirs:
            self._created_dirs.append(resolved)
            self._persist()

    def _ensure_folder(self, folder: Path) -> None:
        resolved = resolve_path(folder)
        key = _norm_key(resolved)
        if any(_norm_key(existing) == key for existing in self.folders):
            return
        self.folders.append(resolved)
        self.volumes[str(resolved)] = self._manager._volume_id(resolved) or "unknown"

    def _record_initial(self, path: Path, *, force_hash: bool = False) -> FileStamp:
        self._ensure_folder(path.parent)
        norm = _norm_key(path)
        for existing_path, existing_stamp in self._initial.items():
            if _norm_key(Path(existing_path)) == norm:
                return FileStamp.from_dict(existing_stamp)
        stamp = stamp_file(path, force_hash=force_hash)
        self._initial[str(path)] = stamp.to_dict()
        return stamp

    def _is_clean_for_close(self) -> bool:
        """True if no step mutated disk or every touched path still matches initial state."""
        if not self._steps:
            return True
        if any(
            step.get("status") == "done"
            and (step.get("kind") == "replace" or step.get("commit_point"))
            for step in self._steps
        ):
            return False
        for path_str, stamp_raw in self._initial.items():
            expected = FileStamp.from_dict(stamp_raw)
            actual = stamp_file(Path(path_str), force_hash=expected.sha256 is not None)
            if not stamps_match(actual, expected, cross_volume=False):
                return False
        return True

    def _payload(self) -> dict[str, Any]:
        return {
            "folders": [str(folder) for folder in self.folders],
            "volumes": dict(self.volumes),
            "initial": dict(self._initial),
            "steps": list(self._steps),
            "created_dirs": list(self._created_dirs),
        }

    def _persist(self) -> None:
        self._manager._update_row(self.id, self._payload())

    def _find_planned(self, kind: StepKind, target: Path) -> dict[str, Any] | None:
        wanted = _norm_key(target)
        for step in self._steps:
            if step["status"] == "planned" and step["kind"] == kind:
                step_target = step.get("target")
                if isinstance(step_target, str) and _norm_key(Path(step_target)) == wanted:
                    return step
        return None

    def plan_write(
        self,
        target: Path,
        data: bytes | str,
        *,
        commit_point: bool = False,
    ) -> None:
        """Record a planned ``write`` step before subsequent steps are planned."""
        target = resolve_path(target)
        raw = data.encode("utf-8") if isinstance(data, str) else data
        before_target = self._record_initial(target)
        expected = FileStamp(
            exists=True,
            size=len(raw),
            mtime_ns=0,
            sha256=hashlib.sha256(raw).hexdigest(),
        )
        self._steps.append(
            {
                "seq": len(self._steps),
                "kind": "write",
                "status": "planned",
                "target": str(target),
                "commit_point": commit_point,
                "content_b64": base64.b64encode(raw).decode("ascii"),
                "before_target": before_target.to_dict(),
                "staged_stamp": expected.to_dict(),
                "after_target": None,
            }
        )
        self._persist()

    def plan_replace(
        self,
        target: Path,
        staged: Path,
        *,
        keep_created: bool = False,
        stale_path: Path | None = None,
    ) -> None:
        """Record a planned ``replace`` (with disk-read stamps) before a prior commit write."""
        target = resolve_path(target)
        staged = resolve_path(staged)
        if keep_created and target.is_file() and staged.is_file():
            with suppress(OSError):
                copy_creation_time(target, staged)
        before_target = self._record_initial(target)
        staged_stamp = stamp_file(staged)
        self._steps.append(
            {
                "seq": len(self._steps),
                "kind": "replace",
                "status": "planned",
                "target": str(target),
                "staged": str(staged),
                "stale": str(
                    stale_path
                    if stale_path is not None
                    else target.with_name(f"{target.name}{_FALLBACK_STALE_SUFFIX}")
                ),
                "keep_created": keep_created,
                "before_target": before_target.to_dict(),
                "staged_stamp": staged_stamp.to_dict(),
                "after_target": None,
            }
        )
        self._persist()

    def plan_remove(self, *paths: Path, commit_point: bool = False) -> None:
        """Record planned post-commit ``remove`` steps before destructive cleanup starts."""
        added = False
        for raw_path in paths:
            path = resolve_path(raw_path)
            before = self._record_initial(path)
            if not before.exists and not path.exists():
                continue
            self._steps.append(
                {
                    "seq": len(self._steps),
                    "kind": "remove",
                    "status": "planned",
                    "target": str(path),
                    "commit_point": commit_point,
                    "before_target": before.to_dict(),
                    "after_target": FileStamp(exists=False).to_dict(),
                }
            )
            added = True
        if added:
            self._persist()

    def plan_trash(self, *paths: Path) -> None:
        """Record planned post-commit ``trash`` steps before a ``replace`` touches disk."""
        added = False
        for raw_path in paths:
            path = resolve_path(raw_path)
            before = self._record_initial(path)
            if not before.exists:
                continue
            self._steps.append(
                {
                    "seq": len(self._steps),
                    "kind": "trash",
                    "status": "planned",
                    "target": str(path),
                    "before_target": before.to_dict(),
                    "after_target": FileStamp(exists=False).to_dict(),
                }
            )
            added = True
        if added:
            self._persist()

    def plan_restore(self, *paths: Path, owner_media: Path | None = None) -> None:
        """Record planned ``restore`` steps before restoring the primary media from trash."""
        owner = str(resolve_path(owner_media)) if owner_media is not None else None
        added = False
        for raw_path in paths:
            path = resolve_path(raw_path)
            before = self._record_initial(path)
            step: dict[str, Any] = {
                "seq": len(self._steps),
                "kind": "restore",
                "status": "planned",
                "target": str(path),
                "before_target": before.to_dict(),
                "after_target": None,
            }
            if owner is not None:
                step["owner_media"] = owner
            self._steps.append(step)
            added = True
        if added:
            self._persist()

    def replace(
        self,
        target: Path,
        staged: Path,
        *,
        keep_created: bool = False,
        stale_path: Path | None = None,
        publish: Callable[[Path, Path, Path], None] | None = None,
    ) -> None:
        """Atomically replace ``target`` with ``staged``, preserving creation time if requested."""
        target = resolve_path(target)
        staged = resolve_path(staged)
        stale = (
            resolve_path(stale_path)
            if stale_path is not None
            else target.with_name(f"{target.name}{_FALLBACK_STALE_SUFFIX}")
        )
        if keep_created and target.is_file() and staged.is_file():
            with suppress(OSError):
                copy_creation_time(target, staged)
        before_target = self._record_initial(target)
        staged_stamp = stamp_file(staged)

        planned = self._find_planned("replace", target)
        if planned is not None:
            step = planned
            step["staged"] = str(staged)
            step["stale"] = str(stale)
            step["keep_created"] = keep_created
            step["staged_stamp"] = staged_stamp.to_dict()
            step["status"] = "started"
        else:
            step = {
                "seq": len(self._steps),
                "kind": "replace",
                "status": "started",
                "target": str(target),
                "staged": str(staged),
                "stale": str(stale),
                "keep_created": keep_created,
                "before_target": before_target.to_dict(),
                "staged_stamp": staged_stamp.to_dict(),
                "after_target": None,
            }
            self._steps.append(step)
        self._persist()

        publisher = publish if publish is not None else publish_replacing
        publisher(staged, target, stale)
        step["after_target"] = stamp_file(target).to_dict()
        step["status"] = "done"
        self._persist()

    def create(
        self,
        target: Path,
        staged: Path,
        *,
        rollback_on_abort: bool = False,
    ) -> None:
        """Publish ``staged`` onto a new ``target``; refuses to overwrite an existing file."""
        target = resolve_path(target)
        staged = resolve_path(staged)
        if target.exists():
            raise FileExistsError(errno.EEXIST, os.strerror(errno.EEXIST), str(target))
        before_target = self._record_initial(target)
        staged_stamp = stamp_file(staged)
        step: dict[str, Any] = {
            "seq": len(self._steps),
            "kind": "create",
            "status": "started",
            "target": str(target),
            "staged": str(staged),
            "rollback_remove": rollback_on_abort,
            "before_target": before_target.to_dict(),
            "staged_stamp": staged_stamp.to_dict(),
            "after_target": None,
        }
        self._steps.append(step)
        self._persist()

        try:
            if not publish_new_file(staged, target):
                raise FileExistsError(errno.EEXIST, os.strerror(errno.EEXIST), str(target))
            if os.name != "nt":
                unlink_quietly(staged)
        except OSError as exc:
            if os.name != "nt" and exc.errno in _NO_HARDLINK_ERRNOS:
                _copy_new_file_exclusive(staged, target)
                unlink_quietly(staged)
            else:
                raise
        step["after_target"] = stamp_file(target).to_dict()
        step["status"] = "done"
        self._persist()

    def write(
        self,
        target: Path,
        data: bytes | str,
        *,
        commit_point: bool = False,
    ) -> None:
        """Atomically write ``data`` to ``target`` after recording its digest."""
        target = resolve_path(target)
        raw = data.encode("utf-8") if isinstance(data, str) else data
        before_target = self._record_initial(target)
        expected = FileStamp(
            exists=True,
            size=len(raw),
            mtime_ns=0,
            sha256=hashlib.sha256(raw).hexdigest(),
        )
        planned = self._find_planned("write", target)
        content_b64 = base64.b64encode(raw).decode("ascii")
        if planned is not None:
            step = planned
            step["commit_point"] = commit_point
            step["content_b64"] = content_b64
            step["staged_stamp"] = expected.to_dict()
            step["status"] = "started"
        else:
            step = {
                "seq": len(self._steps),
                "kind": "write",
                "status": "started",
                "target": str(target),
                "commit_point": commit_point,
                "content_b64": content_b64,
                "before_target": before_target.to_dict(),
                "staged_stamp": expected.to_dict(),
                "after_target": None,
            }
            self._steps.append(step)
        self._persist()

        write_bytes_atomic(target, raw)
        step["after_target"] = stamp_file(target).to_dict()
        step["status"] = "done"
        self._persist()

    def move(
        self,
        source: Path,
        target: Path,
        *,
        overwrite: bool = False,
        touch_mtime: bool = False,
        mover: Callable[..., None] | None = None,
    ) -> None:
        """Move ``source`` to ``target``; cross-drive moves record full content digests."""
        source = resolve_path(source)
        target = resolve_path(target)
        src_vol = self._manager._volume_id(source.parent)
        dst_vol = self._manager._volume_id(target.parent)
        cross = src_vol != dst_vol
        need_hash = cross or touch_mtime
        before_source = self._record_initial(source, force_hash=need_hash)
        before_target = self._record_initial(target, force_hash=cross)
        step: dict[str, Any] = {
            "seq": len(self._steps),
            "kind": "move",
            "status": "started",
            "source": str(source),
            "target": str(target),
            "overwrite": overwrite,
            "touch_mtime": touch_mtime,
            "cross_volume": cross,
            "source_volume": src_vol,
            "target_volume": dst_vol,
            "before_source": before_source.to_dict(),
            "before_target": before_target.to_dict(),
            "after_target": None,
        }
        self._steps.append(step)
        self._persist()

        if mover is not None:
            mover(source, target, overwrite=overwrite)
        else:
            _move_file_raw(source, target, overwrite=overwrite)
        if touch_mtime:
            os.utime(target)
        step["after_target"] = stamp_file(target, force_hash=need_hash).to_dict()
        step["status"] = "done"
        self._persist()

    def copy(
        self,
        source: Path,
        target: Path,
        *,
        touch_mtime: bool = False,
        copier: Callable[[Path, Path], object] | None = None,
    ) -> None:
        """Copy ``source`` to ``target``, leaving ``source`` intact."""
        source = resolve_path(source)
        target = resolve_path(target)
        src_vol = self._manager._volume_id(source.parent)
        dst_vol = self._manager._volume_id(target.parent)
        cross = src_vol != dst_vol
        need_hash = cross or touch_mtime
        before_source = self._record_initial(source, force_hash=need_hash)
        before_target = self._record_initial(target, force_hash=cross)
        step: dict[str, Any] = {
            "seq": len(self._steps),
            "kind": "copy",
            "status": "started",
            "source": str(source),
            "target": str(target),
            "touch_mtime": touch_mtime,
            "cross_volume": cross,
            "source_volume": src_vol,
            "target_volume": dst_vol,
            "before_source": before_source.to_dict(),
            "before_target": before_target.to_dict(),
            "after_target": None,
        }
        self._steps.append(step)
        self._persist()

        if copier is not None:
            copier(source, target)
        else:
            _copy_file_raw(source, target)
        if touch_mtime:
            os.utime(target)
        step["after_target"] = stamp_file(target, force_hash=need_hash).to_dict()
        step["status"] = "done"
        self._persist()

    def remove(self, path: Path, *, commit_point: bool = False) -> None:
        """Permanently unlink ``path`` (for used-up backups or temporary creations)."""
        path = resolve_path(path)
        planned = self._find_planned("remove", path)
        if planned is not None:
            step = planned
            if commit_point:
                step["commit_point"] = True
            step["status"] = "started"
        else:
            before = self._record_initial(path)
            step = {
                "seq": len(self._steps),
                "kind": "remove",
                "status": "started",
                "target": str(path),
                "commit_point": commit_point,
                "before_target": before.to_dict(),
                "after_target": FileStamp(exists=False).to_dict(),
            }
            self._steps.append(step)
        self._persist()

        retry_while_locked(lambda: path.unlink(missing_ok=True))
        step["status"] = "done"
        self._persist()

    def trash(
        self,
        path: Path,
        *,
        trasher: Callable[[Path], bool] | None = None,
    ) -> bool:
        """Move ``path`` to the system trash (or unlink when trash is unavailable)."""
        path = resolve_path(path)
        planned = self._find_planned("trash", path)
        if planned is not None:
            step = planned
            step["status"] = "started"
        else:
            before = self._record_initial(path)
            step = {
                "seq": len(self._steps),
                "kind": "trash",
                "status": "started",
                "target": str(path),
                "before_target": before.to_dict(),
                "after_target": FileStamp(exists=False).to_dict(),
            }
            self._steps.append(step)
        self._persist()

        recycled = (
            trasher(path) if trasher is not None else delete_path(path, trash=self._manager.trash)
        )
        step["status"] = "done"
        self._persist()
        return recycled

    def restore(
        self,
        path: Path,
        *,
        commit_point: bool = False,
        owner_media: Path | None = None,
        restorer: Callable[[Path], bool] | None = None,
    ) -> bool:
        """Restore ``path`` from the system trash."""
        path = resolve_path(path)
        planned = self._find_planned("restore", path)
        if planned is not None:
            step = planned
            if commit_point:
                step["commit_point"] = True
            if owner_media is not None:
                step["owner_media"] = str(resolve_path(owner_media))
            step["status"] = "started"
        else:
            before = self._record_initial(path)
            step = {
                "seq": len(self._steps),
                "kind": "restore",
                "status": "started",
                "target": str(path),
                "commit_point": commit_point,
                "before_target": before.to_dict(),
                "after_target": None,
            }
            if owner_media is not None:
                step["owner_media"] = str(resolve_path(owner_media))
            self._steps.append(step)
        self._persist()

        restored = (
            restorer(path)
            if restorer is not None
            else restore_from_trash(path, trash=self._manager.trash)
        )
        step["after_target"] = (
            stamp_file(path).to_dict() if restored else FileStamp(exists=False).to_dict()
        )
        step["status"] = "done"
        self._persist()
        return restored

    def close(self) -> None:
        if not self._closed:
            self._closed = True
            self._manager._delete_row(self.id)


class Changes:
    """Owns the ``file_changes`` journal, folder sweeps, and per-volume startup recovery."""

    def __init__(
        self,
        *,
        db: Database | None = None,
        claims: ClaimRegistry | None = None,
        companions: CompanionRegistry | None = None,
        trash: TrashService | None = None,
        volume_id_of: Callable[[Path], str | None] | None = None,
        on_warning: Callable[[str], None] | None = None,
    ) -> None:
        self._db = db
        self._claims = claims
        self._companions_override = companions
        self._trash = trash
        self._volume_id_fn = volume_id_of if volume_id_of is not None else os_volume_id
        self._on_warning = on_warning
        self._recover_lock = threading.Lock()
        self._state_lock = threading.Lock()
        self._active_ids: set[str] = set()
        self._open_row_folders: dict[str, tuple[str, ...]] | None = None
        self._folder_locks: dict[str, threading.Lock] = {}
        self._active_recovery_threads: list[threading.Thread] = []
        self._in_settlement = threading.local()

    @property
    def trash(self) -> TrashService | None:
        return self._trash

    def _is_active(self, change_id: str) -> bool:
        with self._state_lock:
            return change_id in self._active_ids

    def _active_snapshot(self) -> frozenset[str]:
        with self._state_lock:
            return frozenset(self._active_ids)

    def _folder_lock(self, folder: Path) -> threading.Lock:
        key = _norm_key(resolve_path(folder))
        with self._state_lock:
            lock = self._folder_locks.get(key)
            if lock is None:
                lock = threading.Lock()
                self._folder_locks[key] = lock
            return lock

    @contextmanager
    def _lock_folders(self, folders: Iterable[Path]):
        """Acquire per-folder recovery locks in deterministic sorted order."""
        unique = sorted(
            {_norm_key(resolve_path(folder)): resolve_path(folder) for folder in folders}.items()
        )
        with ExitStack() as stack:
            for _key, folder in unique:
                stack.enter_context(self._folder_lock(folder))
            yield

    def _get_open_row(self, change_id: str) -> dict[str, Any] | None:
        try:
            with self._database().get_connection() as conn:
                row = conn.execute(
                    f"SELECT {_SELECT_COLUMNS} FROM file_changes WHERE id = ? AND status = 'open'",
                    (change_id,),
                ).fetchone()
        except Exception:
            return None
        return _row_to_dict(row) if row is not None else None

    @property
    def db(self) -> Database:
        return self._database()

    @property
    def claims(self) -> ClaimRegistry:
        return self._claim_registry()

    @property
    def companions(self) -> CompanionRegistry:
        return self._companions()

    def _database(self) -> Database:
        if self._db is None:
            raise RuntimeError("Changes requires an explicit Database instance")
        return self._db

    def _claim_registry(self) -> ClaimRegistry:
        if self._claims is None:
            raise RuntimeError("Changes requires an explicit ClaimRegistry instance")
        return self._claims

    def _companions(self) -> CompanionRegistry:
        if self._companions_override is None:
            raise RuntimeError("Changes requires an explicit CompanionRegistry instance")
        return self._companions_override

    def _volume_id(self, path: Path) -> str | None:
        return self._volume_id_fn(path)

    def _notify_warning(self, message: str) -> None:
        logger.warning("%s", message)
        if self._on_warning is not None:
            try:
                self._on_warning(message)
            except Exception:
                logger.exception("Could not deliver file-change recovery warning")

    def _ensure_table(self) -> None:
        db = self._database()
        with db.get_connection() as conn:
            conn.executescript(_SCHEMA)
            conn.commit()

    def _folder_strings_from_payload(
        self, primary_folder: str, raw_payload: str
    ) -> tuple[str, ...]:
        try:
            payload = json.loads(raw_payload)
            raw_folders = payload.get("folders") or [primary_folder]
        except ValueError:
            raw_folders = [primary_folder]
        return tuple(str(item) for item in raw_folders)

    def _ensure_open_row_folders(self, *, force: bool = False) -> dict[str, tuple[str, ...]]:
        with self._state_lock:
            if not force and self._open_row_folders is not None:
                return dict(self._open_row_folders)
            loaded: dict[str, tuple[str, ...]] = {}
            try:
                with self._database().get_connection() as conn:
                    rows = conn.execute(
                        "SELECT id, folder, payload FROM file_changes WHERE status = 'open'"
                    ).fetchall()
            except Exception:
                return {}
            for row_id, folder, payload in rows:
                loaded[str(row_id)] = self._folder_strings_from_payload(str(folder), str(payload))
            self._open_row_folders = loaded
            return dict(loaded)

    def _insert_row(
        self,
        change_id: str,
        folder: Path,
        volume_id: str,
        activity: ClaimActivity,
        direction: Direction,
        run_id: str | None,
        payload: dict[str, Any],
    ) -> None:
        now = _utc_now()
        folder_strings = tuple(str(item) for item in (payload.get("folders") or [str(folder)]))
        with self._database().get_connection() as conn:
            conn.execute(
                """
                INSERT INTO file_changes (
                    id, folder, volume_id, activity, direction, run_id,
                    status, notified, warning, payload, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, 'open', 0, NULL, ?, ?, ?)
                """,
                (
                    change_id,
                    str(folder),
                    volume_id,
                    activity,
                    direction,
                    run_id,
                    json.dumps(payload),
                    now,
                    now,
                ),
            )
            conn.commit()
        with self._state_lock:
            if self._open_row_folders is not None:
                self._open_row_folders[change_id] = folder_strings

    def _update_row(self, change_id: str, payload: dict[str, Any]) -> None:
        raw_folders = payload.get("folders")
        with self._database().get_connection() as conn:
            conn.execute(
                "UPDATE file_changes SET payload = ?, updated_at = ? WHERE id = ?",
                (json.dumps(payload), _utc_now(), change_id),
            )
            conn.commit()
        if raw_folders:
            folder_strings = tuple(str(item) for item in raw_folders)
            with self._state_lock:
                if self._open_row_folders is not None and change_id in self._open_row_folders:
                    self._open_row_folders[change_id] = folder_strings

    def _delete_row(self, change_id: str) -> None:
        with self._database().get_connection() as conn:
            conn.execute("DELETE FROM file_changes WHERE id = ?", (change_id,))
            conn.commit()
        with self._state_lock:
            if self._open_row_folders is not None:
                self._open_row_folders.pop(change_id, None)

    def _mark_attention(self, change_id: str, warning: str, *, already_notified: bool) -> None:
        with self._database().get_connection() as conn:
            conn.execute(
                """
                UPDATE file_changes
                SET status = 'needs_attention', notified = 1, warning = ?, updated_at = ?
                WHERE id = ?
                """,
                (warning, _utc_now(), change_id),
            )
            conn.commit()
        with self._state_lock:
            if self._open_row_folders is not None:
                self._open_row_folders.pop(change_id, None)
        if not already_notified:
            self._notify_warning(warning)

    def _list_rows_by_status(
        self, statuses: Sequence[str], *, folder: Path | None = None
    ) -> list[dict[str, Any]]:
        if not statuses:
            return []
        placeholders = ", ".join("?" for _ in statuses)
        try:
            with self._database().get_connection() as conn:
                rows = conn.execute(
                    f"SELECT {_SELECT_COLUMNS} FROM file_changes "
                    f"WHERE status IN ({placeholders}) ORDER BY created_at ASC",
                    tuple(statuses),
                ).fetchall()
        except Exception:
            return []

        result = [_row_to_dict(row) for row in rows]
        if folder is None:
            return result
        wanted = _norm_key(resolve_path(folder))
        matched: list[dict[str, Any]] = []
        for row in result:
            try:
                payload = json.loads(row["payload"])
            except ValueError:
                continue
            folders = payload.get("folders") or [row["folder"]]
            if any(_norm_key(Path(item)) == wanted for item in folders):
                matched.append(row)
        return matched

    def _list_open_rows(self, *, folder: Path | None = None) -> list[dict[str, Any]]:
        return self._list_rows_by_status(("open",), folder=folder)

    def list_rows(
        self, *, status: str | None = None, folder: Path | None = None
    ) -> list[dict[str, Any]]:
        """Inspect journal rows (primarily for diagnostics and tests)."""
        with self._database().get_connection() as conn:
            if status is None:
                rows = conn.execute(
                    f"SELECT {_SELECT_COLUMNS} FROM file_changes ORDER BY created_at ASC"
                ).fetchall()
            else:
                rows = conn.execute(
                    f"SELECT {_SELECT_COLUMNS} FROM file_changes "
                    "WHERE status = ? ORDER BY created_at ASC",
                    (status,),
                ).fetchall()
        dicts = [_row_to_dict(row) for row in rows]
        if folder is None:
            return dicts
        wanted = _norm_key(resolve_path(folder))
        return [
            row
            for row in dicts
            if any(_norm_key(resolve_path(p)) == wanted for p in self._row_folders(row))
        ]

    @contextmanager
    def begin(
        self,
        paths: Iterable[Path],
        activity: ClaimActivity,
        *,
        wait_s: float = 0.0,
        run_id: str | None = None,
        direction: Direction = "replace",
    ):
        """Settle open rows for touched folders, claim ``paths``, and journal every step."""
        resolved_paths = [resolve_path(path) for path in paths]
        folders: list[Path] = []
        seen_folders: set[str] = set()
        for path in resolved_paths:
            folder = path if path.is_dir() else path.parent
            key = _norm_key(folder)
            if key not in seen_folders:
                seen_folders.add(key)
                folders.append(folder)

        # Settle open rows for these folders BEFORE claiming so nothing edits a half-recovered dir.
        for folder in folders:
            self.settle_folder(folder)

        with self._claim_registry().claim(resolved_paths, activity, wait_s=wait_s):
            volumes = {str(folder): self._volume_id(folder) or "unknown" for folder in folders}
            primary_folder = folders[0] if folders else Path(".")
            primary_volume = volumes.get(str(primary_folder), "unknown")
            change_id = uuid.uuid4().hex
            change = FileChange(
                self,
                change_id=change_id,
                folders=folders,
                volumes=volumes,
                activity=activity,
                direction=direction,
                run_id=run_id,
            )
            with self._state_lock:
                self._active_ids.add(change_id)
            try:
                self._insert_row(
                    change_id,
                    primary_folder,
                    primary_volume,
                    activity,
                    direction,
                    run_id,
                    change._payload(),
                )
                try:
                    yield change
                except BaseException:
                    # Only close if no steps mutated disk or caller rolled back cleanly;
                    # otherwise keep the row open so recovery finishes or rolls back later.
                    if change._is_clean_for_close():
                        with suppress(Exception):
                            change.close()
                    raise
                else:
                    change.close()
            finally:
                with self._state_lock:
                    self._active_ids.discard(change_id)

    def _sweep_disk_marks(
        self,
        folder: Path,
        *,
        protected_staged: set[str] | None = None,
    ) -> tuple[list[Path], SweepResult]:
        is_busy = self._claim_registry().is_claimed
        if (folder / RENAME_JOURNAL_NAME).exists():
            try:
                _restore_interrupted_rename_journal(
                    folder,
                    rename_group=partial(
                        rename_media_group, companions=self._companions(), db=self.db
                    ),
                    claims=self._claim_registry(),
                )
            except MediaBusyError:
                pass
            except OSError, ValueError:
                logger.warning("Could not restore interrupted rename in %s", folder, exc_info=True)
        finished = _finish_pending_edit_publishes(folder, is_busy=is_busy)
        before_discard: Callable[[Path], bool] | None = None
        if protected_staged:

            def _is_protected(path: Path) -> bool:
                return _norm_key(path) in protected_staged

            before_discard = _is_protected
        swept = self._companions().sweep_leftovers(
            folder, is_busy=is_busy, before_discard=before_discard
        )
        return finished, swept

    def _row_folders(self, row: dict[str, Any]) -> list[Path]:
        try:
            payload = json.loads(row["payload"])
            raw_folders = payload.get("folders") or [row["folder"]]
        except ValueError:
            raw_folders = [row["folder"]]
        return [Path(item) for item in raw_folders]

    def sweep(self, folder: Path) -> SweepOutcome:
        """Repair ``folder`` from disk marks alone and close any open journal rows it settled."""
        folder = resolve_path(folder)
        outcome = SweepOutcome()
        if not folder.is_dir():
            return outcome

        # Discover all folders involved in crashed rows here so locks are taken in canonical order.
        initial_open = self._list_open_rows(folder=folder)
        active_now = self._active_snapshot()
        lock_targets: list[Path] = [folder]
        for row in initial_open:
            if row["id"] not in active_now:
                lock_targets.extend(self._row_folders(row))

        with self._lock_folders(lock_targets):
            open_rows = self._list_open_rows(folder=folder)
            attention_rows = self._list_rows_by_status(("needs_attention",), folder=folder)
            active_ids = self._active_snapshot()
            crashed_rows = [row for row in open_rows if row["id"] not in active_ids]
            active_rows = [row for row in open_rows if row["id"] in active_ids]

            # Protect staged files of live, crashed, and needs_attention rows alike.
            protected = self._protected_staged_paths([*open_rows, *attention_rows])
            finished, swept = self._sweep_disk_marks(folder, protected_staged=protected)
            outcome.finished_publishes.extend(finished)
            outcome.restored.extend(swept.restored)
            outcome.discarded.extend(swept.discarded)
            outcome.kept.extend(swept.kept)

            unsettled_rows: list[dict[str, Any]] = []
            for row in crashed_rows:
                status = self._recover_row_locked(row, already_swept=True)
                if status == "settled":
                    outcome.closed_changes += 1
                elif status != "already_settled":
                    unsettled_rows.append(row)

            if outcome.closed_changes > 0 and protected:
                # Sweep leftovers freed by settled rows while protecting live/unsettled rows.
                still_protected = self._protected_staged_paths(
                    [*active_rows, *unsettled_rows, *attention_rows]
                )
                _, swept_after = self._sweep_disk_marks(folder, protected_staged=still_protected)
                outcome.restored.extend(swept_after.restored)
                outcome.discarded.extend(swept_after.discarded)
                outcome.kept.extend(swept_after.kept)

        return outcome

    def settle_folder(self, folder: Path) -> int:
        """Settle open ``file_changes`` rows touching ``folder``; returns count settled."""
        if getattr(self._in_settlement, "active", False):
            return 0
        folder = resolve_path(folder)
        folder_key = _norm_key(folder)
        active_ids = self._active_snapshot()
        open_map = self._ensure_open_row_folders()
        if not any(
            row_id not in active_ids
            and any(os.path.normcase(os.path.normpath(item)) == folder_key for item in keys)
            for row_id, keys in open_map.items()
        ):
            return 0
        crashed = [
            row for row in self._list_open_rows(folder=folder) if row["id"] not in active_ids
        ]
        if not crashed:
            return 0
        self._in_settlement.active = True
        try:
            outcome = self.sweep(folder)
            return outcome.closed_changes
        finally:
            self._in_settlement.active = False

    def recover(self, *, wait: bool = False) -> list[threading.Thread]:
        """Recover all open ``file_changes`` rows with one worker thread per volume."""
        self._ensure_open_row_folders(force=True)
        active_ids = self._active_snapshot()
        open_rows = [row for row in self._list_open_rows() if row["id"] not in active_ids]
        if not open_rows:
            return []

        by_volume: dict[str, list[dict[str, Any]]] = {}
        for row in open_rows:
            by_volume.setdefault(str(row["volume_id"]), []).append(row)

        threads: list[threading.Thread] = []
        for volume_id, rows in by_volume.items():
            thread = threading.Thread(
                target=self._recover_volume_rows,
                args=(volume_id, rows),
                name=f"changes-recover-{volume_id[:16]}",
                daemon=True,
            )
            thread.start()
            threads.append(thread)

        with self._recover_lock:
            self._active_recovery_threads = [
                t for t in self._active_recovery_threads if t.is_alive()
            ]
            self._active_recovery_threads.extend(threads)

        if wait:
            for thread in threads:
                thread.join()
        return threads

    def _recover_volume_rows(self, volume_id: str, rows: list[dict[str, Any]]) -> None:
        for row in rows:
            try:
                self._recover_row(row, already_swept=False)
            except Exception:
                logger.exception(
                    "Unexpected failure recovering file change %s on volume %s",
                    row.get("id"),
                    volume_id,
                )

    def _protected_staged_paths(self, rows: Sequence[dict[str, Any]]) -> set[str]:
        protected: set[str] = set()
        for row in rows:
            try:
                payload = json.loads(row["payload"])
            except ValueError:
                continue
            for step in payload.get("steps") or ():
                staged = step.get("staged")
                if isinstance(staged, str):
                    protected.add(_norm_key(Path(staged)))
        return protected

    def _recover_row(self, row: dict[str, Any], *, already_swept: bool) -> str:
        change_id = str(row["id"])
        if self._is_active(change_id):
            return "active"
        folders = self._row_folders(row)
        with self._lock_folders(folders):
            return self._recover_row_locked(row, already_swept=already_swept)

    def _recover_row_locked(self, row: dict[str, Any], *, already_swept: bool) -> str:
        change_id = str(row["id"])
        if self._is_active(change_id):
            return "active"
        # Re-check SQLite inside the folder lock so concurrent settlement never double-recovers.
        fresh = self._get_open_row(change_id)
        if fresh is None:
            return "already_settled"
        row = fresh
        direction: str = str(row["direction"])
        already_notified = bool(row.get("notified", 0))
        try:
            payload = json.loads(row["payload"])
        except ValueError:
            self._mark_attention(
                change_id,
                f"Could not read recovery record {change_id}; left folder files untouched.",
                already_notified=already_notified,
            )
            return "unrecognized"

        folders = [Path(item) for item in (payload.get("folders") or [row["folder"]])]
        recorded_volumes: dict[str, str] = dict(payload.get("volumes") or {})
        if not recorded_volumes:
            recorded_volumes[str(row["folder"])] = str(row["volume_id"])

        # 1. Verify every involved drive is mounted and matches the recorded volume identity.
        for folder_str, recorded_vol in recorded_volumes.items():
            actual_vol = self._volume_id(Path(folder_str))
            if actual_vol is None:
                # Drive is missing/unmounted: keep the row for next startup.
                return "missing_volume"
            if recorded_vol != "unknown" and actual_vol != recorded_vol:
                self._mark_attention(
                    change_id,
                    (
                        f"Skipped recovering {Path(folder_str).name}: a different drive is "
                        "mounted at that path. All files were left untouched."
                    ),
                    already_notified=already_notified,
                )
                return "volume_mismatch"

        steps: list[dict[str, Any]] = list(payload.get("steps") or ())
        initial: dict[str, FileStamp] = {
            path_str: FileStamp.from_dict(stamp_raw)
            for path_str, stamp_raw in (payload.get("initial") or {}).items()
        }

        # 2. Run disk-mark sweep first (protecting our staged files and any live/attention rows).
        if not already_swept:
            active_ids = self._active_snapshot()
            protected = self._protected_staged_paths([row])
            for folder in folders:
                if folder.is_dir():
                    live_rows = [
                        item
                        for item in self._list_open_rows(folder=folder)
                        if item["id"] in active_ids
                    ]
                    attention_rows = self._list_rows_by_status(("needs_attention",), folder=folder)
                    folder_protected = protected | self._protected_staged_paths(
                        [*live_rows, *attention_rows]
                    )
                    self._sweep_disk_marks(folder, protected_staged=folder_protected)

        # 3. No steps recorded yet: nothing was committed, just sweep leftovers and close.
        if not steps:
            if any((folder / RENAME_JOURNAL_NAME).exists() for folder in folders):
                return "unrecognized"
            for folder in folders:
                if folder.is_dir():
                    self._sweep_disk_marks(folder)
            self._delete_row(change_id)
            return "settled"

        # 4. Find which point in `steps` matches the files currently on disk.
        completed = 0
        for step in steps:
            if step.get("status") == "done":
                completed += 1
            else:
                break

        candidates: list[int] = []
        if len(steps) not in candidates:
            candidates.append(len(steps))
        if (
            completed < len(steps)
            and steps[completed].get("status") == "started"
            and completed + 1 not in candidates
        ):
            candidates.append(completed + 1)
        if completed not in candidates:
            candidates.append(completed)
        if direction == "undo" and 0 not in candidates:
            candidates.append(0)

        matched_k: int | None = None
        half_move = False
        for k in candidates:
            expected, paths, cross_vol, optional_staged = _simulate_steps(initial, steps[:k])
            if _matches_expected(expected, paths, cross_vol, optional_staged):
                matched_k = k
                break
        if matched_k is None and _matches_half_move(initial, steps, completed):
            matched_k = completed
            half_move = True

        if matched_k is None:
            folder_name = folders[0].name if folders else str(row["folder"])
            self._mark_attention(
                change_id,
                (
                    f'Left interrupted change in "{folder_name}" alone because files on disk '
                    "changed unexpectedly; every copy was kept."
                ),
                already_notified=already_notified,
            )
            return "unrecognized"

        # 5. Apply direction-specific recovery from the recognized cut point `matched_k`.
        created_dirs = [str(item) for item in (payload.get("created_dirs") or ())]
        if direction == "undo":
            self._recover_undo(steps, matched_k, half_move=half_move, created_dirs=created_dirs)
        elif direction == "replace":
            self._recover_replace(steps, matched_k)
        elif direction == "create":
            self._recover_create(steps, matched_k)
        elif direction == "delete":
            # Stop where delete left off; report nothing destructive.
            pass

        self._cleanup_after_settlement(folders, steps)
        self._delete_row(change_id)
        return "settled"

    def _cleanup_after_settlement(
        self, folders: Sequence[Path], steps: Sequence[dict[str, Any]]
    ) -> None:
        for step in steps:
            staged = step.get("staged")
            if isinstance(staged, str):
                unlink_quietly(Path(staged))
            stale = step.get("stale")
            if isinstance(stale, str):
                unlink_quietly(Path(stale))
        active_ids = self._active_snapshot()
        for folder in folders:
            if folder.is_dir():
                live_rows = [
                    item for item in self._list_open_rows(folder=folder) if item["id"] in active_ids
                ]
                attention_rows = self._list_rows_by_status(("needs_attention",), folder=folder)
                self._sweep_disk_marks(
                    folder,
                    protected_staged=self._protected_staged_paths([*live_rows, *attention_rows]),
                )

    def _recover_undo(
        self,
        steps: Sequence[dict[str, Any]],
        matched_k: int,
        *,
        half_move: bool,
        created_dirs: Sequence[str] = (),
    ) -> None:
        """Undo rename/move/copy/import back to old names, or finish post-commit cleanups."""
        if any(step.get("commit_point") for step in steps[:matched_k]):
            # Once a commit-point cleanup or repoint write ran, finish forward.
            for step in steps[matched_k:]:
                kind = step["kind"]
                if kind == "write":
                    content_b64 = step.get("content_b64")
                    if isinstance(content_b64, str):
                        write_bytes_atomic(Path(step["target"]), base64.b64decode(content_b64))
                elif kind == "remove":
                    target = Path(step["target"])
                    retry_while_locked(lambda p=target: p.unlink(missing_ok=True))
                elif kind == "trash":
                    target = Path(step["target"])
                    if target.exists():
                        delete_path(target, trash=self._trash)
            return

        if half_move and matched_k < len(steps):
            dst = steps[matched_k].get("target")
            if isinstance(dst, str):
                unlink_quietly(Path(dst))
        for step in reversed(steps[:matched_k]):
            kind = step["kind"]
            if kind == "move":
                src = Path(step["source"])
                dst = Path(step["target"])
                _move_file_raw(dst, src, overwrite=True)
            elif kind in {"copy", "create"}:
                retry_while_locked(lambda p=Path(step["target"]): p.unlink(missing_ok=True))
        for raw_dir in reversed(created_dirs):
            with suppress(OSError):
                Path(raw_dir).rmdir()

    def _is_owned_by_media(self, owner: Path, candidate: Path) -> bool:
        companions = self._companions()
        owned = {os.path.normcase(path) for path in companions.media_group_paths(owner)[1:]}
        owned |= {os.path.normcase(path) for path in companions.publish_leftover_paths(owner)}
        owned -= {os.path.normcase(path) for path in companions.shared_stem_paths(owner)}
        return os.path.normcase(candidate) in owned

    def _replace_reached_commit(self, steps: Sequence[dict[str, Any]], matched_k: int) -> bool:
        """True if the primary replace landed or a complete staged file is ready to finish."""
        for index, step in enumerate(steps):
            if index < matched_k and (step["kind"] == "replace" or step.get("commit_point")):
                return True
            if index >= matched_k and step["kind"] == "replace":
                staged_raw = step.get("staged")
                staged_stamp_raw = step.get("staged_stamp")
                if not isinstance(staged_raw, str) or not isinstance(staged_stamp_raw, dict):
                    continue
                staged_path = Path(staged_raw)
                expected_staged = FileStamp.from_dict(staged_stamp_raw)
                if step.get("status") == "started" and stamps_match(
                    stamp_file(staged_path), expected_staged
                ):
                    return True
        return False

    def _recover_replace(self, steps: Sequence[dict[str, Any]], matched_k: int) -> None:
        if self._replace_reached_commit(steps, matched_k):
            # Finish forward from `matched_k`.
            for step in steps[matched_k:]:
                kind = step["kind"]
                if kind == "replace":
                    target = Path(step["target"])
                    staged = Path(step["staged"])
                    stale = Path(step.get("stale") or f"{target}{_FALLBACK_STALE_SUFFIX}")
                    if staged.is_file():
                        if step.get("keep_created") and target.is_file():
                            with suppress(OSError):
                                copy_creation_time(target, staged)
                        publish_replacing(staged, target, stale)
                elif kind == "write":
                    content_b64 = step.get("content_b64")
                    if isinstance(content_b64, str):
                        write_bytes_atomic(Path(step["target"]), base64.b64decode(content_b64))
                elif kind == "remove":
                    target = Path(step["target"])
                    retry_while_locked(lambda p=target: p.unlink(missing_ok=True))
                elif kind == "trash":
                    target = Path(step["target"])
                    if target.exists():
                        delete_path(target, trash=self._trash)
                elif kind == "restore":
                    target = Path(step["target"])
                    if target.exists():
                        continue
                    if restore_from_trash(target, trash=self._trash):
                        owner_raw = step.get("owner_media")
                        if isinstance(owner_raw, str) and not self._is_owned_by_media(
                            Path(owner_raw), target
                        ):
                            delete_path(target, trash=self._trash)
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

    def _recover_create(self, steps: Sequence[dict[str, Any]], matched_k: int) -> None:
        """Keep finished creations (< matched_k); drop any unfinished staged temps."""
        for step in steps[matched_k:]:
            staged = step.get("staged")
            if isinstance(staged, str):
                unlink_quietly(Path(staged))
