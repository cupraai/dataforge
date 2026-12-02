"""Pixel measurements for the training-quality check; each reads an array, none reads a file.

Most read the training view: the picture at the size AI-Toolkit trains it, since a fault the
downscale hides never reaches the model. Compression and interlacing read native pixels,
because their patterns sit on the encoder's own grid.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

import cv2
import numpy as np

#: Encoded-value weights: a measure, not a colour conversion.
_LUMA_WEIGHTS = np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)

#: Crete-Roffet's re-blur width: what a blurred picture barely notices.
REBLUR_TAPS = 11
SHARPNESS_TILE = 64
#: Mean neighbour step, on 0..1, below which a tile is too flat to judge focus.
TEXTURE_FLOOR = 0.012
#: The share of judged tiles taken as the in-focus subject.
SHARPEST_SHARE = 0.1
MIN_SHARPEST_TILES = 3
#: Share of that region that must blur the same way for a streak to have a direction.
STREAK_VOTE = 0.75
#: Each step of the detail search shrinks the side by this much.
DETAIL_STEP = 0.8
DETAIL_MIN_SIDE = 160

NOISE_TILE = 32
#: Noise is read where the picture is calmest, so texture does not count as noise.
NOISE_CALM_SHARE = 0.25

#: A flat region touching the border at least this large is a backdrop, not the subject.
BACKDROP_MIN_SHARE = 0.02
BACKDROP_ANALYSIS_SIDE = 256
FLAT_STD = 0.012

#: Clipped means within this of the end, on 0..1, in the brightest or darkest channel.
CLIP_MARGIN = 4 / 255

BAR_ROW_STD = 0.012
BAR_ROW_DRIFT = 0.02
#: A bar ends at a hard edge: this share of the next row differs from the bar's colour.
BAR_EDGE_SHARE = 0.5
BAR_EDGE_STEP = 0.06

_NOISE_KERNEL = np.array([[1, -2, 1], [-2, 4, -2], [1, -2, 1]], dtype=np.float32)
#: Immerkaer's scale from the mean absolute response to the noise's standard deviation.
_NOISE_SCALE = math.sqrt(math.pi / 2) / 6

_DIRECTIONS = ("horizontal", "vertical", "diagonal", "antidiagonal")


def luma(rgb: np.ndarray) -> np.ndarray:
    """0..1."""
    return (rgb.astype(np.float32) @ _LUMA_WEIGHTS) / 255.0


def training_size(width: int, height: int, resolution: int) -> tuple[int, int]:
    """AI-Toolkit's bucket area cap; a smaller picture trains at its own size."""
    scale = min(1.0, resolution / math.sqrt(width * height))
    return max(1, round(width * scale)), max(1, round(height * scale))


def training_view(rgb: np.ndarray, resolution: int) -> np.ndarray:
    height, width = rgb.shape[:2]
    size = training_size(width, height, resolution)
    if size == (width, height):
        return rgb
    return cv2.resize(rgb, size, interpolation=cv2.INTER_AREA)


def shrunk(image: np.ndarray, side: int) -> np.ndarray:
    """At most `side` on the longer edge."""
    height, width = image.shape[:2]
    scale = side / max(width, height)
    if scale >= 1:
        return image
    size = (max(1, round(width * scale)), max(1, round(height * scale)))
    return cv2.resize(image, size, interpolation=cv2.INTER_AREA)


def _tile_sums(values: np.ndarray, tile: int) -> np.ndarray:
    """Per whole tile; a ragged edge is left out."""
    rows, cols = values.shape[0] // tile, values.shape[1] // tile
    if rows == 0 or cols == 0:
        return np.zeros((0, 0), dtype=np.float64)
    trimmed = values[: rows * tile, : cols * tile].astype(np.float64)
    return trimmed.reshape(rows, tile, cols, tile).sum(axis=(1, 3))


def _steps(plane: np.ndarray, direction: str) -> np.ndarray:
    """Absolute neighbour differences, cropped to a shape every direction shares."""
    if direction == "horizontal":
        step = plane[1:, 1:] - plane[1:, :-1]
    elif direction == "vertical":
        step = plane[1:, 1:] - plane[:-1, 1:]
    elif direction == "diagonal":
        step = plane[1:, 1:] - plane[:-1, :-1]
    else:
        step = plane[1:, :-1] - plane[:-1, 1:]
    return np.abs(step)


def _reblurred(plane: np.ndarray, direction: str) -> np.ndarray:
    taps = REBLUR_TAPS
    if direction == "horizontal":
        return cv2.blur(plane, (taps, 1), borderType=cv2.BORDER_REFLECT)
    if direction == "vertical":
        return cv2.blur(plane, (1, taps), borderType=cv2.BORDER_REFLECT)
    kernel = np.eye(taps, dtype=np.float32) / taps
    if direction == "antidiagonal":
        kernel = np.fliplr(kernel).copy()
    return cv2.filter2D(plane, -1, kernel, borderType=cv2.BORDER_REFLECT)


