"""Pure stamping, step-simulation, and low-level file helpers for ``assets/changes.py``."""

from __future__ import annotations

import errno
import hashlib
import json
import logging
import os
import shutil
from collections.abc import Callable, Mapping, Sequence
from contextlib import suppress
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, Protocol

from dataforge.assets.constants import (
    EDIT_SIDECAR_SUFFIX,
    EDIT_STALE_SUFFIX,
    EDIT_TEMP_SUFFIX,
)
from dataforge.platform.files.publish import publish_replacing, unlink_quietly
from dataforge.platform.files.write import publish_new_file, retry_while_locked

logger = logging.getLogger(__name__)

#: Files up to this size carry a SHA-256 content digest alongside size and mtime.
HASH_LIMIT_BYTES = 64 * 1024 * 1024
HASH_CHUNK_BYTES = 64 * 1024
#: FAT32 and similar filesystems round mtimes to 2-second boundaries.
TWO_SECOND_NS = 2_000_000_000
FALLBACK_STALE_SUFFIX = ".change-stale"
#: Errnos returned by ``os.link`` on POSIX filesystems without hard links (exFAT, SMB, etc.).
NO_HARDLINK_ERRNOS: frozenset[int] = frozenset(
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

ROW_COLUMNS = (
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
SELECT_COLUMNS = ", ".join(ROW_COLUMNS)


class StampProtocol(Protocol):
    @property
    def exists(self) -> bool: ...
    @property
    def size(self) -> int: ...
    @property
    def mtime_ns(self) -> int: ...
    @property
    def sha256(self) -> str | None: ...


class StampFactory[S: StampProtocol](Protocol):
    def __call__(
        self,
        exists: bool,
        size: int = 0,
        mtime_ns: int = 0,
        sha256: str | None = None,
    ) -> S: ...

    def from_dict(self, raw: dict[str, Any]) -> S: ...


def row_to_dict(row: tuple[Any, ...]) -> dict[str, Any]:
    return dict(zip(ROW_COLUMNS, row, strict=True))


def utc_now() -> str:
    return datetime.now(tz=UTC).isoformat()


def norm_key(path: Path) -> str:
    return os.path.normcase(str(path))


def existing_ancestor(path: Path) -> Path | None:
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


def sha256_file(path: Path) -> str | None:
    digest = hashlib.sha256()
    try:
        with path.open("rb") as handle:
            while chunk := handle.read(HASH_CHUNK_BYTES):
                digest.update(chunk)
    except OSError:
        return None
    return digest.hexdigest()


def row_folders(row: Mapping[str, Any]) -> list[Path]:
    try:
        payload = json.loads(str(row["payload"]))
        raw_folders = payload.get("folders") or [row["folder"]]
    except ValueError:
        raw_folders = [row["folder"]]
    return [Path(item) for item in raw_folders]


def temp_paths_for_payload(payload: Mapping[str, Any]) -> list[Path]:
    """Return unique recorded staged/stale temp paths referenced by a change payload."""
    seen: set[str] = set()
    paths: list[Path] = []
    for step in payload.get("steps") or ():
        for field_name in ("staged", "stale"):
            raw = step.get(field_name)
            if not isinstance(raw, str):
                continue
            path = Path(raw)
            key = norm_key(path)
            if key not in seen:
                seen.add(key)
                paths.append(path)
    return paths


def is_row_older_than(updated_at: str, expiry_days: int) -> bool:
    """Return True when ``updated_at`` is strictly older than ``expiry_days`` days."""
    try:
        parsed = datetime.fromisoformat(updated_at)
    except ValueError:
        return False
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return datetime.now(tz=UTC) - parsed > timedelta(days=expiry_days)


def copy_new_file_exclusive(source: Path, target: Path) -> None:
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


def copy_file_raw(source: Path, target: Path) -> None:
    try:
        retry_while_locked(lambda: shutil.copy2(source, target))
    except OSError:
        unlink_quietly(target)
        raise


def move_file_raw(
    source: Path,
    target: Path,
    *,
    overwrite: bool,
    publish_fn: Callable[[Path, Path], bool] = publish_new_file,
) -> None:
    if not overwrite and target.exists():
        raise FileExistsError(errno.EEXIST, os.strerror(errno.EEXIST), str(target))
    try:
        if overwrite:
            retry_while_locked(lambda: os.replace(source, target))
        else:
            if not publish_fn(source, target):
                raise FileExistsError(errno.EEXIST, os.strerror(errno.EEXIST), str(target))
            # On POSIX publish_new_file links source to target without removing source.
            if os.name != "nt":
                retry_while_locked(source.unlink)
        return
    except OSError as exc:
        if exc.errno == errno.EXDEV:
            pass
        elif os.name != "nt" and not overwrite and exc.errno in NO_HARDLINK_ERRNOS:
            # Filesystems without hard links (exFAT, some SMB shares): exclusive copy then unlink.
            copy_new_file_exclusive(source, target)
            retry_while_locked(source.unlink)
            return
        else:
            raise
    # Cross-drive move: copy, verify size, then remove source.
    try:
        if overwrite:
            retry_while_locked(lambda: shutil.copy2(source, target))
        else:
            copy_new_file_exclusive(source, target)
        retry_while_locked(source.unlink)
    except OSError:
        unlink_quietly(target)
        raise


def finish_pending_edit_publishes(folder: Path, *, is_busy: Callable[[Path], bool]) -> list[Path]:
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


def simulate_steps[S: StampProtocol](
    initial: dict[str, S],
    steps: Sequence[dict[str, Any]],
    *,
    stamp_cls: StampFactory[S],
) -> tuple[dict[str, S], dict[str, Path], dict[str, bool], dict[str, S]]:
    """Simulate disk state after applying ``steps`` onto ``initial``."""
    state: dict[str, S] = {}
    paths: dict[str, Path] = {}
    for raw_path, stamp in initial.items():
        path_obj = Path(raw_path)
        key = norm_key(path_obj)
        state[key] = stamp
        paths[key] = path_obj
    cross_vol_paths: dict[str, bool] = {}
    optional_staged: dict[str, S] = {}
    for step in steps:
        kind = step["kind"]
        cross = bool(step.get("cross_volume", False))
        src = step.get("source")
        dst = step.get("target")
        staged = step.get("staged")
        after_dst = (
            stamp_cls.from_dict(step["after_target"])
            if isinstance(step.get("after_target"), dict)
            else None
        )
        staged_stamp = (
            stamp_cls.from_dict(step["staged_stamp"])
            if isinstance(step.get("staged_stamp"), dict)
            else None
        )
        if kind == "move" and isinstance(src, str) and isinstance(dst, str):
            src_path = Path(src)
            dst_path = Path(dst)
            src_key = norm_key(src_path)
            dst_key = norm_key(dst_path)
            touch = bool(step.get("touch_mtime", False))
            if after_dst is not None:
                carried = after_dst
            else:
                src_stamp = state.get(src_key, stamp_cls(False))
                carried = (
                    stamp_cls(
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
                state[src_key] = stamp_cls(exists=False)
            optional_staged.pop(src_key, None)
            optional_staged.pop(dst_key, None)
            if cross or (touch and after_dst is None):
                cross_vol_paths[dst_key] = True
        elif kind == "copy" and isinstance(src, str) and isinstance(dst, str):
            src_key = norm_key(Path(src))
            dst_path = Path(dst)
            dst_key = norm_key(dst_path)
            touch = bool(step.get("touch_mtime", False))
            if after_dst is not None:
                carried = after_dst
            else:
                src_stamp = state.get(src_key, stamp_cls(False))
                carried = (
                    stamp_cls(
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
            dst_key = norm_key(dst_path)
            landed = after_dst if after_dst is not None else staged_stamp
            if landed is not None:
                paths[dst_key] = dst_path
                state[dst_key] = landed
            optional_staged.pop(dst_key, None)
            if isinstance(staged, str):
                staged_path = Path(staged)
                staged_key = norm_key(staged_path)
                paths[staged_key] = staged_path
                state[staged_key] = stamp_cls(exists=False)
                if kind == "create" and staged_stamp is not None:
                    optional_staged[staged_key] = staged_stamp
                else:
                    optional_staged.pop(staged_key, None)
        elif kind == "write" and isinstance(dst, str):
            dst_path = Path(dst)
            dst_key = norm_key(dst_path)
            landed = after_dst if after_dst is not None else staged_stamp
            if landed is not None:
                paths[dst_key] = dst_path
                state[dst_key] = landed
                if after_dst is None and landed.mtime_ns == 0 and landed.sha256 is not None:
                    cross_vol_paths[dst_key] = True
            optional_staged.pop(dst_key, None)
        elif kind in {"remove", "trash"} and isinstance(dst, str):
            dst_path = Path(dst)
            dst_key = norm_key(dst_path)
            paths[dst_key] = dst_path
            state[dst_key] = stamp_cls(exists=False)
            optional_staged.pop(dst_key, None)
        elif kind == "restore" and isinstance(dst, str):
            dst_path = Path(dst)
            dst_key = norm_key(dst_path)
            paths[dst_key] = dst_path
            if after_dst is not None:
                state[dst_key] = after_dst
            else:
                state[dst_key] = stamp_cls(exists=True, size=-1, mtime_ns=0)
            optional_staged.pop(dst_key, None)
    return state, paths, cross_vol_paths, optional_staged


def matches_expected[S: StampProtocol](
    expected: dict[str, S],
    paths: Mapping[str, Path],
    cross_vol_paths: dict[str, bool],
    optional_staged: Mapping[str, S] | None = None,
    *,
    stamp_file_fn: Callable[..., S],
    stamps_match_fn: Callable[..., bool],
) -> bool:
    for key, stamp in expected.items():
        cross = cross_vol_paths.get(key, False)
        actual = stamp_file_fn(paths[key], force_hash=cross)
        if stamps_match_fn(actual, stamp, cross_volume=cross):
            continue
        alt = optional_staged.get(key) if optional_staged is not None else None
        if alt is not None and stamps_match_fn(actual, alt, cross_volume=cross):
            continue
        return False
    return True


def matches_half_move[S: StampProtocol](
    initial: dict[str, S],
    steps: Sequence[dict[str, Any]],
    completed: int,
    *,
    stamp_cls: StampFactory[S],
    stamp_file_fn: Callable[..., S],
    stamps_match_fn: Callable[..., bool],
) -> bool:
    """True if a move left both ``source`` and ``target`` with ``source``'s stamp before unlink."""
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
    expected, paths, cross_vol, optional_staged = simulate_steps(
        initial, steps[:completed], stamp_cls=stamp_cls
    )
    src_key = norm_key(Path(src))
    dst_path = Path(dst)
    dst_key = norm_key(dst_path)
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
    return matches_expected(
        expected,
        paths,
        cross_vol,
        optional_staged,
        stamp_file_fn=stamp_file_fn,
        stamps_match_fn=stamps_match_fn,
    )
