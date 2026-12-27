"""Check quality's findings: each measurement judged at the size and rate AI-Toolkit trains.

Thresholds were set on a few thousand curated training files plus synthetic faults (blur,
noise, JPEG, upscales, bars, cuts, fades, freezes, flicker); a clean file trips about 1 in 100.
"""

from __future__ import annotations

import io
import math
from collections.abc import Sequence
from dataclasses import dataclass, field
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageOps, UnidentifiedImageError

from dataforge.assets.constants import GIF_EXTENSION, WEBP_EXTENSION
from dataforge.modules.review import quality_metrics as qm
from dataforge.modules.review.constants import QUALITY_CHECK_LABELS, TRAINER_IMAGE_EXTENSIONS
from dataforge.modules.review.quality_video import (
    MAX_PLAUSIBLE_FPS,
    OpenCvClip,
    Timeline,
    VideoProbe,
)
from dataforge.modules.review.wire import QualityCheck, QualityFinding, QualitySeverity

#: Below this share of the target side a file teaches little detail.
LOW_RESOLUTION_ERROR = 0.5
LOW_RESOLUTION_WARNING = 0.85
EXTREME_ASPECT = 3.0

#: Crete-Roffet blur of the sharpest region; a clean training picture stays under 0.28.
SOFT_BLUR = 0.30
SOFT_BLUR_SEVERE = 0.42
#: Top-octave power against the octave below; a 2x upscale lands near 0.06, a crisp file at 0.3.
SOFT_HIGH_BAND = 0.05
SOFT_HIGH_BAND_SEVERE = 0.015
#: Where the detail search calls a smaller copy crisp.
CRISP_BLUR = 0.22
CRISP_HIGH_BAND = 0.10
MOTION_STREAK = 0.45
MOTION_GAP = 0.25

#: In 8-bit levels at training size; a clean photo measures under 2.
NOISE_LUMA = 3.0
NOISE_CHROMA = 2.5

BLOCKY = 1.35
BLOCKY_SEVERE = 1.8
#: How much of the native width training keeps for the blocks to still show.
BLOCKY_MIN_SCALE = 0.5
BLOCKY_SEVERE_SCALE = 0.7
JPEG_QUALITY_LOW = 50
JPEG_QUALITY_SEVERE = 30
#: Above this a grid the measure finds on smooth content is statistical, not visible.
JPEG_QUALITY_HIGH = 85
#: Native crop for the grid measure: the grid is the same everywhere.
BLOCK_CROP = 2048

POSTERIZED_GAPS = 0.25
POSTERIZED_MIN_SPAN = 48
PALETTE_COLORS = 256

BAR_MIN_SHARE = 0.02

DARK_MEDIAN = 0.15
DARK_HIGH = 0.6
BRIGHT_MEDIAN = 0.85
BRIGHT_LOW = 0.45
LOW_CONTRAST_SPAN = 0.45
BLOWN_SHARE = 0.10
BLOWN_PATCH = 0.04
CRUSHED_SHARE = 0.15
CRUSHED_PATCH = 0.06
MONOCHROME_PEAK = 0.03
TONED_SPREAD = 0.012

TRANSPARENT_SHARE = 0.005
#: A profile that moves a test colour further than this, in 8-bit levels, is not sRGB.
PROFILE_SHIFT = 6

VIDEO_SAMPLE_FRAMES = 6
#: Share of sampled frames that must show a bar for the clip to have one.
BAR_FRAME_SHARE = 0.6
#: Two frames must comb, so one fast pan cannot flag a progressive clip (those stay under 0.65).
COMBING = 1.0
COMBING_SECOND = 0.8
LOW_FRAME_RATE_SHARE = 0.9
#: Pixel aspect further than this from square trains visibly squeezed.
ANAMORPHIC_TOLERANCE = 0.02
#: Bits per trained pixel per frame; a clean clip carries over 0.06.
LOW_BITRATE = 0.025
#: Mean change between frames at thumbnail size, in 8-bit levels; a typical clip moves about 2.
STATIC_CHANGE = 0.3
STATIC_PEAK = 0.8
REPEAT_CHANGE = 0.05
#: A clip doubled up from half its rate repeats about half its frames.
REPEATED_SHARE = 0.3
FROZEN_SECONDS = 0.5
FADE_FLOOR = 0.3
FADE_DARK = 0.1
FADE_SECONDS = 0.1
#: Typical brightness jump against the neighbouring frames' mean, relative to the clip's level;
#: clean clips stay under 0.006, flickering ones start near 0.12.
FLICKER = 0.03
IRREGULAR_SHARE = 0.05
RATE_MISMATCH = 0.05