@dataclass(frozen=True)
class Sharpness:
    """Blur is Crete-Roffet's: 0 is crisp, 1 is a picture a re-blur cannot soften further."""

    #: Of the sharpest region, in its sharpest direction: focus or a soft source.
    blur: float
    #: Of the same region, in its blurriest direction.
    streak: float
    #: The blurriest direction most of that region shares; ``None`` without a majority.
    streak_direction: str | None
    #: False when too little of the picture has texture to judge.
    judged: bool


def sharpness(plane: np.ndarray) -> Sharpness:
    """``plane`` is 0..1 luma."""
    plane = plane.astype(np.float32, copy=False)
    tile = SHARPNESS_TILE
    sums: list[np.ndarray] = []
    blurs: list[np.ndarray] = []
    for direction in _DIRECTIONS:
        steps = _steps(plane, direction)
        softened = _steps(_reblurred(plane, direction), direction)
        lost = np.maximum(0.0, steps - softened)
        step_sum = _tile_sums(steps, tile)
        lost_sum = _tile_sums(lost, tile)
        sums.append(step_sum)
        with np.errstate(divide="ignore", invalid="ignore"):
            blurs.append(np.where(step_sum > 0, 1.0 - lost_sum / step_sum, 1.0))

    if sums[0].size == 0:
        return Sharpness(blur=0.0, streak=0.0, streak_direction=None, judged=False)

    per_direction = np.stack([blur.ravel() for blur in blurs], axis=1)
    texture = np.mean([step.ravel() for step in sums], axis=0) / (tile * tile)
    judged = texture >= TEXTURE_FLOOR
    if judged.sum() < MIN_SHARPEST_TILES:
        return Sharpness(blur=0.0, streak=0.0, streak_direction=None, judged=False)

    candidates = per_direction[judged]
    crisp = candidates.min(axis=1)
    count = max(MIN_SHARPEST_TILES, math.ceil(len(crisp) * SHARPEST_SHARE))
    region = candidates[np.argsort(crisp)[:count]]

    blurriest = region.argmax(axis=1)
    votes = np.bincount(blurriest, minlength=len(_DIRECTIONS))
    leader = int(votes.argmax())
    direction = _DIRECTIONS[leader] if votes[leader] >= STREAK_VOTE * len(region) else None
    return Sharpness(
        blur=float(np.median(region.min(axis=1))),
        streak=float(np.median(region.max(axis=1))),
        streak_direction=direction,
        judged=True,
    )


def detail_side(rgb: np.ndarray, blur_limit: float, band_floor: float) -> int | None:
    """The largest side, in steps down from this one, at which the picture is crisp."""
    height, width = rgb.shape[:2]
    side = math.sqrt(width * height)
    scale = 1.0
    while side * scale * DETAIL_STEP >= DETAIL_MIN_SIDE:
        scale *= DETAIL_STEP
        size = (max(1, round(width * scale)), max(1, round(height * scale)))
        smaller = cv2.resize(rgb, size, interpolation=cv2.INTER_AREA)
        plane = luma(smaller)
        measured = sharpness(plane)
        band = high_band(plane)
        if not measured.judged or (
            measured.blur <= blur_limit and (band is None or band >= band_floor)
        ):
            return round(side * scale)
    return None


SPECTRUM_TILE = 128
SPECTRUM_TILES = 16


def high_band(plane: np.ndarray) -> float | None:
    """Power in the top octave against the one below it, over the most textured tiles.

    An upscaled picture has almost nothing in the top octave; a sharp one keeps a share
    near the octave below. ``None`` when the picture is too small or too flat.
    """
    plane = plane.astype(np.float32, copy=False)
    tile = SPECTRUM_TILE
    rows, cols = plane.shape[0] // tile, plane.shape[1] // tile
    if rows * cols == 0:
        return None
    gradient = np.abs(np.diff(plane, axis=1))[: rows * tile, : cols * tile - 1]
    energy = _tile_sums(np.pad(gradient, ((0, 0), (0, 1))), tile).ravel()
    order = np.argsort(energy)[::-1][:SPECTRUM_TILES]
    if energy[order[0]] / (tile * tile) < TEXTURE_FLOOR:
        return None
    window = np.outer(np.hanning(tile), np.hanning(tile)).astype(np.float32)
    frequency = np.fft.fftfreq(tile)
    radius = np.hypot(frequency[:, None], frequency[None, :]) / 0.5
    top = (radius >= 0.5) & (radius <= 1.0)
    below = (radius >= 0.25) & (radius < 0.5)
    ratios = []
    for index in order:
        row, col = divmod(int(index), cols)
        patch = plane[row * tile : (row + 1) * tile, col * tile : (col + 1) * tile]
        power = np.abs(np.fft.fft2((patch - patch.mean()) * window)) ** 2
        mid = float(power[below].sum())
        if mid > 0:
            ratios.append(float(power[top].sum()) / mid)
    return float(np.median(ratios)) if ratios else None


