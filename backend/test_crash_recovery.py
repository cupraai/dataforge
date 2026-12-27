"""Crash-recovery safety-net tests across all 23 DataForge file writers (T0.4).

For each writer, a discovery run records every filesystem mutation touching the watched folder(s)
between staging and finish. Each intermediate cut is then replayed in an isolated child process
that terminates abruptly with ``os._exit(99)`` (skipping ``finally`` cleanup and rollback), after
which today's restart/recovery path runs and the folder is asserted to be either fully old or fully
new with no stray files.

Failures present in today's unchanged production code are explicitly recorded in
``KNOWN_CRASH_FAILURES`` (not treated as targets). Any new unrecorded crash failure fails the
suite, and any recorded failure that starts passing also fails so it is removed as Waves 2-3 land.
"""

from __future__ import annotations

from testing_fixtures import isolate_test_database

if __name__ != "__main__":
    isolate_test_database()

import hashlib
import io
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import unittest
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from unittest.mock import patch

import httpx
from PIL import Image

CRASH_EXIT_CODE = 99

#: All 23 writers mandated by plan.md section 6 (T0.4).
ALL_WRITERS: tuple[str, ...] = (
    "image_edit",
    "video_edit",
    "audio_edit",
    "revert",
    "strip_metadata",
    "batch_rename",
    "single_rename",
    "move",
    "copy",
    "import",
    "delete",
    "restore",
    "candidate_staging",
    "candidate_accept",
    "comfy_generation",
    "caption_save",
    "caption_undo",
    "split_video",
    "watermark",
    "gif_conversion",
    "export",
    "compatible_copy",
    "project_save",
)


@dataclass(frozen=True)
class KnownCrashFailure:
    """Documents a crash-recovery gap present in today's code before Wave 2/3."""

    kind: str
    task: str
    reason: str