_STANDARD_LUMA_TABLE = (
    16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55,
    14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
    18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92,
    49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
)  # fmt: skip
_CHECK_ORDER = {check: index for index, check in enumerate(QUALITY_CHECK_LABELS)}
_STREAKS = {
    "horizontal": "sideways",
    "vertical": "up and down",
    "diagonal": "diagonally",
    "antidiagonal": "diagonally",
}


@dataclass(frozen=True)
class QualityTarget:
    resolution: int
    video_resolution: int
    fps: int
    min_seconds: float
    max_seconds: float


@dataclass
class _Findings:
    items: dict[str, QualityFinding] = field(default_factory=dict)

    def add(self, check: QualityCheck, severity: QualitySeverity, message: str) -> None:
        # The first word on a check stands; later passes only add new kinds.
        self.items.setdefault(
            check, QualityFinding(check=check, severity=severity, message=message)
        )

    def sorted(self) -> list[QualityFinding]:
        return sorted(
            self.items.values(),
            key=lambda finding: (finding.severity != "error", _CHECK_ORDER[finding.check]),
        )


def _percent(share: float) -> str:
    return f"{round(share * 100)}%"


def _size(width: int, height: int) -> str:
    return f"{width} \N{MULTIPLICATION SIGN} {height}"


def jpeg_quality(image: Image.Image) -> int | None:
    """The IJG quality the luma table matches, from its sum so zigzag order does not matter."""
    tables = getattr(image, "quantization", None)
    if not isinstance(tables, dict) or 0 not in tables:
        return None
    table = list(tables[0])
    if len(table) != len(_STANDARD_LUMA_TABLE):
        return None
    scale = 100 * sum(table) / sum(_STANDARD_LUMA_TABLE)
    quality = (200 - scale) / 2 if scale <= 100 else 5000 / scale
    return round(min(100.0, max(1.0, quality)))


def _profile_name(image: Image.Image) -> str | None:
    """The embedded profile's name when it is not sRGB in effect; ``None`` otherwise."""
    icc = image.info.get("icc_profile")
    if not icc or image.mode not in ("RGB", "RGBA"):
        return None
    try:
        from PIL import ImageCms

        embedded = ImageCms.ImageCmsProfile(io.BytesIO(icc))
        transform = ImageCms.buildTransform(embedded, ImageCms.createProfile("sRGB"), "RGB", "RGB")
        probe = np.array(
            [
                [
                    [255, 0, 0],
                    [0, 255, 0],
                    [0, 0, 255],
                    [255, 255, 0],
                    [128, 128, 128],
                    [40, 90, 200],
                ]
            ],
            dtype=np.uint8,
        )
        moved = np.asarray(ImageCms.applyTransform(Image.fromarray(probe), transform))
    except Exception:
        # littlecms refuses some profiles; an unreadable one is not worth a finding.
        return None
    if int(np.abs(moved.astype(np.int16) - probe).max()) <= PROFILE_SHIFT:
        return None
    try:
        name = ImageCms.getProfileDescription(embedded).strip()
    except Exception:
        name = ""
    return name or "non-sRGB"


def _alpha(image: Image.Image) -> np.ndarray | None:
    if image.mode in ("RGBA", "LA", "PA") or "transparency" in image.info:
        return np.asarray(image.convert("RGBA"))[..., 3]
    return None


def _trains_as(rgb: np.ndarray, hidden: np.ndarray) -> str:
    """What dropping alpha shows: the colors stored under fully transparent pixels."""
    level = float(qm.luma(rgb[hidden][None, ...]).mean()) if hidden.any() else 0.0
    if level < 0.1:
        return "black"
    if level > 0.9:
        return "white"
    return "the hidden colors stored under them"