def noise_level(rgb: np.ndarray) -> tuple[float, float]:
    """Luma and chroma noise, in 8-bit levels, from the calmest tiles."""
    ycc = cv2.cvtColor(rgb, cv2.COLOR_RGB2YCrCb).astype(np.float32)
    luma_plane = ycc[..., 0]
    gradient = np.abs(cv2.Sobel(luma_plane, cv2.CV_32F, 1, 0)) + np.abs(
        cv2.Sobel(luma_plane, cv2.CV_32F, 0, 1)
    )
    calm_tiles = _tile_sums(gradient, NOISE_TILE).ravel()
    if calm_tiles.size == 0:
        return 0.0, 0.0
    calm = calm_tiles <= np.quantile(calm_tiles, NOISE_CALM_SHARE)

    def sigma(plane: np.ndarray) -> float:
        response = np.abs(cv2.filter2D(plane, -1, _NOISE_KERNEL, borderType=cv2.BORDER_REFLECT))
        means = _tile_sums(response, NOISE_TILE).ravel() / (NOISE_TILE * NOISE_TILE)
        return float(np.median(means[calm]) * _NOISE_SCALE)

    return sigma(luma_plane), max(sigma(ycc[..., 1]), sigma(ycc[..., 2]))


def blockiness(plane: np.ndarray) -> float:
    """How much stronger steps are on one 8-pixel grid than off it; 1 is no grid."""
    plane = plane.astype(np.float32, copy=False)
    ratios = []
    for axis in (0, 1):
        steps = np.abs(np.diff(plane, axis=axis)).mean(axis=1 - axis)
        if steps.size < 64:
            return 1.0
        # A median, so a few strong edges such as a bar's do not read as a grid.
        phases = np.sort([float(np.median(steps[offset::8])) for offset in range(8)])
        # Against the runner-up, so a 2- or 4-pixel rhythm such as a pixel-doubling upscale
        # is no grid; a mostly flat picture has no runner-up to judge against.
        runner_up = float(phases[-2])
        if float(np.median(phases)) <= 1e-6:
            return 1.0
        ratios.append(float(phases[-1]) / runner_up)
    return float(np.mean(ratios))


def comb_gaps(rgb: np.ndarray) -> tuple[float, int]:
    """Share of empty levels inside each channel's occupied range, and the widest range.

    Per channel: mixing channels into brightness fills the gaps a levels stretch leaves.
    """
    results = [_channel_gaps(rgb[..., channel]) for channel in range(3)]
    return float(np.mean([gaps for gaps, _ in results])), max(span for _, span in results)


def _channel_gaps(channel: np.ndarray) -> tuple[float, int]:
    histogram = np.bincount(channel.ravel(), minlength=256)
    total = histogram.sum()
    if total == 0:
        return 0.0, 0
    cumulative = np.cumsum(histogram) / total
    low = int(np.searchsorted(cumulative, 0.005))
    high = int(np.searchsorted(cumulative, 0.995))
    span = high - low + 1
    if span < 3:
        return 0.0, span
    inside = histogram[low : high + 1]
    return float((inside == 0).sum()) / span, span