#: Real crash-recovery gaps present in today's unchanged code at Gate 0.
#: Never treat these as targets: Wave 2/3 tasks clear entries as writers move onto Changes,
#: until this dict is empty at Gate 3/Wave 5 (plan.md section 8).
KNOWN_CRASH_FAILURES: dict[tuple[str, str], KnownCrashFailure] = {
    # Image edit (T2.4 pilot)
    ("image_edit", "copy2:photo.png.bak-tmp#1"): KnownCrashFailure(
        "stray_files", "T2.4", "No startup sweep removes stray .bak-tmp."
    ),
    ("image_edit", "replace:photo.png.bak#1"): KnownCrashFailure(
        "partial_state", "T2.4", "Unreferenced .bak kept on restart without an edit record."
    ),
    ("image_edit", "render:photo.png.edit-tmp#1"): KnownCrashFailure(
        "stray_files", "T2.4", "No startup sweep cleans direct-edit .edit-tmp or unused .bak."
    ),
    ("image_edit", "write:.write-tmp#1"): KnownCrashFailure(
        "stray_files", "T2.4", "No startup sweep cleans stray .write-*.tmp or .edit-tmp."
    ),
    ("image_edit", "replace:photo.png.edit.json#1"): KnownCrashFailure(
        "stray_files",
        "T2.4",
        "Restart does not run sweep_edit_temp_files to finish a recorded direct-edit publish.",
    ),
    # Video edit (T3.7)
    ("video_edit", "copy2:clip.mp4.bak-tmp#1"): KnownCrashFailure(
        "stray_files", "T3.7", "No startup sweep removes stray .bak-tmp."
    ),
    ("video_edit", "replace:clip.mp4.bak#1"): KnownCrashFailure(
        "partial_state", "T3.7", "Unreferenced .bak kept on restart without an edit record."
    ),
    ("video_edit", "ffmpeg:clip.mp4.edit-tmp#1"): KnownCrashFailure(
        "stray_files", "T3.7", "No startup sweep cleans direct video-edit .edit-tmp."
    ),
    ("video_edit", "write:.write-tmp#1"): KnownCrashFailure(
        "stray_files", "T3.7", "No startup sweep cleans stray .write-*.tmp or .edit-tmp."
    ),
    ("video_edit", "replace:clip.mp4.edit.json#1"): KnownCrashFailure(
        "stray_files",
        "T3.7",
        "Restart does not run sweep_edit_temp_files to finish a recorded video-edit publish.",
    ),
    # Audio edit (T3.7)
    ("audio_edit", "copy2:tone.wav.bak-tmp#1"): KnownCrashFailure(
        "stray_files", "T3.7", "No startup sweep removes stray .bak-tmp."
    ),
    ("audio_edit", "replace:tone.wav.bak#1"): KnownCrashFailure(
        "partial_state", "T3.7", "Unreferenced .bak kept on restart without an edit record."
    ),
    ("audio_edit", "ffmpeg:tone.wav.edit-tmp#1"): KnownCrashFailure(
        "stray_files", "T3.7", "No startup sweep cleans direct audio-edit .edit-tmp."
    ),
    ("audio_edit", "write:.write-tmp#1"): KnownCrashFailure(
        "stray_files", "T3.7", "No startup sweep cleans stray .write-*.tmp or .edit-tmp."
    ),
    ("audio_edit", "replace:tone.wav.edit.json#1"): KnownCrashFailure(
        "stray_files",
        "T3.7",
        "Restart does not run sweep_edit_temp_files to finish a recorded audio-edit publish.",
    ),
    # Revert (T2.4 pilot)
    ("revert", "copy2:photo.png.edit-tmp#1"): KnownCrashFailure(
        "stray_files", "T2.4", "No startup sweep cleans revert .edit-tmp."
    ),
    ("revert", "replace:photo.png#1"): KnownCrashFailure(
        "partial_state", "T2.4", "Live file reverted while .bak and .edit.json remain."
    ),
    ("revert", "unlink:photo.png.bak#1"): KnownCrashFailure(
        "partial_state", "T2.4", "Backup removed while .edit.json remains."
    ),
    # Strip metadata (T3.7; cuts 1, 2, and 4 already recover via sweep_strip_leftovers)
    ("strip_metadata", "write:.write-tmp#1"): KnownCrashFailure(
        "stray_files", "T3.7", "sweep_strip_leftovers does not sweep stray .write-*.tmp."
    ),
    # Batch rename (T3.5; all 10 rename/journal cuts recover via restore_interrupted_rename)
    ("batch_rename", "write:.write-tmp#1"): KnownCrashFailure(
        "stray_files", "T3.5", "restore_interrupted_rename does not sweep journal .write-*.tmp."
    ),
    ("batch_rename", "write:.write-tmp#2"): KnownCrashFailure(
        "stray_files", "T3.5", "Phase-2 journal .write-*.tmp remains after pass-1 rollback."
    ),
    # Single rename (T3.5)
    ("single_rename", "rename:gamma.png#1"): KnownCrashFailure(
        "partial_state", "T3.5", "Media renamed before sidecars; no journaled rollback."
    ),
    ("single_rename", "rename:gamma.txt#1"): KnownCrashFailure(
        "partial_state", "T3.5", "Media and caption renamed before issue sidecar."
    ),
    # Move (T3.5)
    ("move", "replace:dst/.transfer-backup#1"): KnownCrashFailure(
        "stray_files", "T3.5", "Destination parked in .transfer-backup-* with no startup rollback."
    ),
    ("move", "replace:dst/photo.png#1"): KnownCrashFailure(
        "stray_files", "T3.5", "Media moved while caption remains in source and backup stays."
    ),
    ("move", "replace:dst/.transfer-backup#2"): KnownCrashFailure(
        "stray_files", "T3.5", "Destination caption parked in .transfer-backup-* mid-move."
    ),
    ("move", "replace:dst/photo.txt#1"): KnownCrashFailure(
        "stray_files", "T3.5", "Files moved while .transfer-backup-* copies remain."
    ),
    ("move", "unlink:dst/.transfer-backup#1"): KnownCrashFailure(
        "stray_files", "T3.5", "One .transfer-backup-* leftover remains after crash."
    ),
    # Copy (T3.5)
    ("copy", "replace:dst/.transfer-backup#1"): KnownCrashFailure(
        "stray_files", "T3.5", "Destination parked in .transfer-backup-* with no startup rollback."
    ),
    ("copy", "copy2:dst/photo.png#1"): KnownCrashFailure(
        "stray_files", "T3.5", "Media copied before caption while .transfer-backup-* remains."
    ),
    ("copy", "replace:dst/.transfer-backup#2"): KnownCrashFailure(
        "stray_files", "T3.5", "Destination caption parked in .transfer-backup-* mid-copy."
    ),
    ("copy", "copy2:dst/photo.txt#1"): KnownCrashFailure(
        "stray_files", "T3.5", "Files copied while .transfer-backup-* copies remain."
    ),
    ("copy", "unlink:dst/.transfer-backup#1"): KnownCrashFailure(
        "stray_files", "T3.5", "One .transfer-backup-* leftover remains after crash."
    ),
    # Import (T3.5)
    ("import", "stage:.import-tmp#1"): KnownCrashFailure(
        "stray_files", "T3.5", "No startup sweep removes stray .import-*.tmp."
    ),
    ("import", "replace:photo.png#1"): KnownCrashFailure(
        "partial_state",
        "T3.5",
        "Media overwritten before old edit state cleared and caption added.",
    ),
    ("import", "unlink:photo.png.bak#1"): KnownCrashFailure(
        "partial_state", "T3.5", "Old .bak deleted while .edit.json remains and caption missing."
    ),
    ("import", "unlink:photo.png.edit.json#1"): KnownCrashFailure(
        "partial_state", "T3.5", "First imported file landed before second file in batch."
    ),
    ("import", "stage:.import-tmp#2"): KnownCrashFailure(
        "stray_files", "T3.5", "Second file .import-*.tmp left behind after crash."
    ),
    # Delete (T3.5; plan.md 3.2 notes delete stops where it was and reports leftovers)
    ("delete", "replace:out:photo.png#1"): KnownCrashFailure(
        "partial_state", "T3.5", "Media trashed before caption and issue sidecars."
    ),
    ("delete", "replace:out:photo.txt#1"): KnownCrashFailure(
        "partial_state", "T3.5", "Media and caption trashed before issue sidecar."
    ),
    # Restore (T3.5)
    ("restore", "replace:photo.png#1"): KnownCrashFailure(
        "partial_state", "T3.5", "Media restored from trash before caption and issue sidecars."
    ),
    ("restore", "replace:photo.txt#1"): KnownCrashFailure(
        "partial_state", "T3.5", "Media and caption restored before issue sidecar."
    ),
    # Candidate staging (T3.6)
    ("candidate_staging", "download:staging/photo.png.comfy-tmp#1"): KnownCrashFailure(
        "stray_files", "T3.6", "comfy_run has no startup recovery hook to sweep .comfy-tmp."
    ),
    ("candidate_staging", "replace:staging/photo.png#1"): KnownCrashFailure(
        "partial_state", "T3.6", "Candidate staged without its .comfy.json metadata sidecar."
    ),
    ("candidate_staging", "write:staging/.write-tmp#1"): KnownCrashFailure(
        "stray_files", "T3.6", "Stray .write-*.tmp left in staging/ without .comfy.json."
    ),
    # Candidate accept (T3.6)
    ("candidate_accept", "copy2:photo.png.comfy-tmp#1"): KnownCrashFailure(
        "stray_files", "T3.6", "No startup sweep cleans candidate-accept .comfy-tmp."
    ),
    ("candidate_accept", "replace:photo.png#1"): KnownCrashFailure(
        "partial_state",
        "T3.6",
        "Candidate published before edit state, source, and staging cleanup.",
    ),
    ("candidate_accept", "unlink:photo.jpg.bak#1"): KnownCrashFailure(
        "partial_state", "T3.6", "Edit backup removed before .edit.json, findings, and source."
    ),
    ("candidate_accept", "unlink:photo.jpg.edit.json#1"): KnownCrashFailure(
        "partial_state", "T3.6", "Edit record removed before quality/issue/source/staging cleanup."
    ),
    ("candidate_accept", "unlink:photo.jpg.quality.json#1"): KnownCrashFailure(
        "partial_state",
        "T3.6",
        "Quality sidecar removed before issue migration and source removal.",
    ),
    ("candidate_accept", "replace:photo.png.issue.json#1"): KnownCrashFailure(
        "partial_state", "T3.6", "Issue sidecar migrated before old source and staging removal."
    ),
    ("candidate_accept", "unlink:photo.jpg#1"): KnownCrashFailure(
        "partial_state", "T3.6", "Old source removed while staged candidate files remain."
    ),
    ("candidate_accept", "unlink:staging/photo.png#1"): KnownCrashFailure(
        "partial_state", "T3.6", "Staged candidate removed while staging .comfy.json remains."
    ),
    # ComfyUI generation (T3.6)
    ("comfy_generation", "download:.generate-tmp#1"): KnownCrashFailure(
        "stray_files", "T3.6", "comfy_run has no startup sweep for .generate-*.tmp."
    ),
    ("comfy_generation", "publish:gen_0001.png#1"): KnownCrashFailure(
        "partial_state", "T3.6", "Generated image published before its prompt caption was written."
    ),
    ("comfy_generation", "write:.write-tmp#1"): KnownCrashFailure(
        "stray_files", "T3.6", "Stray .write-*.tmp left while caption was not yet published."
    ),
    # Caption save (T3.6)
    ("caption_save", "write:.write-tmp#1"): KnownCrashFailure(
        "stray_files", "T3.6", "No startup sweep removes stray caption .write-*.tmp."
    ),
    ("caption_save", "replace:photo.txt#1"): KnownCrashFailure(
        "partial_state", "T3.6", "Caption updated before resolve_issue deleted .issue.json."
    ),
    # Caption undo (T3.6)
    ("caption_undo", "write:.write-tmp#1"): KnownCrashFailure(
        "stray_files", "T3.6", "No startup sweep removes stray undo .write-*.tmp."
    ),
    ("caption_undo", "replace:alpha.txt#1"): KnownCrashFailure(
        "partial_state", "T3.6", "First caption restored before second caption in batch undo."
    ),
    ("caption_undo", "write:.write-tmp#2"): KnownCrashFailure(
        "stray_files", "T3.6", "Stray .write-*.tmp left during second caption restore."
    ),
    # Split video (T3.7; cuts 1 and 2 already recover via recover_split_video_folder)
    ("split_video", "unlink:clips/clip_001.mp4#1"): KnownCrashFailure(
        "partial_state", "T3.7", "Previous clip deleted before new split clips were published."
    ),
    ("split_video", "replace:clips/clip_001.mp4#1"): KnownCrashFailure(
        "partial_state",
        "T3.7",
        "First new clip published before second clip; remaining temp dropped.",
    ),
    # GIF conversion (T3.7)
    ("gif_conversion", "ffmpeg:loop.mp4.edit-tmp#1"): KnownCrashFailure(
        "stray_files", "T3.7", "Direct GIF conversion has no startup sweep for .edit-tmp."
    ),
    # Timeline export (T3.8)
    ("export", "ffmpeg:proj.mp4.export-tmp#1"): KnownCrashFailure(
        "stray_files", "T3.8", "No startup sweep removes stray .export-tmp."
    ),
    ("export", "write:.write-tmp#1"): KnownCrashFailure(
        "stray_files", "T3.8", "Stray .write-*.tmp and .export-tmp left on disk."
    ),
    ("export", "replace:proj.mp4.video-project.json#1"): KnownCrashFailure(
        "stray_files", "T3.8", "Export snapshot written before caption and MP4 published."
    ),
    ("export", "copy2:.write-tmp#1"): KnownCrashFailure(
        "stray_files", "T3.8", "Stray caption .write-*.tmp and .export-tmp left on disk."
    ),
    ("export", "publish:proj.txt#1"): KnownCrashFailure(
        "stray_files", "T3.8", "Snapshot and caption written before MP4 published."
    ),
    # Compatible copy (T3.8)
    ("compatible_copy", "ffmpeg:clip-h264.mp4.compat-tmp#1"): KnownCrashFailure(
        "stray_files", "T3.8", "No startup sweep removes stray .compat-tmp."
    ),
    # Project save (T3.8)
    ("project_save", "write:.write-tmp#1"): KnownCrashFailure(
        "stray_files", "T3.8", "No startup sweep removes stray project-save .write-*.tmp."
    ),
}

if os.name != "nt":
    # POSIX publish_new_file uses os.link + unlink, adding intermediate stray-temp cuts.
    KNOWN_CRASH_FAILURES.update(
        {
            ("comfy_generation", "publish:gen_0001.png#1"): KnownCrashFailure(
                "stray_files",
                "T3.6",
                "Hardlinked .generate-*.tmp not yet unlinked; caption missing.",
            ),
            ("comfy_generation", "unlink:.generate-tmp#1"): KnownCrashFailure(
                "partial_state",
                "T3.6",
                "Generated image published before prompt caption written.",
            ),
            ("export", "unlink:.write-tmp#1"): KnownCrashFailure(
                "stray_files", "T3.8", "Snapshot and caption written before MP4 published."
            ),
            ("export", "publish:proj.mp4#1"): KnownCrashFailure(
                "stray_files", "T3.8", "Hardlinked .export-tmp not yet unlinked after publish."
            ),
            ("compatible_copy", "publish:clip-h264.mp4#1"): KnownCrashFailure(
                "stray_files", "T3.8", "Hardlinked .compat-tmp not yet unlinked after publish."
            ),
        }
    )


def _normalize_temp_name(name: str) -> str:
    if name.startswith(".write-") and name.endswith(".tmp"):
        return ".write-tmp"
    if name.startswith(".import-") and name.endswith(".tmp"):
        return ".import-tmp"
    if name.startswith(".generate-") and name.endswith(".tmp"):
        return ".generate-tmp"
    if name.startswith(".transfer-backup-"):
        return ".transfer-backup"
    return name


def _normalize_rel_path(rel_posix: str) -> str:
    parts = rel_posix.split("/")
    parts[-1] = _normalize_temp_name(parts[-1])
    return "/".join(parts)


