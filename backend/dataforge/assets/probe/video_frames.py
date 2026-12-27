"""Frame-zero and frame-rate reads for a video, for scoring and a workflow's rate node."""

from __future__ import annotations

import bisect
import io
import logging
import re
import statistics
import subprocess
from dataclasses import dataclass
from itertools import pairwise
from pathlib import Path

from PIL import Image

from dataforge.assets.constants import (
    COMFY_ACCEPT_DECODE_TIMEOUT_SECONDS,
    GIF_EXTENSION,
    IMAGE_EXTENSIONS,
)
from dataforge.assets.probe.animation_frames import extract_animation_first_frame
from dataforge.assets.scan import get_media_type
from dataforge.platform.ffmpeg.binary import ffmpeg_path
from dataforge.platform.ffmpeg.run import FFMPEG_QUIET_ARGS, ShouldCancel, run_ffmpeg
from dataforge.platform.imaging.io import displayed_image

logger = logging.getLogger(__name__)


def extract_video_first_frame(media: Path) -> Image.Image | None:
    """Opening frame as RGB, or None; always ``release()`` on Windows."""
    try:
        import cv2

        cap = cv2.VideoCapture(str(media))
    except Exception:
        logger.debug("No first frame for %s", media.name, exc_info=True)
        return None

    try:
        if not cap.isOpened():
            return None
        read, frame = cap.read()
    except Exception:
        logger.debug("No first frame for %s", media.name, exc_info=True)
        return None
    finally:
        cap.release()

    if not read or frame is None:
        return None

    return Image.fromarray(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))


def media_first_frame(media: Path, *, suffix: str | None = None) -> Image.Image | None:
    """A video's first frame, a GIF's opening frame, or the still itself."""
    media_type = get_media_type(Path(f"media{suffix}")) if suffix else get_media_type(media)
    if media_type == "video":
        return extract_video_first_frame(media)
    if media_type == "gif":
        return extract_animation_first_frame(media)

    try:
        with Image.open(media) as opened:
            opened.load()
            return displayed_image(opened).convert("RGB")
    except Exception:
        logger.debug("No first frame for %s", media.name, exc_info=True)
        return None


def validate_candidate_media(
    media: Path, *, suffix: str | None = None, complete: bool = False
) -> None:
    """Raise ``ValueError`` unless ``media`` decodes; ``complete`` checks every packet."""
    extension = (suffix or media.suffix).lower()
    try:
        if extension in IMAGE_EXTENSIONS or extension == GIF_EXTENSION:
            with Image.open(media) as opened:
                for frame in range(getattr(opened, "n_frames", 1)):
                    opened.seek(frame)
                    opened.load()
            return
        executable = ffmpeg_path()
        if executable is None:
            raise ValueError("FFmpeg is required to validate video candidates")
        if complete:
            subprocess.run(
                [
                    executable,
                    "-nostdin",
                    "-v",
                    "error",
                    "-xerror",
                    "-i",
                    str(media),
                    "-map",
                    "0:v:0",
                    "-map",
                    "0:a?",
                    "-f",
                    "null",
                    "-",
                ],
                capture_output=True,
                timeout=COMFY_ACCEPT_DECODE_TIMEOUT_SECONDS,
                check=True,
            )
            return
        result = subprocess.run(
            [
                executable,
                "-nostdin",
                "-v",
                "error",
                "-xerror",
                "-i",
                str(media),
                "-map",
                "0:v:0",
                "-frames:v",
                "1",
                "-f",
                "image2pipe",
                "-c:v",
                "png",
                "pipe:1",
            ],
            capture_output=True,
            timeout=30,
            check=True,
        )
        with Image.open(io.BytesIO(result.stdout)) as opened:
            opened.load()
    except (OSError, subprocess.SubprocessError, Image.DecompressionBombError) as error:
        raise ValueError("The candidate cannot be decoded as playable media") from error


def media_has_audio(media: Path, *, suffix: str | None = None) -> bool | None:
    extension = (suffix or media.suffix).lower()
    if extension in IMAGE_EXTENSIONS or extension == GIF_EXTENSION:
        return False
    executable = ffmpeg_path()
    if executable is None:
        return None
    try:
        result = subprocess.run(
            [executable, "-nostdin", "-hide_banner", "-i", str(media)],
            capture_output=True,
            timeout=15,
            check=False,
        )
    except OSError, subprocess.SubprocessError:
        return None
    metadata = result.stderr.decode("utf-8", errors="replace")
    if re.search(r"^\s*Stream #.*: Audio:", metadata, re.MULTILINE):
        return True
    if re.search(r"^\s*Stream #.*: Video:", metadata, re.MULTILINE):
        return False
    return None


_TIMEBASE = re.compile(r"^#tb 0: (\d+)/(\d+)", re.MULTILINE)


#: stream, dts, pts, duration, size, checksum.
_PACKET = re.compile(r"^0,\s*-?\d+,\s*(-?\d+),\s*(\d+),", re.MULTILINE)


@dataclass(frozen=True)
class VideoFrames:
    """Frame starts in display order, plus the end of the last."""

    starts: list[float]
    end: float

    @property
    def frame_seconds(self) -> float:
        if len(self.starts) < 2:
            return self.end - (self.starts[0] if self.starts else 0.0)
        return statistics.median(b - a for a, b in pairwise(self.starts))

    @property
    def frame_rate(self) -> float:
        return 1 / self.frame_seconds if self.frame_seconds > 0 else 0.0

    def snap(self, seconds: float) -> float:
        """So a clip holds whole frames."""
        index = bisect.bisect_left(self.starts, seconds)
        nearby = self.starts[max(0, index - 1) : index + 1]
        return min(nearby, key=lambda start: abs(start - seconds)) if nearby else seconds


def parse_video_frames(log: str) -> VideoFrames | None:
    """``None`` without a single frame."""
    timebase = _TIMEBASE.search(log)
    if timebase is None:
        return None
    unit = int(timebase.group(1)) / int(timebase.group(2))
    # Packets arrive in decode order.
    packets = sorted(
        (int(pts), int(duration))
        for pts, duration in _PACKET.findall(log)
        # The lowest 64-bit integer means no timestamp.
        if int(pts) > -(2**62)
    )
    if not packets:
        return None
    end = max(pts + duration for pts, duration in packets) * unit
    starts = [pts * unit for pts, _ in packets]
    # Without packet durations the last frame lasts like the others.
    if end <= starts[-1] and len(starts) > 1:
        end = starts[-1] + statistics.median(b - a for a, b in pairwise(starts))
    return VideoFrames(starts=starts, end=end)


def _frames_command(executable: str, source: Path) -> list[str]:
    """On stderr, which is what run_ffmpeg keeps."""
    return [
        executable,
        *FFMPEG_QUIET_ARGS,
        *("-i", str(source), "-map", "0:v:0", "-c", "copy", "-f", "framecrc", "pipe:2"),
    ]


def read_video_frames(
    executable: str, source: Path, should_cancel: ShouldCancel | None = None
) -> VideoFrames:
    log = run_ffmpeg(_frames_command(executable, source), should_cancel=should_cancel)
    frames = parse_video_frames(log)
    if frames is None:
        raise ValueError("The video has no frames that could be read")
    return frames
