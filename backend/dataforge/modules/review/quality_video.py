"""What ffmpeg and OpenCV report about a clip, and how its frames change over time.

AI-Toolkit sizes and reads a clip through OpenCV, so OpenCV's answers are the ones training
sees; ffmpeg's stream summary adds what OpenCV never reports, such as colour and field order.
"""

from __future__ import annotations

import math
import re
import subprocess
from dataclasses import dataclass, field
from pathlib import Path

import cv2
import numpy as np

from dataforge.assets.probe.scene_detect import (
    ANALYSIS_FRAME_BYTES,
    ANALYSIS_HEIGHT,
    ANALYSIS_WIDTH,
    CutDetector,
    frame_features,
)
from dataforge.platform.ffmpeg.run import FFMPEG_QUIET_ARGS, ShouldCancel, stream_ffmpeg

PROBE_TIMEOUT_SECONDS = 15
#: Mirrors video_edit.MAX_PLAUSIBLE_FPS so corrupt containers cannot stall analysis.
MAX_PLAUSIBLE_FPS = 1000.0
#: Split video's middle setting, so a flagged cut is one Split video would cut at.
CUT_SENSITIVITY = "medium"
#: Leaves out the first and last stretch, where fades and title cards sit.
SAMPLE_SPAN = (0.1, 0.9)

_STREAM = re.compile(r"^\s*Stream #\S+: Video: (?P<rest>.*)$", re.MULTILINE)
_AUDIO = re.compile(r"^\s*Stream #\S+: Audio: ", re.MULTILINE)
_SAR = re.compile(r"\[SAR (\d+):(\d+) DAR")
_KBPS = re.compile(r"^(\d+) kb/s")
_CONTAINER_KBPS = re.compile(r"Duration: .*, bitrate: (\d+) kb/s")
_FIELD_ORDERS = ("top first", "bottom first", "top coded first", "bottom coded first")


@dataclass(frozen=True)
class VideoProbe:
    """``None`` wherever ffmpeg said nothing."""

    codec: str | None = None
    pixel_format: str | None = None
    primaries: str | None = None
    transfer: str | None = None
    #: E.g. "top first"; ``None`` for progressive or untagged.
    field_order: str | None = None
    sample_aspect: tuple[int, int] | None = None
    kbps: int | None = None
    has_audio: bool = False


def _top_level_parts(text: str) -> list[str]:
    """Split on commas outside parentheses: ``yuv420p(tv, bt709)`` is one part."""
    parts: list[str] = []
    depth = 0
    current = []
    for char in text:
        if char == "(":
            depth += 1
        elif char == ")":
            depth = max(0, depth - 1)
        if char == "," and depth == 0:
            parts.append("".join(current).strip())
            current = []
            continue
        current.append(char)
    parts.append("".join(current).strip())
    return parts


def _colour_tags(tags: list[str]) -> tuple[str | None, str | None]:
    """Primaries and transfer from ``matrix/primaries/transfer``, or one name for all three."""
    for tag in tags:
        names = tag.split("/")
        if len(names) == 3:
            return names[1], names[2]
        if tag.startswith(("bt", "smpte", "arib")):
            return tag, tag
    return None, None


def parse_video_probe(summary: str) -> VideoProbe:
    stream = _STREAM.search(summary)
    container = _CONTAINER_KBPS.search(summary)
    container_kbps = int(container.group(1)) if container else None
    if stream is None:
        return VideoProbe(kbps=container_kbps, has_audio=_AUDIO.search(summary) is not None)

    parts = _top_level_parts(stream.group("rest"))
    codec = parts[0].split()[0] if parts and parts[0] else None
    pixel_format = None
    tags: list[str] = []
    if len(parts) > 1:
        match = re.match(r"(\w+)(?:\((.*)\))?", parts[1])
        if match:
            pixel_format = match.group(1)
            tags = [tag.strip() for tag in (match.group(2) or "").split(",")]
    primaries, transfer = _colour_tags(tags)
    field_order = next(
        (order for order in _FIELD_ORDERS for tag in tags if tag.startswith(order)), None
    )
    sar = _SAR.search(stream.group("rest"))
    kbps = next((int(m.group(1)) for part in parts if (m := _KBPS.match(part))), None)
    return VideoProbe(
        codec=codec,
        pixel_format=pixel_format,
        primaries=primaries,
        transfer=transfer,
        field_order=field_order,
        sample_aspect=(int(sar.group(1)), int(sar.group(2))) if sar else None,
        kbps=kbps if kbps is not None else container_kbps,
        has_audio=_AUDIO.search(summary) is not None,
    )


def probe_video(executable: str, media: Path) -> VideoProbe:
    try:
        result = subprocess.run(
            [executable, "-nostdin", "-hide_banner", "-i", str(media)],
            capture_output=True,
            timeout=PROBE_TIMEOUT_SECONDS,
            check=False,
        )
    except OSError, subprocess.SubprocessError:
        return VideoProbe()
    return parse_video_probe(result.stderr.decode("utf-8", errors="replace"))