def _rel_if_watched(path_like: Any, watched_roots: dict[str, Path]) -> str | None:
    if not isinstance(path_like, (str, os.PathLike)):
        return None
    try:
        candidate = Path(os.fspath(path_like)).resolve(strict=False)
    except OSError, ValueError:
        return None
    for label, root in watched_roots.items():
        try:
            rel = candidate.relative_to(root)
        except ValueError:
            continue
        rel_posix = rel.as_posix()
        if rel_posix == ".":
            return None
        prefix = f"{label}/" if len(watched_roots) > 1 else ""
        return f"{prefix}{_normalize_rel_path(rel_posix)}"
    return None


def _normalized_json_bytes(path: Path) -> bytes:
    """Normalize volatile timestamps/ids in JSON sidecars before hashing."""
    raw = path.read_bytes().replace(b"\r\n", b"\n")
    data = json.loads(raw.decode("utf-8-sig"))
    name = path.name.lower()
    if name.endswith(".edit.json") and isinstance(data, dict):
        published = data.get("published")
        if isinstance(published, dict):
            published["modified_us"] = "<modified-us>"
            if isinstance(published.get("size"), int) and published["size"] > 0:
                published["size"] = "<rendered-size>"
    elif name.endswith(".comfy.json") and isinstance(data, dict):
        if "created_at" in data:
            data["created_at"] = "<timestamp>"
        if "prompt_id" in data:
            data["prompt_id"] = "<prompt-id>"
    elif name.endswith(".video-project.json") and isinstance(data, dict):
        for key in ("created_at", "updated_at"):
            if key in data:
                data[key] = "<timestamp>"
        for source in data.get("sources") or ():
            if isinstance(source, dict) and "modified_us" in source:
                source["modified_us"] = "<modified-us>"
    return (json.dumps(data, indent=2, sort_keys=True) + "\n").encode("utf-8")


@dataclass(frozen=True)
class FileFingerprint:
    sha256: str
    size: int
    is_mp4: bool
    mp4_valid: bool = False


def _is_valid_mp4_bytes(raw: bytes) -> bool:
    """Verify non-truncated ISO BMFF top-level box framing with both ftyp and moov atoms."""
    total = len(raw)
    if total < 16:
        return False
    offset = 0
    seen_boxes: set[bytes] = set()
    while offset < total:
        if total - offset < 8:
            return False
        box_size, box_type = struct.unpack_from(">I4s", raw, offset)
        if box_size == 1:
            if total - offset < 16:
                return False
            (box_size,) = struct.unpack_from(">Q", raw, offset + 8)
            if box_size < 16:
                return False
        elif box_size == 0:
            box_size = total - offset
        elif box_size < 8:
            return False
        if offset + box_size > total:
            return False
        seen_boxes.add(box_type)
        offset += box_size
    return offset == total and b"ftyp" in seen_boxes and b"moov" in seen_boxes


def _fingerprint_file(path: Path) -> FileFingerprint:
    raw = path.read_bytes()
    name = path.name.lower()
    if name.endswith((".edit.json", ".comfy.json", ".video-project.json")):
        try:
            hashed = _normalized_json_bytes(path)
        except ValueError, UnicodeDecodeError:
            hashed = raw
    else:
        hashed = raw
    is_mp4 = name.endswith(".mp4")
    return FileFingerprint(
        sha256=hashlib.sha256(hashed).hexdigest(),
        size=len(raw),
        is_mp4=is_mp4,
        mp4_valid=_is_valid_mp4_bytes(raw) if is_mp4 else False,
    )


def capture_state(roots: dict[str, Path]) -> dict[str, FileFingerprint]:
    """Snapshot every regular file under each watched root as relative POSIX paths."""
    state: dict[str, FileFingerprint] = {}
    multi = len(roots) > 1
    for label, root in sorted(roots.items()):
        if not root.exists():
            continue
        for entry in sorted(root.rglob("*"), key=lambda p: p.relative_to(root).as_posix()):
            if not entry.is_file():
                continue
            rel = entry.relative_to(root).as_posix()
            key = f"{label}/{rel}" if multi else rel
            state[key] = _fingerprint_file(entry)
    return state


def _states_match(
    actual: dict[str, FileFingerprint],
    expected: dict[str, FileFingerprint],
    *,
    allow_mp4_reencode_variance: bool,
    old_state: dict[str, FileFingerprint] | None = None,
) -> tuple[bool, str]:
    actual_keys = set(actual)
    expected_keys = set(expected)
    if actual_keys != expected_keys:
        extra = sorted(actual_keys - expected_keys)
        missing = sorted(expected_keys - actual_keys)
        parts: list[str] = []
        if extra:
            parts.append(f"extra={extra}")
        if missing:
            parts.append(f"missing={missing}")
        return False, ", ".join(parts)

    mismatched: list[str] = []
    for key in sorted(expected):
        got = actual[key]
        want = expected[key]
        if got.sha256 == want.sha256:
            continue
        if (
            allow_mp4_reencode_variance
            and got.is_mp4
            and want.is_mp4
            and got.mp4_valid
            and want.mp4_valid
        ):
            # Allow tiny x264 multithread bitstream drift on newly encoded MP4s only.
            old_fp = None if old_state is None else old_state.get(key)
            size_delta = abs(got.size - want.size)
            max_delta = max(2048, int(want.size * 0.15))
            if (old_fp is None or got.sha256 != old_fp.sha256) and size_delta <= max_delta:
                continue
        mismatched.append(key)
    if mismatched:
        return False, f"content_mismatch={mismatched}"
    return True, "ok"


def _describe_failure(
    actual: dict[str, FileFingerprint],
    old_state: dict[str, FileFingerprint],
    new_state: dict[str, FileFingerprint],
) -> tuple[str, str]:
    """Classify why ``actual`` is neither ``old_state`` nor ``new_state``."""
    old_ok, old_diff = _states_match(actual, old_state, allow_mp4_reencode_variance=False)
    if old_ok:
        return "ok", "matches old"
    new_ok, new_diff = _states_match(
        actual, new_state, allow_mp4_reencode_variance=True, old_state=old_state
    )
    if new_ok:
        return "ok", "matches new"

    actual_keys = set(actual)
    known_keys = set(old_state) | set(new_state)
    stray = sorted(actual_keys - known_keys)
    if stray:
        return "stray_files", f"stray={stray}; vs_old=({old_diff}); vs_new=({new_diff})"
    return "partial_state", f"vs_old=({old_diff}); vs_new=({new_diff})"


# ---------------------------------------------------------------------------
# Isolated disk-backed fake trash (for delete and restore without real Recycle Bin)
# ---------------------------------------------------------------------------


class _IsolatedTrash:
    """Directory-backed trash preserving real filesystem moves without touching OS trash."""

    def __init__(self, trash_dir: Path) -> None:
        self.trash_dir = trash_dir
        self.files_dir = trash_dir / "files"
        self.manifest_path = trash_dir / "manifest.json"

    def _load(self) -> list[dict[str, str]]:
        if not self.manifest_path.is_file():
            return []
        return json.loads(self.manifest_path.read_text(encoding="utf-8"))

    def _save(self, entries: list[dict[str, str]]) -> None:
        self.trash_dir.mkdir(parents=True, exist_ok=True)
        self.manifest_path.write_text(json.dumps(entries, indent=2), encoding="utf-8")

    def send(self, path: Path) -> bool:
        self.files_dir.mkdir(parents=True, exist_ok=True)
        entries = self._load()
        slot = f"{len(entries) + 1:04d}_{path.name}"
        stored = self.files_dir / slot
        os.replace(path, stored)
        entries.append(
            {"original": os.path.normcase(str(path.resolve(strict=False))), "slot": slot}
        )
        self._save(entries)
        return True

    def restore(self, original: Path) -> bool:
        wanted = os.path.normcase(str(original.resolve(strict=False)))
        entries = self._load()
        for index in range(len(entries) - 1, -1, -1):
            if entries[index]["original"] != wanted:
                continue
            stored = self.files_dir / entries[index]["slot"]
            if not stored.is_file():
                continue
            if original.exists():
                raise FileExistsError(f"{original.name} already exists")
            os.replace(stored, original)
            entries.pop(index)
            self._save(entries)
            return True
        return False


# ---------------------------------------------------------------------------
# Filesystem mutation tracer + crash injector (runs inside the child worker)
# ---------------------------------------------------------------------------


