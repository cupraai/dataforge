from __future__ import annotations

import functools
import logging
import os
import re
import shutil
import subprocess
import sys
from collections.abc import Iterator
from pathlib import Path

from dataforge.platform.data_dir import REPO_ROOT
from dataforge.platform.wire import FfmpegSource

logger = logging.getLogger(__name__)


type FfmpegLocation = tuple[str, FfmpegSource]

#: Bump together with setup.ps1's build, CI's FFMPEG_VERSION and imageio-ffmpeg, whose bundled
#: binary must stay in this series.
PINNED_VERSION = (9, 0)

FFMPEG_EXECUTABLE = "ffmpeg.exe" if sys.platform == "win32" else "ffmpeg"
SETUP_FFMPEG_DIR = REPO_ROOT / ".ffmpeg" / "bin"

_VERSION_TIMEOUT_SECONDS = 10
_VERSION_BANNER = re.compile(r"^ffmpeg version n?(\d+)\.(\d+)(?:\.(\d+))?(?=\s|[-_]|$)")


def locate_ffmpeg() -> FfmpegLocation | None:
    """A tie goes to setup's copy, then PATH, then the bundle."""
    best: FfmpegLocation | None = None
    best_patch = -1
    for executable, source in _candidates():
        version = _pinned_version(executable)
        if version is not None and version[2] > best_patch:
            best, best_patch = (executable, source), version[2]

    if best is not None and best_patch == 0:
        _warn_unpatched(best[0])
    return best


def ffmpeg_path() -> str | None:
    location = locate_ffmpeg()
    return location[0] if location else None


def require_ffmpeg(given: str | None, missing: str) -> str:
    """``given`` or the located ffmpeg; raises ``RuntimeError(missing)`` when there is neither."""
    executable = given or ffmpeg_path()
    if not executable:
        raise RuntimeError(missing)
    return executable


def _windows_path_ffmpeg(found: str | None) -> str | None:
    """Reject CWD hijacking and script extensions (.bat/.cmd) on Windows."""
    if found is None:
        return None
    raw_path = os.environ.get("PATH", "")
    path_entries = [
        entry.strip().strip('"') for entry in raw_path.split(os.pathsep) if entry.strip()
    ]
    cwd = Path.cwd().resolve()
    cwd_explicit = any(
        entry not in {".", ".\\"} and Path(entry).resolve() == cwd for entry in path_entries
    )
    candidate = Path(found)
    suffix_ok = candidate.suffix.lower() in {"", ".exe"}
    try:
        in_cwd = candidate.resolve().parent == cwd
    except OSError:
        in_cwd = False
    if suffix_ok and (not in_cwd or cwd_explicit):
        return found

    for entry in path_entries:
        if entry in {".", ".\\"}:
            continue
        binary = Path(entry) / FFMPEG_EXECUTABLE
        if binary.is_file():
            return str(binary)
    return None


def _candidates() -> Iterator[FfmpegLocation]:
    setup = SETUP_FFMPEG_DIR / FFMPEG_EXECUTABLE
    if setup.is_file():
        yield str(setup), "setup"
    found = shutil.which("ffmpeg")
    if sys.platform == "win32":
        found = _windows_path_ffmpeg(found)
    if found:
        yield found, "path"
    bundled = _bundled_ffmpeg()
    if bundled:
        yield bundled, "bundled"


def _bundled_ffmpeg() -> str | None:
    try:
        import imageio_ffmpeg

        bundled = imageio_ffmpeg.get_ffmpeg_exe()
        if bundled and Path(bundled).is_file():
            return bundled
    except Exception:
        logger.debug("Bundled ffmpeg unavailable", exc_info=True)
    return None


@functools.cache
def _warn_unpatched(executable: str) -> None:
    series = ".".join(map(str, PINNED_VERSION))
    logger.warning(
        "Using FFmpeg %s.0 at %s, which lacks the %s point-release fixes. Re-run setup to install "
        "a patched %s build.",
        series,
        executable,
        series,
        series,
    )


def _pinned_version(executable: str) -> tuple[int, int, int] | None:
    try:
        modified = Path(executable).stat().st_mtime_ns
    except OSError:
        return None
    version = _ffmpeg_version(executable, modified)
    return version if version is not None and version[:2] == PINNED_VERSION else None


@functools.cache
def _ffmpeg_version(executable: str, _modified_ns: int) -> tuple[int, int, int] | None:
    """A banner without a patch number is patch 0."""
    try:
        completed = subprocess.run(
            [executable, "-version"],
            capture_output=True,
            text=True,
            timeout=_VERSION_TIMEOUT_SECONDS,
            check=False,
        )
    except OSError, subprocess.SubprocessError:
        return None
    if completed.returncode != 0:
        return None
    match = _VERSION_BANNER.search(completed.stdout)
    if not match:
        return None
    return int(match[1]), int(match[2]), int(match[3] or 0)
