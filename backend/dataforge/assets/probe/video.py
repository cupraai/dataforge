from __future__ import annotations

import logging
import math
import re
import subprocess
from dataclasses import dataclass
from pathlib import Path

logger = logging.getLogger(__name__)


#: Above this a container is lying rather than reporting, so the rate is not used.
MAX_PLAUSIBLE_FPS = 1000.0


#: A stream tagged with any of these names its own matrix; an untagged one is taken as BT.709.
_COLOR_MATRIX_TAGS = ("bt709", "bt470bg", "smpte170m", "bt2020", "smpte240m", "fcc", "ycgco")


_PROBE_TIMEOUT_SECONDS = 15


@dataclass(frozen=True, slots=True)
class SourceProbe:
    frame_rate: float | None = None
    size: tuple[int, int] | None = None
    #: Runtime of the source, so an untrimmed retime still knows where the render ends.
    seconds: float | None = None


def probe_source(media: Path) -> SourceProbe:
    """Rate and size decoded: the backup's suffix defeats header readers."""
    try:
        import cv2

        cap = cv2.VideoCapture(str(media))
    except Exception:
        # A read the editor opens on; without OpenCV it falls back rather than failing to open.
        logger.debug("No probe for %s", media.name, exc_info=True)
        return SourceProbe()

    try:
        if not cap.isOpened():
            return SourceProbe()
        fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
        width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
        height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
        frames = float(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0.0)
    except Exception:
        logger.debug("No probe for %s", media.name, exc_info=True)
        return SourceProbe()
    finally:
        cap.release()

    usable = math.isfinite(fps) and 0 < fps <= MAX_PLAUSIBLE_FPS
    counted = usable and math.isfinite(frames) and frames > 0
    return SourceProbe(
        frame_rate=fps if usable else None,
        size=(width, height) if width > 0 and height > 0 else None,
        seconds=frames / fps if counted else None,
    )


@dataclass(frozen=True, slots=True)
class StreamColor:
    """How the source's pixels are to be read; the render hands them back the same way."""

    untagged: bool = False
    full_range: bool = False


def probe_stream_color(executable: str, media: Path) -> StreamColor:
    """Matrix and range from ffmpeg's own stream summary, e.g. ``yuvj420p(pc, bt470bg/...)``."""
    try:
        result = subprocess.run(
            [executable, "-nostdin", "-hide_banner", "-i", str(media)],
            capture_output=True,
            timeout=_PROBE_TIMEOUT_SECONDS,
            check=False,
        )
    except OSError, subprocess.SubprocessError:
        return StreamColor(untagged=True)
    summary = result.stderr.decode("utf-8", errors="replace")
    stream = re.search(r"^\s*Stream #.*: Video: .*$", summary, re.MULTILINE)
    if stream is None:
        return StreamColor(untagged=True)
    line = stream.group(0)
    return StreamColor(
        untagged=not any(tag in line for tag in _COLOR_MATRIX_TAGS),
        full_range="(pc" in line or "yuvj" in line,
    )