class _MutationTracer:
    """Intercepts filesystem mutations inside ``watched_roots`` and kills at ``crash_at``."""

    def __init__(
        self,
        watched_roots: dict[str, Path],
        *,
        crash_at: int | None,
        log_path: Path | None,
    ) -> None:
        self._roots = {k: v.resolve() for k, v in watched_roots.items()}
        self._crash_at = crash_at
        self._log_path = log_path
        self._depth = 0
        self._step = 0
        self._temp_fds: dict[int, str] = {}
        self.steps: list[str] = []

    def _record(self, label: str) -> None:
        self._step += 1
        self.steps.append(label)
        if self._log_path is not None:
            self._log_path.write_text(json.dumps(self.steps, indent=2), encoding="utf-8")
        if self._crash_at is not None and self._step == self._crash_at:
            os._exit(CRASH_EXIT_CODE)

    def _rel(self, path_like: Any) -> str | None:
        return _rel_if_watched(path_like, self._roots)

    def install(self, stack: ExitStack, *, writer: str) -> None:
        orig_replace = os.replace
        orig_rename = os.rename
        orig_link = os.link
        orig_unlink = os.unlink
        orig_copy2 = shutil.copy2
        orig_copyfileobj = shutil.copyfileobj
        orig_mkstemp = tempfile.mkstemp
        orig_write_bytes = Path.write_bytes
        orig_write_text = Path.write_text
        orig_image_save = Image.Image.save

        def wrapped_mkstemp(*args: Any, **kwargs: Any) -> tuple[int, str]:
            fd, name = orig_mkstemp(*args, **kwargs)
            self._temp_fds[fd] = name
            return fd, name

        def wrapped_replace(src: Any, dst: Any, *args: Any, **kwargs: Any) -> None:
            if self._depth > 0:
                return orig_replace(src, dst, *args, **kwargs)
            self._depth += 1
            try:
                orig_replace(src, dst, *args, **kwargs)
            finally:
                self._depth -= 1
            rel_dst = self._rel(dst)
            rel_src = self._rel(src)
            if rel_dst is not None or rel_src is not None:
                target = rel_dst if rel_dst is not None else f"out:{rel_src}"
                self._record(f"replace:{target}")

        def _is_temp_source(path_like: Any) -> bool:
            if not isinstance(path_like, (str, os.PathLike)):
                return False
            name = Path(os.fspath(path_like)).name
            return name.endswith((".tmp", ".export-tmp", ".compat-tmp"))

        def wrapped_rename(src: Any, dst: Any, *args: Any, **kwargs: Any) -> None:
            if self._depth > 0:
                return orig_rename(src, dst, *args, **kwargs)
            self._depth += 1
            try:
                orig_rename(src, dst, *args, **kwargs)
            finally:
                self._depth -= 1
            rel_dst = self._rel(dst)
            rel_src = self._rel(src)
            if rel_dst is not None or rel_src is not None:
                target = rel_dst if rel_dst is not None else f"out:{rel_src}"
                op = "publish" if _is_temp_source(src) else "rename"
                self._record(f"{op}:{target}")

        def wrapped_link(src: Any, dst: Any, *args: Any, **kwargs: Any) -> None:
            if self._depth > 0:
                return orig_link(src, dst, *args, **kwargs)
            self._depth += 1
            try:
                orig_link(src, dst, *args, **kwargs)
            finally:
                self._depth -= 1
            rel_dst = self._rel(dst)
            if rel_dst is not None:
                self._record(f"publish:{rel_dst}")

        def wrapped_unlink(path: Any, *args: Any, **kwargs: Any) -> None:
            if self._depth > 0:
                return orig_unlink(path, *args, **kwargs)
            existed = False
            rel = self._rel(path)
            if rel is not None:
                try:
                    existed = os.path.lexists(path)
                except OSError:
                    existed = False
            self._depth += 1
            try:
                orig_unlink(path, *args, **kwargs)
            finally:
                self._depth -= 1
            if rel is not None and existed:
                self._record(f"unlink:{rel}")

        def wrapped_copy2(src: Any, dst: Any, *args: Any, **kwargs: Any) -> Any:
            if self._depth > 0:
                return orig_copy2(src, dst, *args, **kwargs)
            self._depth += 1
            try:
                result = orig_copy2(src, dst, *args, **kwargs)
            finally:
                self._depth -= 1
            rel_dst = self._rel(result) or self._rel(dst)
            if rel_dst is not None:
                self._record(f"copy2:{rel_dst}")
            return result

        def wrapped_copyfileobj(fsrc: Any, fdst: Any, *args: Any, **kwargs: Any) -> None:
            if self._depth > 0:
                return orig_copyfileobj(fsrc, fdst, *args, **kwargs)
            self._depth += 1
            try:
                orig_copyfileobj(fsrc, fdst, *args, **kwargs)
            finally:
                self._depth -= 1
            name = getattr(fdst, "name", None)
            if isinstance(name, int):
                name = self._temp_fds.get(name)
            rel = self._rel(name) if isinstance(name, (str, os.PathLike)) else None
            if rel is not None:
                if hasattr(fdst, "flush"):
                    fdst.flush()
                self._record(f"stage:{rel}")

        def wrapped_write_bytes(path_obj: Path, data: Any) -> int:
            if self._depth > 0:
                return orig_write_bytes(path_obj, data)
            self._depth += 1
            try:
                written = orig_write_bytes(path_obj, data)
            finally:
                self._depth -= 1
            rel = self._rel(path_obj)
            if rel is not None:
                self._record(f"write:{rel}")
            return written

        def wrapped_write_text(path_obj: Path, data: str, *args: Any, **kwargs: Any) -> int:
            if self._depth > 0:
                return orig_write_text(path_obj, data, *args, **kwargs)
            self._depth += 1
            try:
                written = orig_write_text(path_obj, data, *args, **kwargs)
            finally:
                self._depth -= 1
            rel = self._rel(path_obj)
            if rel is not None:
                self._record(f"write:{rel}")
            return written

        def wrapped_image_save(img: Image.Image, fp: Any, *args: Any, **kwargs: Any) -> None:
            if self._depth > 0:
                return orig_image_save(img, fp, *args, **kwargs)
            self._depth += 1
            try:
                orig_image_save(img, fp, *args, **kwargs)
            finally:
                self._depth -= 1
            rel = self._rel(fp)
            if rel is not None:
                self._record(f"render:{rel}")

        stack.enter_context(patch.object(tempfile, "mkstemp", wrapped_mkstemp))
        stack.enter_context(patch.object(os, "replace", wrapped_replace))
        stack.enter_context(patch.object(os, "rename", wrapped_rename))
        stack.enter_context(patch.object(os, "link", wrapped_link))
        stack.enter_context(patch.object(os, "unlink", wrapped_unlink))
        stack.enter_context(patch.object(os, "remove", wrapped_unlink))
        stack.enter_context(patch.object(shutil, "copy2", wrapped_copy2))
        stack.enter_context(patch.object(shutil, "copyfileobj", wrapped_copyfileobj))
        stack.enter_context(patch.object(Path, "write_bytes", wrapped_write_bytes))
        stack.enter_context(patch.object(Path, "write_text", wrapped_write_text))
        stack.enter_context(patch.object(Image.Image, "save", wrapped_image_save))

        ffmpeg_modules: dict[str, tuple[str, ...]] = {
            "video_edit": ("dataforge.platform.ffmpeg.run", "dataforge.modules.editing.video"),
            "audio_edit": ("dataforge.platform.ffmpeg.run", "dataforge.modules.editing.audio"),
            "gif_conversion": (
                "dataforge.platform.ffmpeg.run",
                "dataforge.modules.editing.animation_to_mp4",
            ),
            "export": ("dataforge.platform.ffmpeg.run", "dataforge.modules.timeline.export"),
            "compatible_copy": (
                "dataforge.platform.ffmpeg.run",
                "dataforge.modules.timeline.compatible_copy",
            ),
            "split_video": (
                "dataforge.platform.ffmpeg.run",
                "dataforge.modules.editing.operations.split_video",
            ),
            "watermark": (
                "dataforge.platform.ffmpeg.run",
                "dataforge.modules.editing.operations.watermark",
            ),
            "strip_metadata": (
                "dataforge.platform.ffmpeg.run",
                "dataforge.modules.editing.operations.strip_metadata",
            ),
        }
        if writer in ffmpeg_modules:
            from dataforge.platform.ffmpeg import run as ffmpeg_run

            orig_run_ffmpeg = ffmpeg_run.run_ffmpeg

            def wrapped_run_ffmpeg(command: Any, *args: Any, **kwargs: Any) -> Any:
                if self._depth > 0:
                    return orig_run_ffmpeg(command, *args, **kwargs)
                self._depth += 1
                try:
                    result = orig_run_ffmpeg(command, *args, **kwargs)
                finally:
                    self._depth -= 1
                if command:
                    rel = self._rel(command[-1])
                    if rel is not None:
                        self._record(f"ffmpeg:{rel}")
                return result

            for mod_name in ffmpeg_modules[writer]:
                mod = __import__(mod_name, fromlist=["run_ffmpeg"])
                if hasattr(mod, "run_ffmpeg"):
                    stack.enter_context(patch.object(mod, "run_ffmpeg", wrapped_run_ffmpeg))

        if writer in {"candidate_staging", "comfy_generation"}:
            from dataforge.platform.comfy import client as comfy_client

            orig_download_view_to = comfy_client.download_view_to

            def wrapped_download_view_to(
                client_obj: Any, ref: Any, destination: Path, *args: Any, **kwargs: Any
            ) -> Any:
                if self._depth > 0:
                    return orig_download_view_to(client_obj, ref, destination, *args, **kwargs)
                self._depth += 1
                try:
                    result = orig_download_view_to(client_obj, ref, destination, *args, **kwargs)
                finally:
                    self._depth -= 1
                rel = self._rel(destination)
                if rel is not None:
                    self._record(f"download:{rel}")
                return result

            for mod_name in (
                "dataforge.platform.comfy.client",
                "dataforge.modules.generation.operations.process",
                "dataforge.modules.generation.generator",
            ):
                mod = __import__(mod_name, fromlist=["download_view_to"])
                if hasattr(mod, "download_view_to"):
                    stack.enter_context(
                        patch.object(mod, "download_view_to", wrapped_download_view_to)
                    )