@dataclass(frozen=True)
class OpenCvClip:
    """The size, rate and length AI-Toolkit plans the clip with."""

    width: int
    height: int
    fps: float
    frame_count: int
    #: The first frame decoded; AI-Toolkit falls back to PyAV when it does not.
    decodes: bool
    #: Evenly spaced frames, RGB, at full size.
    frames: list[np.ndarray] = field(default_factory=list)

    @property
    def seconds(self) -> float:
        return self.frame_count / self.fps if self.fps > 0 else 0.0


def open_clip(media: Path, sample_count: int) -> OpenCvClip | None:
    """``None`` when OpenCV cannot open the file at all."""
    capture = cv2.VideoCapture(str(media))
    try:
        if not capture.isOpened():
            return None
        width = int(capture.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
        height = int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
        raw_fps = float(capture.get(cv2.CAP_PROP_FPS) or 0.0)
        fps = raw_fps if math.isfinite(raw_fps) and 0 < raw_fps <= MAX_PLAUSIBLE_FPS else 0.0
        frame_count = int(capture.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        decodes, first = capture.read()
        frames: list[np.ndarray] = []
        if decodes and frame_count > 1:
            start, end = SAMPLE_SPAN
            for index in np.linspace(frame_count * start, frame_count * end, sample_count):
                capture.set(cv2.CAP_PROP_POS_FRAMES, int(index))
                ok, frame = capture.read()
                if ok:
                    frames.append(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
        elif decodes:
            frames.append(cv2.cvtColor(first, cv2.COLOR_BGR2RGB))
        return OpenCvClip(
            max(0, width), max(0, height), fps, max(0, frame_count), bool(decodes), frames
        )
    finally:
        capture.release()


def ffmpeg_frames(executable: str, media: Path, seconds: list[float]) -> list[np.ndarray]:
    """RGB frames at ``seconds``, for codecs OpenCV cannot decode but AI-Toolkit's PyAV can."""
    frames: list[np.ndarray] = []
    for at in seconds:
        command = [
            executable,
            *FFMPEG_QUIET_ARGS,
            *("-ss", f"{at:.3f}", "-i", str(media), "-map", "0:v:0", "-frames:v", "1"),
            *("-f", "image2pipe", "-c:v", "png", "pipe:1"),
        ]
        try:
            result = subprocess.run(
                command, capture_output=True, timeout=PROBE_TIMEOUT_SECONDS, check=False
            )
        except OSError, subprocess.SubprocessError:
            continue
        if result.returncode != 0 or not result.stdout:
            continue
        decoded = cv2.imdecode(np.frombuffer(result.stdout, np.uint8), cv2.IMREAD_COLOR)
        if decoded is not None:
            frames.append(cv2.cvtColor(decoded, cv2.COLOR_BGR2RGB))
    return frames


@dataclass
class Timeline:
    """Every frame at thumbnail size: brightness, change from the frame before, and cuts."""

    frame_rate: float
    brightness: list[float] = field(default_factory=list)
    #: Mean absolute change from the previous frame, in 8-bit levels.
    change: list[float] = field(default_factory=list)
    cuts: list[int] = field(default_factory=list)


def _timeline_command(executable: str, media: Path) -> list[str]:
    """``passthrough``, so a repeated frame stays repeated and a dropped one stays missing."""
    return [
        executable,
        *FFMPEG_QUIET_ARGS,
        *("-i", str(media), "-map", "0:v:0", "-an", "-sn", "-fps_mode", "passthrough"),
        *("-vf", f"scale={ANALYSIS_WIDTH}:{ANALYSIS_HEIGHT}:flags=area"),
        *("-f", "rawvideo", "-pix_fmt", "bgr24", "pipe:1"),
    ]


def read_timeline(
    executable: str, media: Path, frame_rate: float, should_cancel: ShouldCancel | None = None
) -> Timeline:
    timeline = Timeline(frame_rate=frame_rate)
    detector = CutDetector(CUT_SENSITIVITY, frame_rate or 24.0)
    previous: list[np.ndarray] = []

    def push(chunk: bytes) -> None:
        detector.push(frame_features(chunk))
        pixels = np.frombuffer(chunk, np.uint8).reshape(ANALYSIS_HEIGHT, ANALYSIS_WIDTH, 3)
        gray = cv2.cvtColor(pixels, cv2.COLOR_BGR2GRAY).astype(np.float32)
        timeline.brightness.append(float(gray.mean()) / 255.0)
        if previous:
            timeline.change.append(float(np.abs(gray - previous[0]).mean()))
            previous[0] = gray
        else:
            previous.append(gray)

    stream_ffmpeg(
        _timeline_command(executable, media),
        ANALYSIS_FRAME_BYTES,
        push,
        should_cancel=should_cancel,
    )
    timeline.cuts = detector.finish()
    return timeline
