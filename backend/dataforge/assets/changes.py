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
import sys
import threading
import uuid
from collections.abc import Callable, Iterable, Sequence
from contextlib import ExitStack, contextmanager, suppress
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Literal

from dataforge.assets.change_recovery import (
    protected_staged_paths,
    recover_create,
    recover_replace,
    recover_undo,
    sweep_disk_marks,
)
from dataforge.assets.change_stamps import (
    FALLBACK_STALE_SUFFIX,
    HASH_LIMIT_BYTES,
    NO_HARDLINK_ERRNOS,
    SELECT_COLUMNS,
    TWO_SECOND_NS,
    copy_file_raw,
    copy_new_file_exclusive,
    existing_ancestor,
    is_row_older_than,
    matches_expected,
    matches_half_move,
    move_file_raw,
    norm_key,
    row_folders,
    row_to_dict,
    sha256_file,
    simulate_steps,
    temp_paths_for_payload,
    utc_now,
)
from dataforge.assets.claims import ClaimActivity, ClaimRegistry
from dataforge.assets.companions import CompanionRegistry
from dataforge.assets.rename_journal import RENAME_JOURNAL_NAME
from dataforge.platform.db import Database
from dataforge.platform.files.paths import resolve_path
from dataforge.platform.files.publish import copy_creation_time, publish_replacing, unlink_quietly
from dataforge.platform.files.trash import TrashService, delete_path, restore_from_trash
from dataforge.platform.files.write import publish_new_file, retry_while_locked, write_bytes_atomic

logger = logging.getLogger(__name__)

Direction = Literal["replace", "undo", "create", "delete"]
StepKind = Literal["replace", "create", "write", "move", "copy", "remove", "trash", "restore"]
StepStatus = Literal["planned", "started", "done"]

#: Default lifetime for unresolved ``needs_attention`` rows before automatic pruning.
ATTENTION_EXPIRY_DAYS = 30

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


