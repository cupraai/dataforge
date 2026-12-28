"""Pure timeline rules shared with the preview; no Pillow, ffmpeg or file I/O."""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass
from itertools import pairwise

from dataforge.modules.editing.constants import VIDEO_PROJECT_TIME_EPSILON
from dataforge.modules.editing.wire import EditCropRect, VideoProjectFadeCurve
from dataforge.modules.timeline.constants import (
    VIDEO_PROJECT_DUCK_RAMP_SECONDS,
    VIDEO_PROJECT_SIZE_PRESET_SHORT_SIDES,
)
from dataforge.modules.timeline.wire import (
    MAX_PROJECT_DIMENSION,
    VideoProject,
    VideoProjectClip,
    VideoProjectEasing,
    VideoProjectExportSettings,
    VideoProjectFitMode,
    VideoProjectKeyframe,
    VideoProjectOrientation,
    VideoProjectSizePreset,
    VideoProjectTransform,
)
from dataforge.platform.imaging.size_fit import even_crop_part, round_half_up

IDENTITY_EPSILON = 1e-9

#: Bounds scaled/padded intermediate layers so huge canvases at 8x scale cannot OOM ffmpeg.
MAX_RENDER_DIMENSION = MAX_PROJECT_DIMENSION * 2


@dataclass(frozen=True, slots=True)
class Placement:
    """Layer center, size and clockwise rotation in canvas pixels."""

    center_x: float
    center_y: float
    width: int
    height: int
    rotation: float