# ---------------------------------------------------------------------------
# Mock ComfyUI + fixture helpers for child worker and parent
# ---------------------------------------------------------------------------

_COMFY_GEN_PRESET = {
    "1": {
        "class_type": "CLIPTextEncode",
        "inputs": {"text": "default prompt"},
        "_meta": {"title": "DataForge Prompt"},
    },
    "2": {
        "class_type": "SaveImage",
        "inputs": {"filename_prefix": "DataForge/gen", "images": ["1", 0]},
        "_meta": {"title": "DataForge Output"},
    },
}

_COMFY_EDIT_PRESET = {
    "1": {
        "class_type": "LoadImage",
        "inputs": {"image": "input.png", "upload": "image"},
        "_meta": {"title": "DataForge Input"},
    },
    "2": {
        "class_type": "SaveImage",
        "inputs": {"filename_prefix": "DataForge/out", "images": ["1", 0]},
        "_meta": {"title": "DataForge Output"},
    },
}


def _comfy_mock_factory() -> Callable[[float], httpx.Client]:
    from testing_fixtures import make_png_bytes, mock_comfy_client

    output_png = make_png_bytes(64, 48)
    counter = [0]

    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/upload/image":
            return httpx.Response(
                200, json={"name": "in.png", "subfolder": "dataforge", "type": "input"}
            )
        if path == "/prompt":
            counter[0] += 1
            return httpx.Response(200, json={"prompt_id": f"crash-prompt-{counter[0]}"})
        if path.startswith("/history/"):
            pid = path.removeprefix("/history/")
            return httpx.Response(
                200,
                json={
                    pid: {
                        "status": {"status_str": "success", "completed": True},
                        "outputs": {
                            "2": {
                                "images": [
                                    {"filename": "out.png", "subfolder": "", "type": "output"}
                                ]
                            }
                        },
                    }
                },
            )
        if path == "/view":
            return httpx.Response(200, content=output_png, headers={"content-type": "image/png"})
        if path == "/queue":
            return httpx.Response(200, json={"queue_running": [], "queue_pending": []})
        return httpx.Response(404, json={"error": path})

    def factory(_timeout: float) -> httpx.Client:
        return mock_comfy_client(handler)

    return factory


def _setup_writer_fixture(
    writer: str, work_dir: Path, fixtures: dict[str, str]
) -> tuple[dict[str, Path], dict[str, Any]]:
    """Create the initial on-disk and DB state for one writer before tracing begins."""
    from testing_fixtures import (
        make_png_bytes,
        write_edit_backup,
        write_edit_spec,
        write_gif,
        write_issue_sidecar,
        write_jpeg,
        write_media,
        write_txt_caption,
        write_wav,
    )

    dataset = work_dir / "dataset"
    dataset.mkdir(parents=True, exist_ok=True)
    watched: dict[str, Path] = {"dataset": dataset}
    meta: dict[str, Any] = {}

    if writer == "image_edit":
        media = write_media(dataset, "photo.png", width=64, height=48)
        write_txt_caption(media, "Initial image caption.")
    elif writer == "video_edit":
        media = dataset / "clip.mp4"
        media.write_bytes(Path(fixtures["video_short"]).read_bytes())
        write_txt_caption(media, "Initial video caption.")
    elif writer == "audio_edit":
        media = write_wav(dataset, "tone.wav", seconds=0.6)
        write_txt_caption(media, "Initial audio caption.")
    elif writer == "revert":
        from dataforge.modules.editing.wire import ImageEditSpec

        media = write_media(dataset, "photo.png", width=64, height=48)
        write_edit_backup(media, make_png_bytes(32, 24))
        write_edit_spec(media, ImageEditSpec(mirror_h=True))
        write_txt_caption(media, "Caption stays intact.")
    elif writer == "strip_metadata":
        from dataforge.modules.editing.wire import ImageEditSpec

        media = write_media(
            dataset, "photo.png", width=64, height=48, text_chunks={"comment": "strip me"}
        )
        write_edit_backup(media, make_png_bytes(64, 48))
        write_edit_spec(media, ImageEditSpec(mirror_h=True))
        write_txt_caption(media, "Caption stays intact.")
    elif writer == "batch_rename":
        alpha = write_media(dataset, "alpha.png", width=32, height=24)
        write_txt_caption(alpha, "Alpha caption.")
        beta = write_media(dataset, "beta.png", width=48, height=32)
        write_txt_caption(beta, "Beta caption.")
        os.utime(alpha, ns=(1_700_000_000_000_000_000, 1_700_000_000_000_000_000))
        os.utime(beta, ns=(1_700_000_100_000_000_000, 1_700_000_100_000_000_000))
    elif writer == "single_rename":
        alpha = write_media(dataset, "alpha.png", width=32, height=24)
        write_txt_caption(alpha, "Alpha caption.")
        write_issue_sidecar(alpha, "Check lighting.")
    elif writer in {"move", "copy"}:
        dst = work_dir / "destination"
        dst.mkdir(parents=True, exist_ok=True)
        watched = {"src": dataset, "dst": dst}
        src_media = write_media(dataset, "photo.png", width=64, height=48)
        write_txt_caption(src_media, "Source caption.")
        dst_media = write_media(dst, "photo.png", width=32, height=24)
        write_txt_caption(dst_media, "Destination caption.")
    elif writer == "import":
        from dataforge.modules.editing.wire import ImageEditSpec

        media = write_media(dataset, "photo.png", width=32, height=24)
        write_edit_backup(media, make_png_bytes(32, 24))
        write_edit_spec(media, ImageEditSpec(mirror_h=True))
        write_txt_caption(media, "Old caption.")
    elif writer == "delete":
        media = write_media(dataset, "photo.png", width=32, height=24)
        write_txt_caption(media, "Delete caption.")
        write_issue_sidecar(media, "Delete issue.")
        meta["trash_dir"] = str(work_dir / "trash")
    elif writer == "restore":
        trash = _IsolatedTrash(work_dir / "trash")
        media = write_media(dataset, "photo.png", width=32, height=24)
        cap = write_txt_caption(media, "Restore caption.")
        issue = write_issue_sidecar(media, "Restore issue.")
        for path in (media, cap, issue):
            trash.send(path)
        meta["trash_dir"] = str(work_dir / "trash")
    elif writer == "candidate_staging":
        media = write_media(dataset, "photo.png", width=64, height=48)
        write_txt_caption(media, "Source caption.")
        workflows = work_dir / "workflows"
        workflows.mkdir(parents=True, exist_ok=True)
        (workflows / "crash_edit.json").write_text(json.dumps(_COMFY_EDIT_PRESET), encoding="utf-8")
        meta["workflows_dir"] = str(workflows)
    elif writer == "candidate_accept":
        from dataforge.modules.editing.wire import ImageEditSpec

        media = write_jpeg(dataset, "photo.jpg", width=64, height=48, color=(20, 40, 60))
        write_edit_backup(media)
        write_edit_spec(media, ImageEditSpec(mirror_h=True))
        write_txt_caption(media, "Accepted caption.")
        write_issue_sidecar(media, "Keep this issue.")
        (dataset / "photo.jpg.quality.json").write_text(
            json.dumps({"findings": [{"check": "dark", "severity": "warning", "message": "Dark"}]}),
            encoding="utf-8",
        )
        staging = dataset / "staging"
        staging.mkdir(parents=True, exist_ok=True)
        write_media(staging, "photo.png", width=64, height=48)
        (staging / "photo.png.comfy.json").write_text(
            json.dumps(
                {
                    "source_name": "photo.jpg",
                    "preset": "crash_edit",
                    "prompt_id": "p-1",
                    "created_at": "2026-01-01T00:00:00Z",
                }
            ),
            encoding="utf-8",
        )
    elif writer == "comfy_generation":
        workflows = work_dir / "workflows"
        workflows.mkdir(parents=True, exist_ok=True)
        (workflows / "crash_gen.json").write_text(json.dumps(_COMFY_GEN_PRESET), encoding="utf-8")
        meta["workflows_dir"] = str(workflows)
    elif writer == "caption_save":
        media = write_media(dataset, "photo.png", width=32, height=24)
        write_txt_caption(media, "Original caption.")
        write_issue_sidecar(media, "Fix wording.")
    elif writer == "caption_undo":
        from dataforge.engine.manager import job_manager
        from testing_fixtures import wait_for_job

        alpha = write_media(dataset, "alpha.png", width=32, height=24)
        write_txt_caption(alpha, "Original alpha.")
        beta = write_media(dataset, "beta.png", width=32, height=24)
        write_txt_caption(beta, "Original beta.")
        job = job_manager.queue_job(
            "replace_captions",
            dataset,
            mode="append",
            replacement=" [edited]",
            backup=False,
        )
        wait_for_job(job.id)
        meta["undo_job_id"] = job.id
    elif writer == "split_video":
        media = dataset / "clip.mp4"
        media.write_bytes(Path(fixtures["video_long"]).read_bytes())
        clips_dir = dataset / "clips"
        clips_dir.mkdir(parents=True, exist_ok=True)
        (clips_dir / "clip_001.mp4").write_bytes(Path(fixtures["video_short"]).read_bytes())
    elif writer == "watermark":
        from dataforge.modules.editing.operations.watermark import save_watermark_image

        write_media(dataset, "photo.png", width=64, height=48)
        save_watermark_image(io.BytesIO(make_png_bytes(16, 16)))
    elif writer == "gif_conversion":
        write_gif(dataset, "loop.gif", frames=4, width=64, height=48, duration_ms=100)
    elif writer == "export":
        from dataforge.modules.timeline.project import new_project_for_video
        from dataforge.modules.timeline.wire import VideoProjectExportSettings

        media = dataset / "clip.mp4"
        media.write_bytes(Path(fixtures["video_short"]).read_bytes())
        write_txt_caption(media, "Exported caption.")
        project = new_project_for_video(media)
        project = project.model_copy(
            update={
                "name": "proj",
                "export": VideoProjectExportSettings(copy_caption=True),
            }
        )
        meta["project_json"] = project.model_dump_json()
    elif writer == "compatible_copy":
        media = dataset / "clip.mp4"
        media.write_bytes(Path(fixtures["video_short"]).read_bytes())
    elif writer == "project_save":
        from dataforge.modules.timeline.project import new_project_for_video, save_project

        media = dataset / "clip.mp4"
        media.write_bytes(Path(fixtures["video_short"]).read_bytes())
        project = new_project_for_video(media).model_copy(update={"name": "draft"})
        draft_path, saved = save_project(dataset, None, None, project)
        meta["draft_path"] = str(draft_path)
        meta["project_json"] = saved.model_dump_json()
    else:
        raise ValueError(f"Unknown writer: {writer}")

    return watched, meta