def os_volume_id(path: Path) -> str | None:
    """Identify the mounted volume holding ``path``, or ``None`` when the drive is missing."""
    anchor = existing_ancestor(path)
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
    digest = sha256_file(path) if (force_hash or st.st_size <= HASH_LIMIT_BYTES) else None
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
        return actual.sha256 == expected.sha256
    if actual.mtime_ns == expected.mtime_ns:
        return True
    return (
        abs(actual.mtime_ns - expected.mtime_ns) <= TWO_SECOND_NS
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


def _move_file_raw(source: Path, target: Path, *, overwrite: bool) -> None:
    move_file_raw(source, target, overwrite=overwrite, publish_fn=publish_new_file)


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
    def trash_service(self) -> TrashService:
        return self._manager.trash

    def record_created_dir(self, directory: Path) -> None:
        """Remember a newly created subdirectory so undo recovery can remove it when empty."""
        resolved = str(resolve_path(directory))
        if resolved not in self._created_dirs:
            self._created_dirs.append(resolved)
            self._persist()

    def _ensure_folder(self, folder: Path) -> None:
        resolved = resolve_path(folder)
        key = norm_key(resolved)
        if any(norm_key(existing) == key for existing in self.folders):
            return
        self.folders.append(resolved)
        self.volumes[str(resolved)] = self._manager._volume_id(resolved) or "unknown"

    def _record_initial(self, path: Path, *, force_hash: bool = False) -> FileStamp:
        self._ensure_folder(path.parent)
        norm = norm_key(path)
        for existing_path, existing_stamp in self._initial.items():
            if norm_key(Path(existing_path)) == norm:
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
        wanted = norm_key(target)
        for step in self._steps:
            if step["status"] == "planned" and step["kind"] == kind:
                step_target = step.get("target")
                if isinstance(step_target, str) and norm_key(Path(step_target)) == wanted:
                    return step
        return None

    def plan_write(self, target: Path, data: bytes | str, *, commit_point: bool = False) -> None:
        """Record a planned ``write`` step before subsequent steps are planned."""
        target = resolve_path(target)
        raw = data.encode("utf-8") if isinstance(data, str) else data
        before_target = self._record_initial(target)
        expected = FileStamp(
            exists=True, size=len(raw), mtime_ns=0, sha256=hashlib.sha256(raw).hexdigest()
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
                    else target.with_name(f"{target.name}{FALLBACK_STALE_SUFFIX}")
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
            else target.with_name(f"{target.name}{FALLBACK_STALE_SUFFIX}")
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

    def create(self, target: Path, staged: Path, *, rollback_on_abort: bool = False) -> None:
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
            if os.name != "nt" and exc.errno in NO_HARDLINK_ERRNOS:
                copy_new_file_exclusive(staged, target)
                unlink_quietly(staged)
            else:
                raise
        step["after_target"] = stamp_file(target).to_dict()
        step["status"] = "done"
        self._persist()

    def write(self, target: Path, data: bytes | str, *, commit_point: bool = False) -> None:
        """Atomically write ``data`` to ``target`` after recording its digest."""
        target = resolve_path(target)
        raw = data.encode("utf-8") if isinstance(data, str) else data
        before_target = self._record_initial(target)
        expected = FileStamp(
            exists=True, size=len(raw), mtime_ns=0, sha256=hashlib.sha256(raw).hexdigest()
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
            copy_file_raw(source, target)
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

    def trash(self, path: Path, *, trasher: Callable[[Path], bool] | None = None) -> bool:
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
        db: Database,
        claims: ClaimRegistry,
        companions: CompanionRegistry,
        trash: TrashService,
        volume_id_of: Callable[[Path], str | None] | None = None,
        on_warning: Callable[[str], None] | None = None,
        attention_expiry_days: int = ATTENTION_EXPIRY_DAYS,
    ) -> None:
        self._db = db
        self._claims = claims
        self._companions_override = companions
        self._trash = trash
        self._volume_id_fn = volume_id_of if volume_id_of is not None else os_volume_id
        self._on_warning = on_warning
        self._attention_expiry_days = attention_expiry_days
        self._recover_lock = threading.Lock()
        self._state_lock = threading.Lock()
        self._active_ids: set[str] = set()
        self._open_row_folders: dict[str, tuple[str, ...]] | None = None
        self._folder_locks: dict[str, threading.Lock] = {}
        self._active_recovery_threads: list[threading.Thread] = []
        self._in_settlement = threading.local()

    @property
    def db(self) -> Database:
        return self._db

    @property
    def claims(self) -> ClaimRegistry:
        return self._claims

    @property
    def companions(self) -> CompanionRegistry:
        return self._companions_override

    @property
    def trash(self) -> TrashService:
        return self._trash

    def _is_active(self, change_id: str) -> bool:
        with self._state_lock:
            return change_id in self._active_ids

    def _active_snapshot(self) -> frozenset[str]:
        with self._state_lock:
            return frozenset(self._active_ids)

    def _folder_lock(self, folder: Path) -> threading.Lock:
        key = norm_key(resolve_path(folder))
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
            {norm_key(resolve_path(folder)): resolve_path(folder) for folder in folders}.items()
        )
        with ExitStack() as stack:
            for _key, folder in unique:
                stack.enter_context(self._folder_lock(folder))
            yield

    def _get_row_by_status(self, change_id: str, status: str) -> dict[str, Any] | None:
        try:
            with self._db.get_connection() as conn:
                row = conn.execute(
                    f"SELECT {SELECT_COLUMNS} FROM file_changes WHERE id = ? AND status = ?",
                    (change_id, status),
                ).fetchone()
        except Exception:
            return None
        return row_to_dict(row) if row is not None else None

    def _volume_id(self, path: Path) -> str | None:
        return self._volume_id_fn(path)

    def _notify_warning(self, message: str) -> None:
        logger.warning("%s", message)
        if self._on_warning is not None:
            try:
                self._on_warning(message)
            except Exception:
                logger.exception("Could not deliver file-change recovery warning")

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
                with self._db.get_connection() as conn:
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
        now = utc_now()
        folder_strings = tuple(str(item) for item in (payload.get("folders") or [str(folder)]))
        with self._db.get_connection() as conn:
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
        with self._db.get_connection() as conn:
            conn.execute(
                "UPDATE file_changes SET payload = ?, updated_at = ? WHERE id = ?",
                (json.dumps(payload), utc_now(), change_id),
            )
            conn.commit()
        if raw_folders:
            folder_strings = tuple(str(item) for item in raw_folders)
            with self._state_lock:
                if self._open_row_folders is not None and change_id in self._open_row_folders:
                    self._open_row_folders[change_id] = folder_strings

    def _delete_row(self, change_id: str) -> None:
        with self._db.get_connection() as conn:
            conn.execute("DELETE FROM file_changes WHERE id = ?", (change_id,))
            conn.commit()
        with self._state_lock:
            if self._open_row_folders is not None:
                self._open_row_folders.pop(change_id, None)

    def _mark_attention(self, change_id: str, warning: str, *, already_notified: bool) -> None:
        with self._db.get_connection() as conn:
            conn.execute(
                """
                UPDATE file_changes
                SET status = 'needs_attention', notified = 1, warning = ?, updated_at = ?
                WHERE id = ?
                """,
                (warning, utc_now(), change_id),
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
            with self._db.get_connection() as conn:
                rows = conn.execute(
                    f"SELECT {SELECT_COLUMNS} FROM file_changes "
                    f"WHERE status IN ({placeholders}) ORDER BY created_at ASC",
                    tuple(statuses),
                ).fetchall()
        except Exception:
            return []

        result = [row_to_dict(row) for row in rows]
        if folder is None:
            return result
        wanted = norm_key(resolve_path(folder))
        matched: list[dict[str, Any]] = []
        for row in result:
            try:
                payload = json.loads(row["payload"])
            except ValueError:
                continue
            folders = payload.get("folders") or [row["folder"]]
            if any(norm_key(Path(item)) == wanted for item in folders):
                matched.append(row)
        return matched

    def _list_open_rows(self, *, folder: Path | None = None) -> list[dict[str, Any]]:
        return self._list_rows_by_status(("open",), folder=folder)

    def list_rows(
        self, *, status: str | None = None, folder: Path | None = None
    ) -> list[dict[str, Any]]:
        """Inspect journal rows (primarily for diagnostics and tests)."""
        with self._db.get_connection() as conn:
            if status is None:
                rows = conn.execute(
                    f"SELECT {SELECT_COLUMNS} FROM file_changes ORDER BY created_at ASC"
                ).fetchall()
            else:
                rows = conn.execute(
                    f"SELECT {SELECT_COLUMNS} FROM file_changes "
                    "WHERE status = ? ORDER BY created_at ASC",
                    (status,),
                ).fetchall()
        dicts = [row_to_dict(row) for row in rows]
        if folder is None:
            return dicts
        wanted = norm_key(resolve_path(folder))
        return [
            row
            for row in dicts
            if any(norm_key(resolve_path(p)) == wanted for p in row_folders(row))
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
            key = norm_key(folder)
            if key not in seen_folders:
                seen_folders.add(key)
                folders.append(folder)

        for folder in folders:
            self.settle_folder(folder)

        with self._claims.claim(resolved_paths, activity, wait_s=wait_s):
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
                    if change._is_clean_for_close():
                        with suppress(Exception):
                            change.close()
                    raise
                else:
                    change.close()
            finally:
                with self._state_lock:
                    self._active_ids.discard(change_id)

    def _sweep_folder(
        self, folder: Path, *, protected_staged: set[str] | None = None
    ) -> tuple[list[Path], Any]:
        return sweep_disk_marks(
            folder,
            companions=self._companions_override,
            claims=self._claims,
            db=self._db,
            protected_staged=protected_staged,
        )

    def sweep(self, folder: Path) -> SweepOutcome:
        """Repair ``folder`` from disk marks alone and close any open journal rows it settled."""
        folder = resolve_path(folder)
        outcome = SweepOutcome()
        if not folder.is_dir():
            return outcome

        initial_open = self._list_open_rows(folder=folder)
        active_now = self._active_snapshot()
        lock_targets: list[Path] = [folder]
        for row in initial_open:
            if row["id"] not in active_now:
                lock_targets.extend(row_folders(row))

        with self._lock_folders(lock_targets):
            open_rows = self._list_open_rows(folder=folder)
            attention_rows = self._list_rows_by_status(("needs_attention",), folder=folder)
            active_ids = self._active_snapshot()
            crashed_rows = [row for row in open_rows if row["id"] not in active_ids]
            active_rows = [row for row in open_rows if row["id"] in active_ids]

            protected = protected_staged_paths([*open_rows, *attention_rows])
            finished, swept = self._sweep_folder(folder, protected_staged=protected)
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
                still_protected = protected_staged_paths(
                    [*active_rows, *unsettled_rows, *attention_rows]
                )
                _, swept_after = self._sweep_folder(folder, protected_staged=still_protected)
                outcome.restored.extend(swept_after.restored)
                outcome.discarded.extend(swept_after.discarded)
                outcome.kept.extend(swept_after.kept)

        return outcome

    def settle_folder(self, folder: Path) -> int:
        """Settle open ``file_changes`` rows touching ``folder``; returns count settled."""
        if getattr(self._in_settlement, "active", False):
            return 0
        folder = resolve_path(folder)
        folder_key = norm_key(folder)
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

    def dismiss_attention(self, change_id: str, *, discard_staged: bool = False) -> bool:
        """Close a ``needs_attention`` row, optionally removing its staged/stale temp files."""
        initial = self._get_row_by_status(change_id, "needs_attention")
        if initial is None:
            return False
        folders = row_folders(initial)
        with self._lock_folders(folders):
            fresh = self._get_row_by_status(change_id, "needs_attention")
            if fresh is None:
                return False
            self._close_attention_locked(fresh, discard_staged=discard_staged)
            return True

    def _close_attention_locked(self, row: dict[str, Any], *, discard_staged: bool) -> None:
        change_id = str(row["id"])
        folders = row_folders(row)
        try:
            payload = json.loads(row["payload"])
        except ValueError:
            payload = {}
        self._delete_row(change_id)
        if not self._volumes_match(payload, row):
            return
        active_ids = self._active_snapshot()
        other_protected_by_folder: dict[Path, set[str]] = {}
        all_other_protected: set[str] = set()
        for folder in folders:
            if not folder.is_dir():
                continue
            live_rows = [
                item for item in self._list_open_rows(folder=folder) if item["id"] in active_ids
            ]
            other_attention = self._list_rows_by_status(("needs_attention",), folder=folder)
            folder_protected = protected_staged_paths([*live_rows, *other_attention])
            other_protected_by_folder[folder] = folder_protected
            all_other_protected |= folder_protected
        temps = temp_paths_for_payload(payload)
        protected_for_sweep: set[str] = set()
        if discard_staged:
            for temp_path in temps:
                key = norm_key(temp_path)
                if key in all_other_protected or self._claims.is_claimed(temp_path):
                    protected_for_sweep.add(key)
                else:
                    unlink_quietly(temp_path)
        else:
            protected_for_sweep = {norm_key(p) for p in temps}
        for folder, folder_protected in other_protected_by_folder.items():
            self._sweep_folder(folder, protected_staged=folder_protected | protected_for_sweep)

    def _volumes_match(self, payload: dict[str, Any], row: dict[str, Any]) -> bool:
        recorded_volumes: dict[str, str] = dict(payload.get("volumes") or {})
        if not recorded_volumes:
            recorded_volumes[str(row["folder"])] = str(row["volume_id"])
        for folder_str, recorded_vol in recorded_volumes.items():
            actual_vol = self._volume_id(Path(folder_str))
            if actual_vol is None:
                return False
            if recorded_vol != "unknown" and actual_vol != recorded_vol:
                return False
        return True

    def _prune_attention_rows(self) -> None:
        """Close ``needs_attention`` rows whose temps are gone or older than expiry."""
        for row in self._list_rows_by_status(("needs_attention",)):
            change_id = str(row["id"])
            folders = row_folders(row)
            with self._lock_folders(folders):
                fresh = self._get_row_by_status(change_id, "needs_attention")
                if fresh is None:
                    continue
                try:
                    payload = json.loads(fresh["payload"])
                except ValueError:
                    payload = {}
                if not self._volumes_match(payload, fresh):
                    continue
                temps = temp_paths_for_payload(payload)
                expired = is_row_older_than(str(fresh["updated_at"]), self._attention_expiry_days)
                if expired:
                    self._close_attention_locked(fresh, discard_staged=True)
                elif temps and not any(path.exists() for path in temps):
                    self._close_attention_locked(fresh, discard_staged=False)

    def recover(self, *, wait: bool = False) -> list[threading.Thread]:
        """Recover open rows (one thread per volume) and prune stale ``needs_attention`` rows."""
        self._ensure_open_row_folders(force=True)
        active_ids = self._active_snapshot()
        open_rows = [row for row in self._list_open_rows() if row["id"] not in active_ids]

        threads: list[threading.Thread] = []
        if open_rows:
            by_volume: dict[str, list[dict[str, Any]]] = {}
            for row in open_rows:
                by_volume.setdefault(str(row["volume_id"]), []).append(row)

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

        self._prune_attention_rows()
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

    def _recover_row(self, row: dict[str, Any], *, already_swept: bool) -> str:
        change_id = str(row["id"])
        if self._is_active(change_id):
            return "active"
        with self._lock_folders(row_folders(row)):
            return self._recover_row_locked(row, already_swept=already_swept)

    def _recover_row_locked(self, row: dict[str, Any], *, already_swept: bool) -> str:
        change_id = str(row["id"])
        if self._is_active(change_id):
            return "active"
        fresh = self._get_row_by_status(change_id, "open")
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

        for folder_str, recorded_vol in recorded_volumes.items():
            actual_vol = self._volume_id(Path(folder_str))
            if actual_vol is None:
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

        if not already_swept:
            active_ids = self._active_snapshot()
            protected = protected_staged_paths([row])
            for folder in folders:
                if folder.is_dir():
                    live_rows = [
                        item
                        for item in self._list_open_rows(folder=folder)
                        if item["id"] in active_ids
                    ]
                    attention_rows = self._list_rows_by_status(("needs_attention",), folder=folder)
                    folder_protected = protected | protected_staged_paths(
                        [*live_rows, *attention_rows]
                    )
                    self._sweep_folder(folder, protected_staged=folder_protected)

        if not steps:
            if any((folder / RENAME_JOURNAL_NAME).exists() for folder in folders):
                return "unrecognized"
            for folder in folders:
                if folder.is_dir():
                    self._sweep_folder(folder)
            self._delete_row(change_id)
            return "settled"

        completed = 0
        for step in steps:
            if step.get("status") == "done":
                completed += 1
            else:
                break

        candidates: list[int] = [len(steps)]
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
            expected, paths, cross_vol, optional_staged = simulate_steps(
                initial, steps[:k], stamp_cls=FileStamp
            )
            if matches_expected(
                expected,
                paths,
                cross_vol,
                optional_staged,
                stamp_file_fn=stamp_file,
                stamps_match_fn=stamps_match,
            ):
                matched_k = k
                break
        if matched_k is None and matches_half_move(
            initial,
            steps,
            completed,
            stamp_cls=FileStamp,
            stamp_file_fn=stamp_file,
            stamps_match_fn=stamps_match,
        ):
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

        created_dirs = [str(item) for item in (payload.get("created_dirs") or ())]
        if direction == "undo":
            recover_undo(
                steps,
                matched_k,
                half_move=half_move,
                created_dirs=created_dirs,
                write_bytes_fn=write_bytes_atomic,
                delete_path_fn=lambda p: delete_path(p, trash=self._trash),
                move_file_fn=_move_file_raw,
            )
        elif direction == "replace":
            recover_replace(
                steps,
                matched_k,
                stamp_cls=FileStamp,
                stamp_file_fn=stamp_file,
                stamps_match_fn=stamps_match,
                companions=self._companions_override,
                write_bytes_fn=write_bytes_atomic,
                delete_path_fn=lambda p: delete_path(p, trash=self._trash),
                restore_from_trash_fn=lambda p: restore_from_trash(p, trash=self._trash),
            )
        elif direction == "create":
            recover_create(steps, matched_k)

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
                self._sweep_folder(
                    folder,
                    protected_staged=protected_staged_paths([*live_rows, *attention_rows]),
                )