def _check_geometry(found: _Findings, width: int, height: int, resolution: int) -> None:
    trained = qm.training_size(width, height, resolution)
    ratio = math.sqrt(width * height) / resolution
    if ratio < LOW_RESOLUTION_WARNING:
        severity: QualitySeverity = "error" if ratio < LOW_RESOLUTION_ERROR else "warning"
        found.add(
            "low_resolution",
            severity,
            f"Trains at its own {_size(*trained)}, below the {resolution} px target: "
            "AI-Toolkit never enlarges, so it teaches less detail.",
        )
    long_side, short_side = max(width, height), min(width, height)
    if short_side and long_side / short_side > EXTREME_ASPECT:
        shape = "wide" if width > height else "tall"
        found.add(
            "extreme_aspect",
            "warning",
            f"Very {shape} at {long_side / short_side:.1f}:1: few generations use this shape, "
            f"and its short side trains at only {min(trained)} px.",
        )


def _soft_message(view: np.ndarray) -> str:
    trained = round(math.sqrt(view.shape[0] * view.shape[1]))
    detail = qm.detail_side(view, CRISP_BLUR, CRISP_HIGH_BAND)
    if detail is None:
        return "Soft at training size: out of focus or upscaled."
    return (
        f"Soft at training size: detail holds up to about {detail} px, not {trained} px. "
        "Out of focus or upscaled."
    )


def _check_sharpness(found: _Findings, view: np.ndarray, *, motion: bool) -> None:
    plane = qm.luma(view)
    sharp = qm.sharpness(plane)
    if not sharp.judged:
        return
    high = qm.high_band(plane)
    soft = sharp.blur >= SOFT_BLUR or (high is not None and high < SOFT_HIGH_BAND)
    if soft:
        severe = sharp.blur >= SOFT_BLUR_SEVERE or (
            high is not None and high < SOFT_HIGH_BAND_SEVERE
        )
        found.add("soft", "error" if severe else "warning", _soft_message(view))
        return
    streaked = (
        sharp.streak_direction is not None
        and sharp.streak >= MOTION_STREAK
        and sharp.streak - sharp.blur >= MOTION_GAP
    )
    if motion and streaked and sharp.streak_direction is not None:
        found.add(
            "motion_blur",
            "warning",
            f"Motion blur, streaked {_STREAKS[sharp.streak_direction]}: the LoRA learns the smear.",
        )


def _check_noise(found: _Findings, luma_noise: float, chroma_noise: float) -> None:
    parts = []
    if luma_noise >= NOISE_LUMA:
        parts.append(f"grain about {luma_noise:.1f} levels")
    if chroma_noise >= NOISE_CHROMA:
        parts.append(f"color noise about {chroma_noise:.1f} levels")
    if parts:
        found.add(
            "noise", "warning", f"Noisy at training size ({', '.join(parts)}): the LoRA learns it."
        )


def _bar_sentence(sides: qm.Bars, dimension: str) -> str | None:
    pairs = (
        ("top", sides.top, "height"),
        ("bottom", sides.bottom, "height"),
        ("left", sides.left, "width"),
        ("right", sides.right, "width"),
    )
    present = [(name, share, axis) for name, share, axis in pairs if share >= BAR_MIN_SHARE]
    if not present:
        return None
    names = " and ".join(name for name, _, _ in present)
    largest = max(share for _, share, _ in present)
    return (
        f"Uniform bars at the {names} (up to {_percent(largest)} of the {present[0][2]}): "
        f"they train as part of the {dimension}. Crop them."
    )


def _check_exposure(found: _Findings, exposure: qm.Exposure) -> None:
    span = exposure.high - exposure.low
    if exposure.median < DARK_MEDIAN and exposure.high < DARK_HIGH:
        found.add(
            "dark",
            "warning",
            f"Very dark: half of it is below {_percent(exposure.median)} brightness.",
        )
    elif exposure.median > BRIGHT_MEDIAN and exposure.low > BRIGHT_LOW:
        found.add(
            "bright",
            "warning",
            f"Washed out: almost nothing is darker than {_percent(exposure.low)}.",
        )
    # A dark or washed-out file always spans little; that finding already says so.
    elif span < LOW_CONTRAST_SPAN:
        found.add(
            "low_contrast",
            "warning",
            f"Low contrast: brightness spans only {_percent(span)} of the range, "
            "like haze or ungraded log footage.",
        )
    if exposure.blown >= BLOWN_SHARE and exposure.blown_patch >= BLOWN_PATCH:
        found.add(
            "blown_highlights",
            "warning",
            f"Blown highlights: {_percent(exposure.blown)} of the subject is pure white.",
        )
    if exposure.crushed >= CRUSHED_SHARE and exposure.crushed_patch >= CRUSHED_PATCH:
        found.add(
            "crushed_shadows",
            "warning",
            f"Crushed shadows: {_percent(exposure.crushed)} of the subject is pure black.",
        )


