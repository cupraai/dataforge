"""A browser-playable H.264/AAC copy beside the original; frame timing passes through."""

from __future__ import annotations

import os
import tempfile
import threading
from contextlib import suppress
from pathlib import Path

from dataforge.assets.claims import claim
from dataforge.modules.timeline.constants import VIDEO_PROJECT_COMPATIBLE_TAG
from dataforge.modules.timeline.export import allocate_output_name, publish_new_file
from dataforge.platform.ffmpeg.run import FFMPEG_QUIET_ARGS, run_ffmpeg
from dataforge.platform.files.publish import unlink_quietly

COMPATIBLE_COPY_TIMEOUT_SECONDS = 1800
#: Visually lossless for generated footage; the copy stands in for the original in the export.
COMPATIBLE_COPY_CRF = 16
#: Not the export's temp suffix: a starting export sweeps those as crash leftovers.
COMPATIBLE_COPY_TEMP_SUFFIX = ".compat-tmp"

_compat_lock = threading.Lock()
_running_compat: set[tuple[str, str]] = set()


def _sweep_compat_leftovers(folder: Path, active_names: set[str]) -> None:
    with suppress(OSError):
        for leftover in folder.glob(f"*{COMPATIBLE_COPY_TEMP_SUFFIX}"):
            owner = leftover.name.removesuffix(COMPATIBLE_COPY_TEMP_SUFFIX)
            if os.path.normcase(owner) not in active_names:
                unlink_quietly(leftover)


def build_compatible_copy(executable: str, source: Path, output: Path) -> list[str]:
    return [
        *(executable, *FFMPEG_QUIET_ARGS, "-y"),
        *("-i", str(source), "-map", "0:v:0", "-map", "0:a:0?"),
        *("-vf", "scale='max(2,trunc(iw/2)*2)':'max(2,trunc(ih/2)*2)'"),
        *("-c:v", "libx264", "-preset", "medium", "-crf", str(COMPATIBLE_COPY_CRF)),
        *("-pix_fmt", "yuv420p", "-fps_mode", "passthrough"),
        *("-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-f", "mp4", str(output)),
    ]


def make_compatible_copy(executable: str, source: Path) -> Path:
    """Returns the new file, ``<stem>-h264.mp4`` or the next free numbered name."""
    folder = source.parent
    folder_key = os.path.normcase(str(folder.resolve()))
    with _compat_lock:
        reserved = {name for fkey, name in _running_compat if fkey == folder_key}
        _sweep_compat_leftovers(folder, reserved)
        name = allocate_output_name(
            folder, f"{source.stem}{VIDEO_PROJECT_COMPATIBLE_TAG}", reserved
        )
        reservation = (folder_key, os.path.normcase(name))
        _running_compat.add(reservation)
    output = folder / name
    temp_path = output.with_name(f"{name}{COMPATIBLE_COPY_TEMP_SUFFIX}")
    try:
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as workspace:
            run_ffmpeg(
                build_compatible_copy(executable, source, temp_path),
                timeout=COMPATIBLE_COPY_TIMEOUT_SECONDS,
                cwd=Path(workspace),
            )
        with claim([output], "export"):
            publish_new_file(temp_path, output)
    finally:
        unlink_quietly(temp_path)
        with _compat_lock:
            _running_compat.discard(reservation)
    return output