def _execute_writer(writer: str, watched: dict[str, Path], meta: dict[str, Any]) -> None:
    """Invoke the actual production writer under test inside the child process."""
    dataset = watched.get("dataset") or watched["src"]

    if writer == "image_edit":
        from dataforge.modules.editing.image import apply_image_edit
        from dataforge.modules.editing.wire import ImageEditSpec

        apply_image_edit(dataset / "photo.png", ImageEditSpec(mirror_h=True))
    elif writer == "video_edit":
        from dataforge.modules.editing.video import apply_video_edit
        from dataforge.modules.editing.wire import VideoEditSpec

        apply_video_edit(dataset / "clip.mp4", VideoEditSpec(trim_end=0.3))
    elif writer == "audio_edit":
        from dataforge.modules.editing.audio import apply_audio_edit
        from dataforge.modules.editing.wire import AudioEditSpec

        apply_audio_edit(dataset / "tone.wav", AudioEditSpec(trim_end=0.3))
    elif writer == "revert":
        from dataforge.modules.editing.image import revert_image_edit

        revert_image_edit(dataset / "photo.png")
    elif writer == "strip_metadata":
        from dataforge.engine.manager import job_manager
        from testing_fixtures import wait_for_job

        job = job_manager.queue_job("strip_metadata", dataset)
        wait_for_job(job.id, timeout=20.0)
    elif writer == "batch_rename":
        from dataforge.engine.manager import job_manager
        from testing_fixtures import wait_for_job

        job = job_manager.queue_job("batch_rename", dataset, stem="shot", start_number=1)
        wait_for_job(job.id, timeout=20.0)
    elif writer == "single_rename":
        from dataforge.assets.rename import rename_media_file

        rename_media_file(dataset / "alpha.png", "gamma")
    elif writer == "move":
        from dataforge.assets.transfer import transfer_media_with_sidecars

        transfer_media_with_sidecars(
            dataset / "photo.png", watched["dst"], mode="move", overwrite=True
        )
    elif writer == "copy":
        from dataforge.assets.transfer import transfer_media_with_sidecars

        transfer_media_with_sidecars(
            dataset / "photo.png", watched["dst"], mode="copy", overwrite=True
        )
    elif writer == "import":
        from dataforge.assets.importing import import_uploaded_files
        from testing_fixtures import make_png_bytes

        import_uploaded_files(
            dataset,
            [
                ("photo.png", io.BytesIO(make_png_bytes(48, 36))),
                ("photo.txt", io.BytesIO(b"Imported caption.\n")),
            ],
            overwrite=True,
        )
    elif writer == "delete":
        from dataforge.assets.delete import delete_media_with_sidecars

        delete_media_with_sidecars(dataset / "photo.png")
    elif writer == "restore":
        from dataforge.assets.delete import restore_media_with_sidecars

        restore_media_with_sidecars(
            dataset / "photo.png",
            [dataset / "photo.txt", dataset / "photo.png.issue.json"],
        )
    elif writer == "candidate_staging":
        from dataforge.engine.manager import job_manager
        from testing_fixtures import wait_for_job

        job = job_manager.queue_job("comfy_run", dataset, preset="crash_edit")
        wait_for_job(job.id, timeout=20.0)
    elif writer == "candidate_accept":
        from dataforge.modules.generation.candidates import accept_candidate

        accept_candidate(dataset / "photo.jpg", discard_edit=True)
    elif writer == "comfy_generation":
        from dataforge.engine.manager import job_manager
        from testing_fixtures import wait_for_job

        job = job_manager.queue_job(
            "comfy_run",
            dataset,
            preset="crash_gen",
            count=1,
            name_prefix="gen",
            prompt_text="Golden mountain lake.",
            caption_from_prompt=True,
        )
        wait_for_job(job.id, timeout=20.0)
    elif writer == "caption_save":
        from dataforge.modules.captions.files import read_caption, save_caption

        media = dataset / "photo.png"
        rev = read_caption(media).revision
        save_caption(media, "Updated caption.", base_revision=rev, resolve_issue=True)
    elif writer == "caption_undo":
        from dataforge.engine.manager import job_manager

        job_manager.undo_job(str(meta["undo_job_id"]))
    elif writer == "split_video":
        from dataforge.engine.manager import job_manager
        from testing_fixtures import wait_for_job

        job = job_manager.queue_job(
            "split_video",
            dataset,
            mode="interval",
            interval_seconds=0.75,
            shortest_seconds=0.5,
        )
        wait_for_job(job.id, timeout=20.0)
    elif writer == "watermark":
        from dataforge.engine.manager import job_manager
        from testing_fixtures import wait_for_job

        job = job_manager.queue_job(
            "watermark",
            dataset,
            text_enabled=False,
            image_enabled=True,
        )
        wait_for_job(job.id, timeout=20.0)
    elif writer == "gif_conversion":
        from dataforge.modules.editing.animation_to_mp4 import convert_animation_to_mp4

        convert_animation_to_mp4(dataset / "loop.gif")
    elif writer == "export":
        from dataforge.modules.timeline.export import export_manager
        from dataforge.modules.timeline.wire import VideoProject

        project = VideoProject.model_validate_json(meta["project_json"])
        state = export_manager.start(dataset, project, None)
        deadline = time.monotonic() + 20.0
        while time.monotonic() < deadline:
            current = next(
                (item for item in export_manager.list_exports(dataset) if item.id == state.id),
                None,
            )
            if current is not None and current.status != "running":
                break
            time.sleep(0.05)
    elif writer == "compatible_copy":
        from dataforge.modules.timeline.compatible_copy import make_compatible_copy
        from dataforge.platform.ffmpeg.binary import ffmpeg_path

        executable = ffmpeg_path()
        assert executable is not None
        make_compatible_copy(executable, dataset / "clip.mp4")
    elif writer == "project_save":
        from dataforge.modules.timeline.project import save_project
        from dataforge.modules.timeline.wire import VideoProject

        project = VideoProject.model_validate_json(meta["project_json"]).model_copy(
            update={"name": "draft_v2"}
        )
        save_project(dataset, Path(meta["draft_path"]), project.revision, project)
    else:
        raise ValueError(f"Unknown writer: {writer}")