def _check_colour(found: _Findings, chroma: qm.Chroma) -> bool:
    """Whether the picture is monochrome."""
    if chroma.peak < MONOCHROME_PEAK:
        found.add(
            "monochrome",
            "warning",
            "Black and white: among color files it teaches the LoRA to drop color.",
        )
        return True
    if chroma.spread < TONED_SPREAD:
        found.add(
            "monochrome",
            "warning",
            "A single color tone, like sepia: among color files it teaches the LoRA to drop color.",
        )
        return True
    return False


def _check_compression(found: _Findings, rgb: np.ndarray, kept: float, quality: int | None) -> None:
    height, width = rgb.shape[:2]
    top, left = max(0, height // 2 - BLOCK_CROP // 2), max(0, width // 2 - BLOCK_CROP // 2)
    crop = rgb[top : top + BLOCK_CROP, left : left + BLOCK_CROP]
    grid = qm.blockiness(cv2.cvtColor(crop, cv2.COLOR_RGB2GRAY).astype(np.float32))
    if kept < BLOCKY_MIN_SCALE:
        return
    low_quality = quality is not None and quality < JPEG_QUALITY_LOW
    high_quality = quality is not None and quality >= JPEG_QUALITY_HIGH
    if (grid < BLOCKY or high_quality) and not low_quality:
        return
    severe = (grid >= BLOCKY_SEVERE and kept >= BLOCKY_SEVERE_SCALE) or (
        quality is not None and quality < JPEG_QUALITY_SEVERE
    )
    detail = f" (JPEG quality about {quality})" if quality is not None else ""
    found.add(
        "compression",
        "error" if severe else "warning",
        f"Heavy compression{detail}: blocks and ringing survive at training size.",
    )


def check_image_file(path: Path, target: QualityTarget) -> list[QualityFinding]:
    found = _Findings()
    suffix = path.suffix.lower()
    if path.name.startswith("."):
        found.add("trainer_skips", "error", "AI-Toolkit skips files whose name starts with a dot.")
        return found.sorted()
    if suffix == GIF_EXTENSION:
        found.add(
            "trainer_skips",
            "error",
            "AI-Toolkit skips GIFs. Convert it to MP4 to train its motion.",
        )
        return found.sorted()
    if suffix not in TRAINER_IMAGE_EXTENSIONS:
        found.add(
            "trainer_skips",
            "error",
            f"AI-Toolkit trains only JPG, PNG and WebP images and skips this {suffix} file.",
        )
        return found.sorted()

    try:
        with Image.open(path) as opened:
            image = opened
            image.load()
            quality = jpeg_quality(image) if image.format == "JPEG" else None
            profile = _profile_name(image)
            frames = getattr(image, "n_frames", 1) if getattr(image, "is_animated", False) else 1
            mode = image.mode
            alpha = _alpha(image)
            palette_mode = mode in ("P", "PA")
            upright = ImageOps.exif_transpose(image)
            rgb = np.asarray(upright.convert("RGB"))
            if alpha is not None and upright is not image:
                alpha = np.asarray(upright.convert("RGBA"))[..., 3]
    except Image.DecompressionBombError:
        found.add(
            "unreadable",
            "error",
            "Too many pixels for Pillow to open, so AI-Toolkit cannot load it either.",
        )
        return found.sorted()
    except UnidentifiedImageError:
        found.add(
            "unreadable", "error", f"Not a readable image: damaged, or not really a {suffix} file."
        )
        return found.sorted()
    except (OSError, ValueError) as exc:
        # Pillow's messages can name the path, which the sidecar should not store.
        if "truncated" in str(exc):
            found.add(
                "truncated", "error", "The file is cut short, so part of the picture is missing."
            )
        else:
            found.add("unreadable", "error", "Cannot be decoded: the file is damaged.")
        return found.sorted()

    height, width = rgb.shape[:2]
    _check_geometry(found, width, height, target.resolution)

    if frames > 1:
        # FFmpeg reads animated WebP, so it converts like a GIF; other formats stay as they are.
        convert = " Convert it to MP4 to train its motion." if suffix == WEBP_EXTENSION else ""
        found.add(
            "animated",
            "warning",
            f"Animated with {frames} frames: AI-Toolkit trains only the first.{convert}",
        )
    if mode == "CMYK":
        found.add(
            "cmyk",
            "warning",
            "CMYK colors: AI-Toolkit converts them without the color profile, so colors shift.",
        )
    elif profile is not None:
        found.add(
            "color_profile",
            "warning",
            f"Tagged with the {profile} color profile, which AI-Toolkit ignores: "
            "it trains different colors than you see here.",
        )
    if alpha is not None:
        hidden = alpha < 250
        share = float(hidden.mean())
        if share >= TRANSPARENT_SHARE:
            found.add(
                "transparency",
                "warning",
                f"{_percent(share)} is transparent; AI-Toolkit drops transparency, so those "
                f"areas train as {_trains_as(rgb, alpha < 16)}.",
            )

    view = qm.training_view(rgb, target.resolution)
    kept = view.shape[1] / width
    _check_sharpness(found, view, motion=True)
    _check_compression(found, rgb, kept, quality)
    _check_noise(found, *qm.noise_level(view))

    monochrome = _check_colour(found, qm.chroma(view))
    # Native and opaque pixels only: shrinking blends new colors in, and a transparent area's
    # flat fill would read as a gap. A palette leaves level gaps too, and grey has 256 levels.
    opaque = rgb if alpha is None or not (alpha >= 250).any() else rgb[alpha >= 250][None, ...]
    colors = qm.colour_count(opaque, PALETTE_COLORS)
    if colors <= PALETTE_COLORS and not monochrome:
        source = "a GIF-style palette" if palette_mode else "the file"
        found.add(
            "palette", "warning", f"Only {colors} colors in {source}: smooth gradients show bands."
        )
    else:
        gaps, span = qm.comb_gaps(opaque)
        if gaps >= POSTERIZED_GAPS and span >= POSTERIZED_MIN_SPAN:
            found.add(
                "posterized",
                "warning",
                f"Banding: {_percent(gaps)} of the levels are missing, so gradients step "
                "instead of blending.",
            )

    bars = _bar_sentence(qm.bars(view), "picture")
    if bars:
        found.add("borders", "warning", bars)
    _check_exposure(found, qm.exposure(view))
    return found.sorted()


@dataclass(frozen=True)
class FrameRhythm:
    """When each frame starts, from the container."""

    starts: Sequence[float]


def _video_basics(
    found: _Findings, probe: VideoProbe, clip: OpenCvClip, target: QualityTarget
) -> None:
    wide, high = probe.sample_aspect or (1, 1)
    if high and abs(wide / high - 1) > ANAMORPHIC_TOLERANCE:
        look = "squeezed" if wide > high else "stretched"
        found.add(
            "anamorphic",
            "error",
            f"Non-square pixels (SAR {wide}:{high}): AI-Toolkit ignores the shape flag, so "
            f"the picture trains {look}.",
        )
    _check_geometry(found, clip.width, clip.height, target.video_resolution)

    seconds = clip.seconds
    if round(seconds, 1) < target.min_seconds:
        found.add(
            "too_short",
            "warning",
            f"Only {seconds:.1f} s long, under the {target.min_seconds:g} s minimum.",
        )
    elif round(seconds, 1) > target.max_seconds:
        frames = int(seconds * target.fps)
        found.add(
            "too_long",
            "warning",
            f"{seconds:.1f} s long: with auto frame count it trains as about {frames} frames. "
            "Trim it or split it into clips.",
        )
    if clip.fps < target.fps * LOW_FRAME_RATE_SHARE:
        found.add(
            "low_frame_rate",
            "warning",
            f"{clip.fps:.0f} fps, below the {target.fps} fps it trains at: AI-Toolkit repeats "
            "frames, so motion stutters.",
        )

    if probe.transfer in ("smpte2084", "arib-std-b67"):
        kind = "PQ" if probe.transfer == "smpte2084" else "HLG"
        found.add(
            "hdr",
            "warning",
            f"HDR ({kind}) video: AI-Toolkit decodes it without tone mapping, so colors train "
            "flat and grey.",
        )
    elif probe.primaries == "bt2020":
        found.add(
            "hdr",
            "warning",
            "Wide-gamut BT.2020 color: AI-Toolkit reads it as ordinary video, so colors train dull.",
        )
    if probe.field_order is not None:
        found.add(
            "interlaced",
            "warning",
            f"Interlaced ({probe.field_order}): moving edges train with comb-like stripes.",
        )


def _run_lengths(flags: np.ndarray) -> int:
    """How many leading entries are set."""
    unset = np.flatnonzero(~flags)
    return int(unset[0]) if unset.size else int(flags.size)


def _flicker(brightness: np.ndarray) -> float:
    """How far a frame's brightness typically sits from its neighbours' mean, relative to the clip.

    A median of the jumps, so a cut or a flash moves it no more than one frame's worth.
    """
    jumps = brightness[1:-1] - (brightness[:-2] + brightness[2:]) / 2
    spread = 1.4826 * float(np.median(np.abs(jumps)))
    return spread / max(float(brightness.mean()), 1e-3)


def _check_timeline(found: _Findings, timeline: Timeline, clip: OpenCvClip) -> None:
    fps = clip.fps or timeline.frame_rate or 24.0
    if timeline.cuts:
        times = ", ".join(f"{index / fps:.1f} s" for index in timeline.cuts[:3])
        more = "" if len(timeline.cuts) <= 3 else f" and {len(timeline.cuts) - 3} more"
        found.add(
            "scene_cut",
            "error",
            f"Hard cut at {times}{more}: it trains as one shot that jumps. Split it at scene "
            "changes.",
        )

    change = np.array(timeline.change, dtype=np.float64)
    if change.size < 2:
        return
    static = (
        float(np.median(change)) < STATIC_CHANGE and float(np.quantile(change, 0.9)) < STATIC_PEAK
    )
    if static:
        found.add("static", "warning", "Barely moves: it trains like a still image.")
    else:
        repeats = change < REPEAT_CHANGE
        head = _run_lengths(repeats)
        tail = _run_lengths(repeats[::-1])
        frozen_frames = max(round(FROZEN_SECONDS * fps), 2)
        if tail >= frozen_frames:
            found.add("frozen", "warning", f"Freezes on its last frame for {tail / fps:.1f} s.")
        elif head >= frozen_frames:
            found.add("frozen", "warning", f"Holds its first frame for {head / fps:.1f} s.")
        inner = repeats[head : len(repeats) - tail]
        if inner.size and float(inner.mean()) >= REPEATED_SHARE:
            found.add(
                "repeated_frames",
                "warning",
                f"{_percent(float(inner.mean()))} of frames repeat the one before, so motion "
                "stutters.",
            )

    brightness = np.array(timeline.brightness, dtype=np.float64)
    if brightness.size >= 7:
        typical = float(np.median(brightness))
        for edge, series in (("in from", brightness), ("out to", brightness[::-1])):
            if series[0] >= min(FADE_DARK, typical * FADE_FLOOR):
                continue
            ramp = int(np.argmax(series >= typical * 0.5))
            if ramp / fps >= FADE_SECONDS:
                found.add("fade", "warning", f"Fades {edge} black over {ramp / fps:.1f} s.")
                break
        level = _flicker(brightness)
        if level >= FLICKER:
            found.add(
                "flicker",
                "warning",
                f"Brightness flickers by about {_percent(level)} from frame to frame.",
            )


def _check_rhythm(found: _Findings, rhythm: FrameRhythm, clip: OpenCvClip) -> None:
    starts = np.array(rhythm.starts, dtype=np.float64)
    if starts.size < 10:
        return
    intervals = np.diff(starts)
    typical = float(np.median(intervals))
    if typical <= 0:
        return
    irregular = float((np.abs(intervals - typical) > 0.25 * typical).mean())
    real_rate = 1 / typical
    mismatch = abs(clip.fps - real_rate) / real_rate
    if irregular >= IRREGULAR_SHARE or mismatch >= RATE_MISMATCH:
        found.add(
            "variable_frame_rate",
            "warning",
            "Variable frame rate: AI-Toolkit assumes evenly spaced frames, so motion speeds "
            "up and slows down.",
        )


def _median(values: Sequence[float]) -> float:
    return float(np.median(np.array(values, dtype=np.float64)))


def _check_frames(
    found: _Findings,
    frames: Sequence[np.ndarray],
    target: QualityTarget,
    probe: VideoProbe,
    clip: OpenCvClip,
    static: bool,
) -> None:
    views = [qm.training_view(frame, target.video_resolution) for frame in frames]
    if not views:
        return
    # The middle frame stands for the clip; motion blur is normal in a moving frame.
    middle = views[len(views) // 2]
    blurs = [qm.sharpness(qm.luma(view)) for view in views]
    judged = [sharp for sharp in blurs if sharp.judged]
    if judged:
        highs = [high for view in views if (high := qm.high_band(qm.luma(view))) is not None]
        blur = _median([sharp.blur for sharp in judged])
        high = _median(highs) if highs else None
        if blur >= SOFT_BLUR or (high is not None and high < SOFT_HIGH_BAND):
            severe = blur >= SOFT_BLUR_SEVERE or (high is not None and high < SOFT_HIGH_BAND_SEVERE)
            found.add("soft", "error" if severe else "warning", _soft_message(middle))

    noise = [qm.noise_level(view) for view in views]
    _check_noise(found, _median([luma for luma, _ in noise]), _median([c for _, c in noise]))

    if "interlaced" not in found.items:
        combs = sorted((qm.combing(qm.luma(frame)) for frame in frames), reverse=True)
        if len(combs) >= 2 and combs[0] >= COMBING and combs[1] >= COMBING_SECOND:
            found.add(
                "interlaced",
                "warning",
                "Interlaced: moving edges show comb-like stripes, and they train in.",
            )

    sides = [qm.bars(view) for view in views]
    agreed = {}
    for name in ("top", "bottom", "left", "right"):
        shares = [getattr(side, name) for side in sides]
        hits = [share for share in shares if share >= BAR_MIN_SHARE]
        agreed[name] = _median(hits) if len(hits) >= BAR_FRAME_SHARE * len(shares) else 0.0
    bars = _bar_sentence(qm.Bars(**agreed), "video")
    if bars:
        found.add("borders", "warning", bars)

    exposures = [qm.exposure(view) for view in views]
    _check_exposure(
        found,
        qm.Exposure(
            median=_median([e.median for e in exposures]),
            low=_median([e.low for e in exposures]),
            high=_median([e.high for e in exposures]),
            blown=_median([e.blown for e in exposures]),
            crushed=_median([e.crushed for e in exposures]),
            blown_patch=_median([e.blown_patch for e in exposures]),
            crushed_patch=_median([e.crushed_patch for e in exposures]),
        ),
    )
    chromas = [qm.chroma(view) for view in views]
    _check_colour(
        found,
        qm.Chroma(
            peak=max(c.peak for c in chromas),
            spread=max(c.spread for c in chromas),
            mean=max(c.mean for c in chromas),
        ),
    )

    # A still clip compresses to almost nothing without losing detail.
    if probe.kbps and clip.fps > 0 and not static:
        width, height = qm.training_size(clip.width, clip.height, target.video_resolution)
        bits = probe.kbps * 1000 / (width * height * clip.fps)
        if bits < LOW_BITRATE:
            found.add(
                "low_bitrate",
                "warning",
                f"Low bitrate ({probe.kbps} kb/s): compression smears detail even at training size.",
            )


def check_video_parts(
    path: Path,
    target: QualityTarget,
    probe: VideoProbe,
    clip: OpenCvClip | None,
    timeline: Timeline | None,
    rhythm: FrameRhythm | None,
) -> list[QualityFinding]:
    """Judges what the reads found; the job does the reading, so tests can hand these in."""
    found = _Findings()
    if path.name.startswith("."):
        found.add("trainer_skips", "error", "AI-Toolkit skips files whose name starts with a dot.")
        return found.sorted()
    if (
        clip is None
        or clip.width <= 0
        or clip.height <= 0
        or not math.isfinite(clip.fps)
        or clip.fps <= 0
        or clip.fps > MAX_PLAUSIBLE_FPS
        or clip.frame_count <= 0
    ):
        found.add(
            "unreadable",
            "error",
            "OpenCV cannot read this video's frame rate or length, and AI-Toolkit plans every "
            "clip with OpenCV. Re-encode it as MP4.",
        )
        return found.sorted()

    _video_basics(found, probe, clip, target)
    if rhythm is not None:
        _check_rhythm(found, rhythm, clip)
    if timeline is not None:
        _check_timeline(found, timeline, clip)
    _check_frames(found, clip.frames, target, probe, clip, "static" in found.items)
    return found.sorted()