def colour_count(rgb: np.ndarray, cap: int) -> int:
    """Distinct colours, counted up to ``cap`` only."""
    packed = (
        rgb[..., 0].astype(np.uint32) << 16
        | rgb[..., 1].astype(np.uint32) << 8
        | rgb[..., 2].astype(np.uint32)
    ).ravel()
    sample = packed[:: max(1, packed.size // 2_000_000)]
    return min(cap + 1, int(np.unique(sample).size))


def _flat_mask(plane: np.ndarray) -> np.ndarray:
    mean = cv2.blur(plane, (5, 5))
    square = cv2.blur(plane * plane, (5, 5))
    deviation = np.sqrt(np.maximum(square - mean * mean, 0.0))
    return deviation < FLAT_STD


def backdrop_mask(rgb: np.ndarray) -> np.ndarray:
    """Flat regions that touch the border, at the size of ``rgb``."""
    small = shrunk(rgb, BACKDROP_ANALYSIS_SIDE)
    flat = _flat_mask(luma(small)).astype(np.uint8)
    count, labels, stats, _ = cv2.connectedComponentsWithStats(flat, connectivity=8)
    area = flat.size
    border = np.unique(np.concatenate([labels[0], labels[-1], labels[:, 0], labels[:, -1]]))
    keep = np.zeros(count, dtype=bool)
    for label in border:
        if label != 0 and stats[label, cv2.CC_STAT_AREA] >= BACKDROP_MIN_SHARE * area:
            keep[label] = True
    mask = keep[np.asarray(labels, dtype=np.intp)].astype(np.uint8)
    full = cv2.resize(mask, (rgb.shape[1], rgb.shape[0]), interpolation=cv2.INTER_NEAREST)
    return full.astype(bool)


@dataclass(frozen=True)
class Exposure:
    """Over the subject: the backdrop is left out, so a white studio wall is not blown."""

    median: float
    low: float
    high: float
    #: Share of the subject at the brightest or darkest code.
    blown: float
    crushed: float
    #: The largest single blown or crushed patch, as a share of the whole picture.
    blown_patch: float
    crushed_patch: float


def _largest_patch(mask: np.ndarray) -> float:
    if not mask.any():
        return 0.0
    small = shrunk(mask.astype(np.uint8) * 255, 512) > 127
    count, _, stats, _ = cv2.connectedComponentsWithStats(small.astype(np.uint8), connectivity=8)
    if count <= 1:
        return 0.0
    return float(stats[1:, cv2.CC_STAT_AREA].max()) / small.size


def exposure(rgb: np.ndarray) -> Exposure:
    subject = ~backdrop_mask(rgb)
    if subject.mean() < 0.05:
        subject = np.ones(rgb.shape[:2], dtype=bool)
    plane = luma(rgb)
    brightest = rgb.max(axis=2).astype(np.float32) / 255.0
    darkest = rgb.min(axis=2).astype(np.float32) / 255.0
    blown = subject & (brightest >= 1.0 - CLIP_MARGIN) & (plane >= 0.9)
    crushed = subject & (darkest <= CLIP_MARGIN) & (plane <= 0.02)
    low, median, high = np.quantile(plane[subject], (0.01, 0.5, 0.99))
    count = max(1, int(subject.sum()))
    return Exposure(
        median=float(median),
        low=float(low),
        high=float(high),
        blown=float(blown.sum()) / count,
        crushed=float(crushed.sum()) / count,
        blown_patch=_largest_patch(blown),
        crushed_patch=_largest_patch(crushed),
    )


@dataclass(frozen=True)
class Bars:
    """Uniform bands at each edge, as a share of the side they cut into."""

    top: float = 0.0
    bottom: float = 0.0
    left: float = 0.0
    right: float = 0.0


def _bar_rows(pixels: np.ndarray) -> int:
    """Uniform rows from the top that end at an edge across the picture."""
    first = pixels[0].mean(axis=0)
    rows = 0
    for row in pixels:
        if row.std(axis=0).max() > BAR_ROW_STD:
            break
        if np.abs(row.mean(axis=0) - first).max() > BAR_ROW_DRIFT:
            break
        rows += 1
    if rows == 0 or rows >= len(pixels):
        return 0
    edge = np.abs(pixels[rows] - first).max(axis=1)
    return rows if float((edge > BAR_EDGE_STEP).mean()) >= BAR_EDGE_SHARE else 0


def bars(rgb: np.ndarray) -> Bars:
    pixels = shrunk(rgb, 512).astype(np.float32) / 255.0
    height, width = pixels.shape[:2]
    sideways = pixels.transpose(1, 0, 2)
    return Bars(
        top=_bar_rows(pixels) / height,
        bottom=_bar_rows(pixels[::-1]) / height,
        left=_bar_rows(sideways) / width,
        right=_bar_rows(sideways[::-1]) / width,
    )


@dataclass(frozen=True)
class Chroma:
    """On 0..1: how colourful the most colourful pixels are, and how far colours spread."""

    peak: float
    spread: float
    mean: float


def chroma(rgb: np.ndarray) -> Chroma:
    ycc = cv2.cvtColor(shrunk(rgb, 512), cv2.COLOR_RGB2YCrCb).astype(np.float32) / 255.0
    cr = ycc[..., 1] - 0.5
    cb = ycc[..., 2] - 0.5
    magnitude = np.sqrt(cr * cr + cb * cb)
    return Chroma(
        peak=float(np.quantile(magnitude, 0.99)),
        spread=float(max(cr.std(), cb.std())),
        mean=float(magnitude.mean()),
    )


def combing(plane: np.ndarray) -> float:
    """Row-to-row zigzag against the same-field curve; above 1, the two fields disagree."""
    plane = plane.astype(np.float32, copy=False)
    if plane.shape[0] < 8:
        return 0.0
    adjacent = np.abs(plane[:-2] - 2 * plane[1:-1] + plane[2:]).mean()
    same_field = np.abs(plane[:-4] - 2 * plane[2:-2] + plane[4:]).mean()
    return float(adjacent / same_field) if same_field > 1e-6 else 0.0