def even_dimension(value: float) -> int:
    return max(2, round_half_up(value) // 2 * 2)


def project_orientation(width: int, height: int) -> VideoProjectOrientation:
    if width > height:
        return "landscape"
    if width < height:
        return "portrait"
    return "square"


def export_dimensions(
    width: int,
    height: int,
    size: VideoProjectSizePreset = "source",
    orientation: VideoProjectOrientation | None = None,
) -> tuple[int, int]:
    """Source size only swaps or squares for orientation; presets fix the short side."""
    resolved = orientation or project_orientation(width, height)
    long_side = max(width, height)
    short_side = min(width, height)
    if size != "source":
        preset = VIDEO_PROJECT_SIZE_PRESET_SHORT_SIDES[size]
        long_side = round_half_up(preset * long_side / short_side)
        short_side = preset
        if long_side > MAX_PROJECT_DIMENSION:
            short_side = round_half_up(short_side * MAX_PROJECT_DIMENSION / long_side)
            long_side = MAX_PROJECT_DIMENSION
    if resolved == "landscape":
        return even_dimension(long_side), even_dimension(short_side)
    if resolved == "portrait":
        return even_dimension(short_side), even_dimension(long_side)
    return even_dimension(short_side), even_dimension(short_side)


def export_size(project: VideoProject, settings: VideoProjectExportSettings) -> tuple[int, int]:
    return export_dimensions(project.width, project.height, settings.size, settings.orientation)


def cropped_dimensions(source_size: tuple[int, int], crop: EditCropRect | None) -> tuple[int, int]:
    width, height = source_size
    if crop is None:
        return width, height
    return even_crop_part(width, crop.width), even_crop_part(height, crop.height)


def cropped_size(source_size: tuple[int, int], clip: VideoProjectClip) -> tuple[int, int]:
    return cropped_dimensions(source_size, clip.crop)


def fit_scale_factor(
    frame: tuple[int, int], canvas: tuple[int, int], fit: VideoProjectFitMode
) -> float:
    """Fit or fill the canvas. A title is drawn at the canvas size, so it is 1 for a title."""
    pick = min if fit == "fit" else max
    return pick(canvas[0] / frame[0], canvas[1] / frame[1])


def fit_factor(frame: tuple[int, int], canvas: tuple[int, int], clip: VideoProjectClip) -> float:
    return fit_scale_factor(frame, canvas, clip.fit)


def placed_dimensions(
    frame: tuple[int, int],
    canvas: tuple[int, int],
    fit: VideoProjectFitMode,
    scale: float,
) -> tuple[int, int]:
    """Fit or fill, then ``scale``, clamped to ``MAX_RENDER_DIMENSION``."""
    factor = fit_scale_factor(frame, canvas, fit) * scale
    width = max(2, round_half_up(frame[0] * factor))
    height = max(2, round_half_up(frame[1] * factor))
    largest = max(width, height)
    if largest > MAX_RENDER_DIMENSION:
        clamp = MAX_RENDER_DIMENSION / largest
        width = max(2, round_half_up(width * clamp))
        height = max(2, round_half_up(height * clamp))
    return width, height


def placed_size(
    frame: tuple[int, int], canvas: tuple[int, int], clip: VideoProjectClip, scale: float
) -> tuple[int, int]:
    return placed_dimensions(frame, canvas, clip.fit, scale)


def placement_box(
    frame: tuple[int, int],
    canvas: tuple[int, int],
    fit: VideoProjectFitMode,
    transform: VideoProjectTransform,
) -> Placement:
    width, height = placed_dimensions(frame, canvas, fit, transform.scale)
    return Placement(
        center_x=canvas[0] / 2 + transform.x * canvas[0],
        center_y=canvas[1] / 2 + transform.y * canvas[1],
        width=width,
        height=height,
        rotation=transform.rotation,
    )


def fade_curve_level(curve: VideoProjectFadeCurve, progress: float) -> float:
    """A ramp's level for ``progress`` in 0..1; equal power is ffmpeg's quarter sine ``qsin``."""
    u = min(1.0, max(0.0, progress))
    return math.sin(u * math.pi / 2) if curve == "equal_power" else u


def fade_level(
    duration: float,
    local_time: float,
    fade_in: float,
    fade_out: float,
    *,
    curve: VideoProjectFadeCurve = "linear",
) -> float:
    """0..1 at ``local_time`` inside a clip; overlapping fades take the lower level."""
    in_len = min(duration, max(0.0, fade_in))
    out_len = min(duration, max(0.0, fade_out))
    level = 1.0
    if in_len > IDENTITY_EPSILON:
        level = min(level, fade_curve_level(curve, local_time / in_len))
    if out_len > IDENTITY_EPSILON:
        level = min(level, fade_curve_level(curve, (duration - local_time) / out_len))
    return level


def fades_overlap(duration: float, fade_in: float, fade_out: float) -> bool:
    """True when fade-in and fade-out overlap on the clip."""
    return (
        fade_in > IDENTITY_EPSILON
        and fade_out > IDENTITY_EPSILON
        and fade_in + fade_out > duration + IDENTITY_EPSILON
    )


def transition_overlaps(project: VideoProject) -> tuple[dict[str, float], dict[str, float]]:
    """Seconds each clip fades over: dissolves, and both sides of each sound overlap."""
    clips = {clip.id: clip for clip in project.clips}
    fade_in: dict[str, float] = {}
    fade_out: dict[str, float] = {}
    for transition in project.transitions:
        first = clips[transition.from_clip_id]
        second = clips[transition.to_clip_id]
        overlap = first.end - second.start
        fade_in[second.id] = max(fade_in.get(second.id, 0.0), overlap)
    for track in project.tracks:
        if track.kind != "audio":
            continue
        ordered = sorted(
            (clip for clip in project.clips if clip.track_id == track.id),
            key=lambda clip: clip.start,
        )
        for first, second in pairwise(ordered):
            overlap = first.end - second.start
            if overlap > VIDEO_PROJECT_TIME_EPSILON:
                fade_out[first.id] = max(fade_out.get(first.id, 0.0), overlap)
                fade_in[second.id] = max(fade_in.get(second.id, 0.0), overlap)
    return fade_in, fade_out


def effective_fades(
    clip: VideoProjectClip, overlaps: tuple[dict[str, float], dict[str, float]]
) -> tuple[float, float]:
    fade_in = max(clip.fade_in, overlaps[0].get(clip.id, 0.0))
    fade_out = max(clip.fade_out, overlaps[1].get(clip.id, 0.0))
    return min(fade_in, clip.duration), min(fade_out, clip.duration)


def ease(easing: VideoProjectEasing, progress: float) -> float:
    """How far along the way to the next value, for ``progress`` from 0 to 1."""
    u = min(1.0, max(0.0, progress))
    if easing == "ease_in":
        return u * u
    if easing == "ease_out":
        return u * (2 - u)
    if easing == "ease_in_out":
        return u * u * (3 - 2 * u)
    if easing == "hold":
        return 0.0
    return u


def keyframe_value(keys: Sequence[VideoProjectKeyframe], time: float, fallback: float) -> float:
    """The value at ``time`` from the clip's start; ``fallback`` when nothing is keyed."""
    if not keys:
        return fallback
    if time <= keys[0].time:
        return keys[0].value
    for before, after in pairwise(keys):
        if time < after.time:
            progress = (time - before.time) / (after.time - before.time)
            return before.value + (after.value - before.value) * ease(before.easing, progress)
    return keys[-1].value


def is_animated(keys: Sequence[VideoProjectKeyframe]) -> bool:
    """One keyframe is a constant; two of the same value are too."""
    return len({key.value for key in keys}) > 1


def speech_spans(project: VideoProject, audible: set[str]) -> list[tuple[float, float]]:
    """Where speech sounds: the clips on audible speech tracks, in timeline seconds."""
    speech = {track.id for track in project.tracks if track.speech and track.id in audible}
    return sorted(
        (clip.start, clip.end)
        for clip in project.clips
        if clip.kind == "audio" and clip.track_id in speech and _sounds(clip)
    )


def _sounds(clip: VideoProjectClip) -> bool:
    if clip.keyframes.gain:
        return any(key.value > 0 for key in clip.keyframes.gain)
    return clip.gain > 0


def duck_presence(spans: Sequence[tuple[float, float]], time: float) -> float:
    """0 away from speech, 1 while it sounds, ramped; close spans stay ducked."""
    ramp = VIDEO_PROJECT_DUCK_RAMP_SECONDS
    total = 0.0
    for start, end in spans:
        rise = min(1.0, max(0.0, (time - start + ramp) / ramp))
        fall = min(1.0, max(0.0, (end + ramp - time) / ramp))
        total += min(rise, fall)
    return min(1.0, total)


def duck_level(spans: Sequence[tuple[float, float]], duck_gain: float, time: float) -> float:
    return 1 - (1 - duck_gain) * duck_presence(spans, time)