def _run_worker_cli(config_path: Path) -> int:
    """Child process entrypoint: prepares fixture, traces mutations, optionally hard-kills."""
    config = json.loads(config_path.read_text(encoding="utf-8"))
    work_dir = Path(config["work_dir"])
    data_dir = work_dir / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    db_path = data_dir / "crash.db"

    os.environ["DATAFORGE_DISABLE_DOTENV"] = "1"
    os.environ["DATAFORGE_DISABLE_TRASH"] = "1"
    os.environ["DATAFORGE_DATA_DIR"] = str(data_dir)
    os.environ["DATAFORGE_DB_PATH"] = str(db_path)
    os.environ["DATAFORGE_THUMBNAIL_CACHE"] = str(data_dir / "thumbnails")

    from dataforge.app.context import initialize_database
    from testing_fixtures import _refuse_real_requests

    _refuse_real_requests()
    initialize_database()

    writer: str = config["writer"]
    crash_at: int | None = config.get("crash_at")
    fixtures: dict[str, str] = config["fixtures"]
    steps_path = Path(config["steps_path"])
    old_path = Path(config["old_state_path"])
    new_path = Path(config["new_state_path"])

    watched, meta = _setup_writer_fixture(writer, work_dir, fixtures)

    if config.get("record_states"):
        old_state = capture_state(watched)
        old_path.write_text(
            json.dumps({k: v.__dict__ for k, v in old_state.items()}, indent=2),
            encoding="utf-8",
        )

    with ExitStack() as stack:
        if "workflows_dir" in meta:
            stack.enter_context(
                patch.dict(os.environ, {"COMFY_WORKFLOWS_DIR": meta["workflows_dir"]})
            )
        if writer in {"candidate_staging", "comfy_generation"}:
            factory = _comfy_mock_factory()
            stack.enter_context(patch("dataforge.platform.comfy.client.open_comfy_client", factory))
            stack.enter_context(
                patch("dataforge.modules.generation.operations.process.open_comfy_client", factory)
            )
            stack.enter_context(
                patch("dataforge.modules.generation.operations.generate.open_comfy_client", factory)
            )
        if writer in {"delete", "restore"}:
            trash = _IsolatedTrash(Path(meta["trash_dir"]))
            stack.enter_context(patch("dataforge.platform.files.trash._send_to_trash", trash.send))
            stack.enter_context(
                patch("dataforge.platform.files.trash.restore_from_trash", trash.restore)
            )
            stack.enter_context(patch("dataforge.assets.delete.restore_from_trash", trash.restore))

        tracer = _MutationTracer(watched, crash_at=crash_at, log_path=steps_path)
        tracer.install(stack, writer=writer)
        _execute_writer(writer, watched, meta)

    if config.get("record_states"):
        new_state = capture_state(watched)
        new_path.write_text(
            json.dumps({k: v.__dict__ for k, v in new_state.items()}, indent=2),
            encoding="utf-8",
        )

    from dataforge.platform.db import close_all_connections
    from testing_fixtures import refused_requests

    close_all_connections()
    if refused_requests:
        print(f"Real HTTP request attempted: {refused_requests}", file=sys.stderr)
        return 98
    return 0


def _restart_and_recover_in_process(
    work_dir: Path, watched: dict[str, Path]
) -> dict[str, FileFingerprint]:
    """Runs today's server startup recovery + folder open against a crashed child's DB/folder."""
    from dataforge.app.context import initialize_database
    from dataforge.engine.manager import job_manager
    from dataforge.library import fingerprint as folder_fingerprint
    from dataforge.library import listing as media_listing
    from dataforge.library import watch as folder_watch
    from dataforge.library.contents import build_folder_response
    from dataforge.platform.db import close_all_connections
    from testing_fixtures import refused_requests

    data_dir = work_dir / "data"
    db_path = data_dir / "crash.db"
    env = {
        "DATAFORGE_DATA_DIR": str(data_dir),
        "DATAFORGE_DB_PATH": str(db_path),
        "DATAFORGE_THUMBNAIL_CACHE": str(data_dir / "thumbnails"),
    }
    with patch.dict(os.environ, env):
        close_all_connections()
        with job_manager._lock:
            job_manager._jobs.clear()
            job_manager._queues.clear()
            job_manager._active_worker.clear()
            job_manager._cancel_flags.clear()
        folder_watch.clear_watches_for_tests()
        folder_fingerprint.clear_remembered_signatures_for_tests()
        media_listing.clear_folder_summary_cache_for_tests()
        try:
            initialize_database()
            job_manager.initialize()
            for folder in watched.values():
                if folder.is_dir():
                    build_folder_response(folder, remember_last=False)
            recovered = capture_state(watched)
        finally:
            with job_manager._lock:
                job_manager._jobs.clear()
                job_manager._queues.clear()
                job_manager._active_worker.clear()
                job_manager._cancel_flags.clear()
            folder_watch.clear_watches_for_tests()
            folder_fingerprint.clear_remembered_signatures_for_tests()
            media_listing.clear_folder_summary_cache_for_tests()
            close_all_connections()
    # Re-bind the parent process's test DB once patch exits.
    initialize_database()
    if refused_requests:
        raise AssertionError(f"Real HTTP request attempted during recovery: {refused_requests}")
    return recovered


def _load_state(path: Path) -> dict[str, FileFingerprint]:
    raw = json.loads(path.read_text(encoding="utf-8"))
    return {k: FileFingerprint(**v) for k, v in raw.items()}


def _watched_map(writer: str, work_dir: Path) -> dict[str, Path]:
    if writer in {"move", "copy"}:
        return {"src": work_dir / "dataset", "dst": work_dir / "destination"}
    return {"dataset": work_dir / "dataset"}


def _spawn(mode: str, config_path: Path) -> subprocess.CompletedProcess[str]:
    backend_dir = Path(__file__).resolve().parent
    return subprocess.run(
        [sys.executable, str(Path(__file__).resolve()), mode, str(config_path)],
        cwd=str(backend_dir),
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )


def _ensure_video_fixtures(root: Path) -> dict[str, str]:
    from testing_fixtures import playable_video_bytes

    short_path = root / "short.mp4"
    long_path = root / "long.mp4"
    if not short_path.is_file():
        short_path.write_bytes(playable_video_bytes(duration=0.6))
    if not long_path.is_file():
        long_path.write_bytes(playable_video_bytes(duration=1.6))
    return {"video_short": str(short_path), "video_long": str(long_path)}


# ---------------------------------------------------------------------------
# Unittest suite
# ---------------------------------------------------------------------------

_shared_fixtures_dir: tempfile.TemporaryDirectory[str] | None = None
_shared_video_fixtures: dict[str, str] = {}


def setUpModule() -> None:
    global _shared_fixtures_dir, _shared_video_fixtures
    from dataforge.platform.ffmpeg.binary import ffmpeg_path

    if ffmpeg_path():
        _shared_fixtures_dir = tempfile.TemporaryDirectory(prefix="dataforge-crash-fixtures-")
        _shared_video_fixtures = _ensure_video_fixtures(Path(_shared_fixtures_dir.name))


def tearDownModule() -> None:
    global _shared_fixtures_dir
    if _shared_fixtures_dir is not None:
        _shared_fixtures_dir.cleanup()
        _shared_fixtures_dir = None


class CrashRecoveryTests(unittest.TestCase):
    maxDiff = None

    def _run_writer_crash_matrix(self, writer: str) -> None:
        from dataforge.platform.ffmpeg.binary import ffmpeg_path

        if not ffmpeg_path() and writer in {
            "video_edit",
            "audio_edit",
            "split_video",
            "gif_conversion",
            "export",
            "compatible_copy",
            "project_save",
        }:
            self.skipTest("ffmpeg is required for media crash tests")

        with tempfile.TemporaryDirectory(prefix=f"dataforge-crash-{writer}-") as raw:
            base = Path(raw)
            discover_dir = base / "discover"
            discover_dir.mkdir()
            steps_path = base / "steps.json"
            old_path = base / "old.json"
            new_path = base / "new.json"
            cfg_path = base / "discover_cfg.json"
            cfg_path.write_text(
                json.dumps(
                    {
                        "writer": writer,
                        "work_dir": str(discover_dir),
                        "fixtures": _shared_video_fixtures,
                        "crash_at": None,
                        "record_states": True,
                        "steps_path": str(steps_path),
                        "old_state_path": str(old_path),
                        "new_state_path": str(new_path),
                    }
                ),
                encoding="utf-8",
            )
            proc = _spawn("--worker", cfg_path)
            self.assertEqual(
                proc.returncode,
                0,
                f"Discovery failed for {writer}:\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}",
            )

            steps: list[str] = json.loads(steps_path.read_text(encoding="utf-8"))
            old_state = _load_state(old_path)
            new_state = _load_state(new_path)
            self.assertGreaterEqual(
                len(steps),
                2,
                f"Writer {writer} recorded fewer than 2 filesystem steps: {steps}",
            )
            same, _ = _states_match(old_state, new_state, allow_mp4_reencode_variance=False)
            self.assertFalse(same, f"Writer {writer} did not change the folder state")

            unexpected_failures: list[str] = []
            resolved_known: list[str] = []
            seen_known: set[tuple[str, str]] = set()

            # Number repeated step labels by per-label occurrence for cross-platform stability.
            label_counts: dict[str, int] = {}
            numbered_steps: list[str] = []
            for raw_label in steps:
                count = label_counts.get(raw_label, 0) + 1
                label_counts[raw_label] = count
                numbered_steps.append(f"{raw_label}#{count}")

            # Stage A: spawn isolated child crash cuts concurrently (each dies via os._exit(99)).
            cut_specs: list[tuple[int, str, Path, Path]] = []
            for cut_index in range(1, len(steps)):
                step_label = numbered_steps[cut_index - 1]
                cut_dir = base / f"cut_{cut_index}"
                cut_dir.mkdir()
                cut_steps = base / f"cut_{cut_index}_steps.json"
                cut_cfg = base / f"cut_{cut_index}_cfg.json"
                cut_cfg.write_text(
                    json.dumps(
                        {
                            "writer": writer,
                            "work_dir": str(cut_dir),
                            "fixtures": _shared_video_fixtures,
                            "crash_at": cut_index,
                            "record_states": False,
                            "steps_path": str(cut_steps),
                            "old_state_path": str(old_path),
                            "new_state_path": str(new_path),
                        }
                    ),
                    encoding="utf-8",
                )
                cut_specs.append((cut_index, step_label, cut_dir, cut_cfg))

            workers = min(8, max(4, os.cpu_count() or 4))
            with ThreadPoolExecutor(max_workers=workers) as pool:
                crashed_results = list(
                    pool.map(lambda spec: _spawn("--worker", spec[3]), cut_specs)
                )

            # Stage B: sequentially run today's restart + recovery path against each crashed cut.
            for (_cut_index, step_label, cut_dir, _cut_cfg), crashed in zip(
                cut_specs, crashed_results, strict=True
            ):
                self.assertEqual(
                    crashed.returncode,
                    CRASH_EXIT_CODE,
                    f"{writer} cut {step_label} did not hard-exit (rc={crashed.returncode}):\n"
                    f"STDOUT:\n{crashed.stdout}\nSTDERR:\n{crashed.stderr}",
                )

                recovered = _restart_and_recover_in_process(cut_dir, _watched_map(writer, cut_dir))
                kind, detail = _describe_failure(recovered, old_state, new_state)
                key = (writer, step_label)
                known = KNOWN_CRASH_FAILURES.get(key)
                if kind == "ok":
                    if known is not None:
                        resolved_known.append(f"{key}: now passes ({detail})")
                else:
                    if known is None:
                        unexpected_failures.append(f"{key} [{kind}]: {detail}")
                    else:
                        if known.kind != kind:
                            unexpected_failures.append(
                                f"{key}: expected known kind {known.kind!r}, "
                                f"got {kind!r} ({detail})"
                            )
                        seen_known.add(key)

            # Restore parent process default test DB cleanly.
            from dataforge.app.context import initialize_database

            initialize_database()

            expected_for_writer = {k for k in KNOWN_CRASH_FAILURES if k[0] == writer}
            valid_keys = {(writer, numbered_steps[i - 1]) for i in range(1, len(steps))}
            missing_known = sorted(expected_for_writer - valid_keys)

            problems: list[str] = []
            if unexpected_failures:
                problems.append("Unexpected crash failures:\n  " + "\n  ".join(unexpected_failures))
            if resolved_known:
                problems.append(
                    "Previously known crash failures now pass (remove from KNOWN_CRASH_FAILURES):\n"
                    "  " + "\n  ".join(resolved_known)
                )
            if missing_known:
                problems.append(
                    "Stale KNOWN_CRASH_FAILURES entries (step no longer occurs):\n  "
                    + "\n  ".join(str(k) for k in missing_known)
                )
            if problems:
                self.fail("\n".join(problems))

    def test_all_23_writers_have_crash_tests(self) -> None:
        self.assertEqual(len(ALL_WRITERS), 23)
        for writer in ALL_WRITERS:
            self.assertTrue(
                hasattr(self, f"test_crash_{writer}"),
                f"Missing crash test method for writer {writer}",
            )
        for (writer, step), entry in KNOWN_CRASH_FAILURES.items():
            self.assertIn(writer, ALL_WRITERS)
            self.assertIn("#", step)
            self.assertIn(entry.kind, {"stray_files", "partial_state"})
            self.assertTrue(entry.task.startswith(("T2.", "T3.")))
            self.assertTrue(entry.reason)

    def test_state_comparator_detects_stray_and_partial_states(self) -> None:
        old = {"a.png": FileFingerprint("aaa", 10, False)}
        new = {
            "a.png": FileFingerprint("bbb", 12, False),
            "a.txt": FileFingerprint("ccc", 5, False),
        }
        self.assertEqual(_describe_failure(old, old, new)[0], "ok")
        self.assertEqual(_describe_failure(new, old, new)[0], "ok")
        stray = {**old, ".write-123.tmp": FileFingerprint("zzz", 1, False)}
        self.assertEqual(_describe_failure(stray, old, new)[0], "stray_files")
        partial = {"a.png": FileFingerprint("bbb", 12, False)}
        self.assertEqual(_describe_failure(partial, old, new)[0], "partial_state")

        # ISO BMFF framing checks reject truncated ftyp-only and truncated-box MP4s.
        ftyp_only = struct.pack(">I4s", 16, b"ftyp") + b"isom\x00\x00\x02\x00"
        self.assertFalse(_is_valid_mp4_bytes(ftyp_only))
        truncated_moov = ftyp_only + struct.pack(">I4s", 64, b"moov") + b"\x00" * 8
        self.assertFalse(_is_valid_mp4_bytes(truncated_moov))
        valid_mp4 = ftyp_only + struct.pack(">I4s", 16, b"moov") + b"\x00" * 8
        self.assertTrue(_is_valid_mp4_bytes(valid_mp4))
        ext_ftyp = struct.pack(">I4sQ", 1, b"ftyp", 24) + b"isom\x00\x00\x02\x00"
        eof_moov = struct.pack(">I4s", 0, b"moov") + b"\x00" * 12
        self.assertTrue(_is_valid_mp4_bytes(ext_ftyp + eof_moov))

        with tempfile.TemporaryDirectory(prefix="dataforge-mp4-check-") as raw_dir:
            tmp_root = Path(raw_dir)
            (tmp_root / "trunc.mp4").write_bytes(ftyp_only)
            trunc_fp = _fingerprint_file(tmp_root / "trunc.mp4")
            self.assertFalse(trunc_fp.mp4_valid)

        old_vid = {"clip.mp4": FileFingerprint("old-sha", 50000, True, True)}
        new_vid = {"clip.mp4": FileFingerprint("new-sha", 40000, True, True)}
        self.assertEqual(
            _describe_failure({"clip.mp4": trunc_fp}, old_vid, new_vid)[0], "partial_state"
        )
        too_small = {"clip.mp4": FileFingerprint("other-sha", 5000, True, True)}
        self.assertEqual(_describe_failure(too_small, old_vid, new_vid)[0], "partial_state")
        small_drift = {"clip.mp4": FileFingerprint("drift-sha", 40500, True, True)}
        self.assertEqual(_describe_failure(small_drift, old_vid, new_vid), ("ok", "matches new"))

    def test_crash_image_edit(self) -> None:
        self._run_writer_crash_matrix("image_edit")

    def test_crash_video_edit(self) -> None:
        self._run_writer_crash_matrix("video_edit")

    def test_crash_audio_edit(self) -> None:
        self._run_writer_crash_matrix("audio_edit")

    def test_crash_revert(self) -> None:
        self._run_writer_crash_matrix("revert")

    def test_crash_strip_metadata(self) -> None:
        self._run_writer_crash_matrix("strip_metadata")

    def test_crash_batch_rename(self) -> None:
        self._run_writer_crash_matrix("batch_rename")

    def test_crash_single_rename(self) -> None:
        self._run_writer_crash_matrix("single_rename")

    def test_crash_move(self) -> None:
        self._run_writer_crash_matrix("move")

    def test_crash_copy(self) -> None:
        self._run_writer_crash_matrix("copy")

    def test_crash_import(self) -> None:
        self._run_writer_crash_matrix("import")

    def test_crash_delete(self) -> None:
        self._run_writer_crash_matrix("delete")

    def test_crash_restore(self) -> None:
        self._run_writer_crash_matrix("restore")

    def test_crash_candidate_staging(self) -> None:
        self._run_writer_crash_matrix("candidate_staging")

    def test_crash_candidate_accept(self) -> None:
        self._run_writer_crash_matrix("candidate_accept")

    def test_crash_comfy_generation(self) -> None:
        self._run_writer_crash_matrix("comfy_generation")

    def test_crash_caption_save(self) -> None:
        self._run_writer_crash_matrix("caption_save")

    def test_crash_caption_undo(self) -> None:
        self._run_writer_crash_matrix("caption_undo")

    def test_crash_split_video(self) -> None:
        self._run_writer_crash_matrix("split_video")

    def test_crash_watermark(self) -> None:
        self._run_writer_crash_matrix("watermark")

    def test_crash_gif_conversion(self) -> None:
        self._run_writer_crash_matrix("gif_conversion")

    def test_crash_export(self) -> None:
        self._run_writer_crash_matrix("export")

    def test_crash_compatible_copy(self) -> None:
        self._run_writer_crash_matrix("compatible_copy")

    def test_crash_project_save(self) -> None:
        self._run_writer_crash_matrix("project_save")


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--worker":
        raise SystemExit(_run_worker_cli(Path(sys.argv[2])))
    isolate_test_database()
    unittest.main()
