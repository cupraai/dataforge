"""The Adjust wand: tool positions that land the rendered picture inside a natural range."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import NamedTuple

import numpy as np
from PIL import Image

from dataforge.modules.editing.color.adjust import (
    GLOBAL_TOOLS,
    LUMA,
    adjust_pixels,
    linear_to_srgb,
    srgb_to_linear,
    to_oklab,
    tone_curve,
    white_balance_gains,
)
from dataforge.modules.editing.color.skin import skin_map
from dataforge.modules.editing.constants import (
    ADJUST_MAX_HUE,
    AUTO_ADJUST_DEFAULT_AMOUNT,
    COLOR_ADJUST,
)
from dataforge.modules.editing.wire import AutoAdjust, ColorAdjust, EditCropRect, MaskRegion
from dataforge.platform.compute import ComputeExecutor, InlineComputePool
from dataforge.platform.imaging.io import load_image_for_edit

#: Statistics settle long before full resolution.
ANALYSIS_SIDE = 512
VIDEO_ANALYSIS_SIDE = 256
VIDEO_SAMPLE_FRAMES = 8
#: Faces need more pixels than statistics do.
VIDEO_FACE_SIDE = 512
#: A face in fewer sampled frames is a passer-by or a false hit.
VIDEO_FACE_FRAMES = 2
#: The solve reads an even stride of at most this many pixels; colour renders fewer.
SAMPLE_PIXELS = 65536
COLOUR_SAMPLE_PIXELS = 16384

#: Well-exposed footage keeps its median in this band of encoded luminance.
DARK_MEDIAN = 0.34
BRIGHT_MEDIAN = 0.66
#: Every correction lands this far inside its band.
KEY_MARGIN = 0.03
#: Brightening never blows highlights.
HEADROOM_PERCENTILE = 99.0
HEADROOM_TARGET = 0.93
MAX_SUGGESTION = 0.5
#: Dark and bright scenes are often intended.
MAX_EXPOSURE = 0.3
MAX_CONTRAST = 0.3
MAX_VIBRANCE = 0.25
#: Below this a suggestion is noise, and the tool stays at 0.
DEAD_ZONE = 0.03

#: Encoded luminance of face skin. Below the floor any face is underexposed; below the backlit
#: line only when the frame is brighter, so deep skin is not lifted for being deep.
SKIN_FLOOR = 0.24
SKIN_BACKLIT = 0.36
BACKLIT_GAP = 0.2
SKIN_BRIGHT = 0.8
#: A face this many stops brighter or darker than the frame is lit on its own, and holds the
#: key; closer, it shares the frame's light, and a dark or bright frame is an exposure fault.
SUBJECT_STOPS = 2.0
#: Skin share of the frame at which the face alone sets the key; smaller faces blend.
FACE_KEY_SHARE = 0.004
#: Past this share the face decides low-key intent, shadows and harshness.
FACE_LEADS = 0.5
#: A clipped skin channel turns into flat orange once the gamut is fitted.
SKIN_CHANNEL_PERCENTILE = 98.0
SKIN_CHANNEL_MAX = 0.97
SKIN_HARSH = 0.05

#: A floor above this reads as haze.
HAZE_FLOOR = 0.045
HAZE_RAMP = 0.03
BLACK_TARGET = 0.025
#: Whites short of this get a white point, unless a well-exposed face sets a low key.
WHITE_PERCENTILE = 99.5
WHITE_TARGET = 0.93
#: A bright window or a white sheet is meant to be white; only wide clipping is recovered.
CLIPPED_LEVEL = 0.97
CLIPPED_ALLOWANCE = 0.03
HIGHLIGHT_GAIN = 5.0
DEEP_SHADOW_LEVEL = 0.1
DEEP_SHADOW_ALLOWANCE = 0.15
SHADOW_GAIN = 2.0
#: A frame whose middle 90% spans less than this is flat, and contrast stretches it there.
FLAT_SPREAD = 0.68
#: Contrast pivots on mid-grey, so it darkens a dim frame's middle; never below this.
CONTRASTED_MEDIAN = 0.38
#: Past this share of crushed and blown pixels the contrast is harsh.
EXTREME_LOW = 0.04
EXTREME_HIGH = 0.96
HARSH_EXTREMES = 0.08
HARSH_GAIN = 1.5
#: No tone tool moves pure black and white, so they are not counted as clipped.
PINNED_MARGIN = 1.5 / 255
#: Natural colour rarely pins a channel; dark pixels are left out.
PINNED_LOW = 0.35
PINNED_HIGH = 0.95
PINNED_CHANNEL = 0.015
PINNED_ALLOWANCE = 0.05
#: Hasler and Susstrunk's colourfulness of the rendered frame; duller colour is raised to it.
DULL_COLOURFULNESS = 0.15

#: Oklab skin under neutral light: hue in degrees, chroma past which it reads orange or red.
SKIN_HUE_LOW = 28.0
SKIN_HUE_HIGH = 62.0
SKIN_CHROMA_MAX = 0.095
#: Raising dull colour stops once skin reaches this.
SKIN_CHROMA_TARGET = 0.072
#: Skin under deliberate coloured light may carry this much more.
LIT_SKIN_CHROMA = 0.015
SKIN_CHROMA_FLOOR = 0.04
#: Necks, arms and shoulders: pixels this close to the face's colour in Oklab a/b.
SKIN_LIKE_RADIUS = 0.025

#: Light that may stay coloured, in tool units: warm light and pink neon read as intended,
#: a green or blue cast never does.
WARM_LEFTOVER = 0.25
COOL_LEFTOVER = 0.15
MAGENTA_LEFTOVER = 0.3
GREEN_LEFTOVER = 0.05
#: Past this, warm or magenta light is a choice (candles, sunsets, neon); the fix fades out.
DELIBERATE_CAST = 0.6
DELIBERATE_FADE = 0.4
MAX_WHITE_BALANCE = 0.25
#: Cooling a sunset is the worse mistake.
MAX_COOLING = 0.1
MAX_TINT = 0.15
NEUTRAL_SATURATION = 0.15
#: Grey-world needs this share of near-grey pixels, and trusts itself fully at the second.
MIN_NEUTRAL_SHARE = 0.1
FULL_NEUTRAL_SHARE = 0.25
WHITE_BALANCE_ROUNDS = 3
BISECTIONS = 12


class NothingToAnalyseError(ValueError):
    """The crop, masks and transparency leave no pixel to read."""


class AnalysisPixels(NamedTuple):
    """``(n, 3)`` sRGB in 0..1, how much each pixel counts, and 1 where it is face skin."""

    rgb: np.ndarray
    weights: np.ndarray
    skin: np.ndarray


def _clamp(value: float, limit: float = MAX_SUGGESTION) -> float:
    rounded = round(max(-limit, min(limit, value)), 2)
    return 0.0 if abs(rounded) < DEAD_ZONE else rounded


def _weighted_percentile(values: np.ndarray, weights: np.ndarray, percent: float) -> float:
    order = np.argsort(values)
    cumulative = np.cumsum(weights[order])
    index = np.searchsorted(cumulative, percent / 100.0 * cumulative[-1])
    return float(values[order][min(index, len(values) - 1)])


def _weighted_share(mask: np.ndarray, weights: np.ndarray) -> float:
    total = float(weights.sum())
    return float(weights[mask].sum() / total) if total > 0 else 0.0


def _encoded(luminance: np.ndarray, adjust: ColorAdjust) -> np.ndarray:
    return linear_to_srgb(tone_curve(luminance, adjust))


def _landed(encoded: float, adjust: ColorAdjust) -> float:
    """Every tone stage is monotonic, so a percentile of the result is the result of one."""
    return float(_encoded(srgb_to_linear(np.array([encoded])), adjust)[0])


def _solve(encoded: float, target: float, tool: str, fixed: ColorAdjust) -> float:
    """Every stage is monotonic, so the target has one crossing."""
    low, high = -1.0, 1.0
    luminance = srgb_to_linear(np.array([encoded]))
    for _ in range(40):
        middle = (low + high) / 2
        landed = float(_encoded(luminance, fixed.model_copy(update={tool: middle}))[0])
        low, high = (middle, high) if landed < target else (low, middle)
    return (low + high) / 2


def _largest(fits: Callable[[float], bool], high: float) -> float:
    """The largest value in 0..high that fits, for a test that holds up to a point."""
    if fits(high):
        return high
    low = 0.0
    for _ in range(BISECTIONS):
        middle = (low + high) / 2
        low, high = (middle, high) if fits(middle) else (low, middle)
    return low


def _smallest(fits: Callable[[float], bool], high: float) -> float:
    """The smallest value in 0..high that fits, for a test that holds from a point on."""
    if not fits(high):
        return high
    low = 0.0
    for _ in range(BISECTIONS):
        middle = (low + high) / 2
        low, high = (low, middle) if fits(middle) else (middle, high)
    return high


def _lch(linear: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    lab = to_oklab(np.clip(linear, 0.0, None))
    hue = np.degrees(np.arctan2(lab[..., 2], lab[..., 1]))
    return lab[..., 0], np.hypot(lab[..., 1], lab[..., 2]), hue


def _saturation(encoded: np.ndarray) -> np.ndarray:
    high = encoded.max(axis=-1)
    return np.where(high > 0, (high - encoded.min(axis=-1)) / np.maximum(high, 1e-12), 0.0)


@dataclass(frozen=True)
class _Frame:
    """The pixels the wand reads; ``skin`` holds the weights of face skin and 0 elsewhere."""

    rgb: np.ndarray
    linear: np.ndarray
    weights: np.ndarray
    skin: np.ndarray

    @property
    def face(self) -> float:
        """How much the face steers: a tiny face or a stray hit barely counts."""
        share = float(self.skin.sum() / self.weights.sum())
        return min(1.0, share / FACE_KEY_SHARE)


@dataclass(frozen=True)
class _Light:
    """The frame's luminance once the white balance is applied."""

    frame: _Frame
    linear: np.ndarray
    luminance: np.ndarray
    encoded: np.ndarray
    movable: np.ndarray
    _percentiles: dict[tuple[float, bool], float] = field(default_factory=dict, compare=False)

    @classmethod
    def of(cls, frame: _Frame, gains: np.ndarray) -> _Light:
        linear = frame.linear * gains
        luminance = linear @ LUMA
        encoded = linear_to_srgb(luminance)
        movable = (encoded > PINNED_MARGIN) & (encoded < 1 - PINNED_MARGIN)
        return cls(frame, linear, luminance, encoded, movable)

    def percentile(self, percent: float, *, skin: bool = False) -> float:
        if (percent, skin) not in self._percentiles:
            weights = self.frame.skin if skin else self.frame.weights
            self._percentiles[percent, skin] = _weighted_percentile(self.encoded, weights, percent)
        return self._percentiles[percent, skin]

    def skin_channel(self, adjust: ColorAdjust) -> float:
        """The brightest skin channel as ``adjust_pixels`` renders it, before gamut fitting."""
        skin = self.frame.skin > 0
        luminance = self.luminance[skin]
        toned = tone_curve(luminance, adjust)
        ratio = np.where(luminance > 1e-6, toned / np.maximum(luminance, 1e-6), 0.0)
        gain = np.minimum(ratio, COLOR_ADJUST["tone_chroma_cap"])
        rendered = toned[:, None] + (self.linear[skin] - luminance[:, None]) * gain[:, None]
        brightest = linear_to_srgb(rendered.max(axis=-1))
        return _weighted_percentile(brightest, self.frame.skin[skin], SKIN_CHANNEL_PERCENTILE)


# White balance


def _cast(linear: np.ndarray, weights: np.ndarray) -> tuple[float, float] | None:
    """Brighter pixels count more: highlights carry the light's colour."""
    grey_weights = weights * (linear @ LUMA) ** 2
    red, green, blue = (linear * grey_weights[:, None]).sum(axis=0)
    if min(red, green, blue) <= 0:
        return None
    warmth = -np.log(red / blue) / (2 * COLOR_ADJUST["warmth_gain"])
    tint = np.log(green / np.sqrt(red * blue)) / (2 * COLOR_ADJUST["tint_gain"])
    return float(warmth), float(tint)


def _skin_like(frame: _Frame, linear: np.ndarray) -> np.ndarray:
    """Skin reads as a warm cast to grey-world, and so do necks, arms and shoulders."""
    skin = frame.skin > 0
    if not skin.any():
        return skin
    chroma = to_oklab(np.clip(linear, 0.0, None))[:, 1:]
    centre = np.median(chroma[skin], axis=0)
    return skin | (np.hypot(*(chroma - centre).T) < SKIN_LIKE_RADIUS)


def _neutral_cast(frame: _Frame) -> tuple[float, float, float]:
    """Grey-world refined onto the pixels that are grey once its guess is undone, and its trust."""
    linear = frame.linear
    encoded_luma = linear_to_srgb(linear @ LUMA)
    usable = (encoded_luma > 0.2) & (encoded_luma < 0.95) & ~_skin_like(frame, linear)
    estimate = _cast(linear[usable], frame.weights[usable])
    share = 0.0
    for _ in range(WHITE_BALANCE_ROUNDS):
        if estimate is None:
            return 0.0, 0.0, 0.0
        corrected = linear * white_balance_gains(*estimate)
        neutral = usable & (_saturation(linear_to_srgb(corrected)) < NEUTRAL_SATURATION)
        share = _weighted_share(neutral, frame.weights)
        if share < MIN_NEUTRAL_SHARE:
            return 0.0, 0.0, 0.0
        estimate = _cast(linear[neutral], frame.weights[neutral])
    if estimate is None:
        return 0.0, 0.0, 0.0
    trust = min(1.0, (share - MIN_NEUTRAL_SHARE) / (FULL_NEUTRAL_SHARE - MIN_NEUTRAL_SHARE))
    return estimate[0], estimate[1], trust


def _past(value: float, leftover: float) -> float:
    """Only the part past the tolerated leftover is corrected, so a second press does nothing."""
    return float(np.sign(value)) * max(0.0, abs(value) - leftover)


def _skin_hue_and_chroma(frame: _Frame, warmth: float, tint: float) -> tuple[float, float]:
    skin = frame.skin > 0
    _, chroma, hue = _lch(frame.linear[skin] * white_balance_gains(warmth, tint))
    weights = frame.skin[skin]
    return _weighted_percentile(hue, weights, 50.0), _weighted_percentile(chroma, weights, 50.0)


def _hue_miss(hue: float) -> float:
    return max(SKIN_HUE_LOW - hue, hue - SKIN_HUE_HIGH, 0.0)


def _spares_skin(frame: _Frame, warmth: float, tint: float) -> tuple[float, float]:
    """A correction that turns skin grey, pink or green is wrong; it shrinks until it isn't."""
    hue, chroma = _skin_hue_and_chroma(frame, 0.0, 0.0)
    missed = _hue_miss(hue)
    floor = min(chroma, SKIN_CHROMA_FLOOR)
    ceiling = max(chroma, SKIN_CHROMA_MAX)

    def fits(scale: float) -> bool:
        moved_hue, moved_chroma = _skin_hue_and_chroma(frame, scale * warmth, scale * tint)
        return _hue_miss(moved_hue) <= missed and floor <= moved_chroma <= ceiling

    scale = _largest(fits, 1.0)
    return scale * warmth, scale * tint


def _greened_skin(frame: _Frame) -> float:
    """With nothing grey to read, only a yellow-green face gives the cast away."""
    hue, _ = _skin_hue_and_chroma(frame, 0.0, 0.0)
    if hue <= SKIN_HUE_HIGH:
        return 0.0
    return _largest(
        lambda tint: _skin_hue_and_chroma(frame, 0.0, tint)[0] >= SKIN_HUE_HIGH, MAX_TINT
    )


def _kept(cast: float) -> float:
    """The share of a warm or magenta correction to make; strong light of either is a choice."""
    if cast >= 0:
        return 1.0
    return min(1.0, max(0.0, (DELIBERATE_CAST + DELIBERATE_FADE + cast) / DELIBERATE_FADE))


class _Balance(NamedTuple):
    warmth: float
    tint: float
    #: 0..1, how much coloured light was left as found; skin under it may be more colourful.
    deliberate: float


def _white_balance(frame: _Frame) -> _Balance:
    warmth_cast, tint_cast, trust = _neutral_cast(frame)
    kept = min(_kept(warmth_cast), _kept(tint_cast))
    # Warm light also reads a little green, so either strong light leaves both axes alone.
    warmth = trust * kept * _past(warmth_cast, WARM_LEFTOVER if warmth_cast < 0 else COOL_LEFTOVER)
    tint = trust * kept * _past(tint_cast, MAGENTA_LEFTOVER if tint_cast < 0 else GREEN_LEFTOVER)
    warmth = max(-MAX_COOLING, min(MAX_WHITE_BALANCE, warmth))
    tint = max(-MAX_TINT, min(MAX_TINT, tint))
    if frame.face > 0:
        if trust == 0:
            tint = _greened_skin(frame)
        warmth, tint = _spares_skin(frame, warmth, tint)
    return _Balance(
        _clamp(warmth, MAX_WHITE_BALANCE), _clamp(tint, MAX_TINT), 1.0 - kept if trust > 0 else 0.0
    )


# Tone


def _lift(
    light: _Light, encoded: float, target: float, levels: ColorAdjust, *, headroom: bool = True
) -> float:
    """Brightening uses exposure, which rolls off before white.

    A backlit face is lifted past the frame's headroom: the bright surround rolls off, and
    the face's own channels are guarded later.
    """
    lift = _solve(encoded, target, "exposure", levels)
    if headroom:
        brightest = light.percentile(HEADROOM_PERCENTILE)
        lift = min(lift, _solve(brightest, HEADROOM_TARGET, "exposure", levels))
    return max(0.0, lift)


def _dim(encoded: float, target: float, levels: ColorAdjust) -> float:
    """Darkening uses brightness: a gain greys white walls and skies."""
    return min(0.0, _solve(encoded, target, "brightness", levels))


def _frame_key(light: _Light, levels: ColorAdjust) -> tuple[float, float]:
    median = light.percentile(50.0)
    landed = _landed(median, levels)
    if landed > BRIGHT_MEDIAN:
        return 0.0, _dim(median, BRIGHT_MEDIAN - KEY_MARGIN, levels)
    if landed < DARK_MEDIAN:
        return _lift(light, median, DARK_MEDIAN + KEY_MARGIN, levels), 0.0
    return 0.0, 0.0


def _face_key(light: _Light, levels: ColorAdjust) -> tuple[float, float]:
    """A well-exposed face holds the key, however dark or bright the frame around it."""
    median = light.percentile(50.0, skin=True)
    landed = _landed(median, levels)
    if landed > SKIN_BRIGHT:
        return 0.0, _dim(median, SKIN_BRIGHT - KEY_MARGIN, levels)
    backlit = _landed(light.percentile(50.0), levels) - landed > BACKLIT_GAP
    if landed < SKIN_FLOOR or (landed < SKIN_BACKLIT and backlit):
        return _lift(light, median, SKIN_BACKLIT, levels, headroom=False), 0.0
    return 0.0, 0.0


def _key(light: _Light, levels: ColorAdjust) -> ColorAdjust:
    exposure, brightness = _frame_key(light, levels)
    face = light.frame.face
    if face > 0:
        face_exposure, face_brightness = _face_key(light, levels)
        skin, median = srgb_to_linear(
            np.array([light.percentile(50.0, skin=True), light.percentile(50.0)])
        )
        shared = abs(np.log2(max(skin, 1e-4) / max(median, 1e-4))) <= SUBJECT_STOPS
        if shared and face_exposure == face_brightness == 0.0:
            face_exposure, face_brightness = exposure, brightness
        exposure = face * face_exposure + (1 - face) * exposure
        brightness = face * face_brightness + (1 - face) * brightness
    return levels.model_copy(
        update={
            "exposure": _clamp(exposure, MAX_EXPOSURE),
            "brightness": _clamp(brightness, MAX_EXPOSURE),
        }
    )


def _low_key(light: _Light, adjust: ColorAdjust) -> bool:
    """A well-exposed face in a dark frame is a choice, not a fault."""
    return light.frame.face >= FACE_LEADS and _landed(light.percentile(50.0), adjust) < DARK_MEDIAN


def _levels(light: _Light, key: ColorAdjust, *, low_key: bool) -> ColorAdjust:
    """Black and white point after the midtone move; neither sinks the median into the dark band."""
    floor = _landed(light.percentile(0.5), key)
    median = _landed(light.percentile(50.0), key)
    haze = min(1.0, max(0.0, (floor - HAZE_FLOOR) / HAZE_RAMP))
    black_level = min(
        haze * (floor - BLACK_TARGET),
        max(0.0, (median - DARK_MEDIAN) / (1.0 - DARK_MEDIAN)),
    )
    if light.frame.face > 0:
        skin = _landed(light.percentile(50.0, skin=True), key)
        black_level = min(black_level, max(0.0, (skin - SKIN_FLOOR) / (1.0 - SKIN_FLOOR)))
    black_point = _clamp(black_level / COLOR_ADJUST["black_point_level"])
    if low_key:
        return key.model_copy(update={"black_point": black_point, "white_point": 0.0})
    black_level = COLOR_ADJUST["black_point_level"] * black_point
    ceiling = (_landed(light.percentile(WHITE_PERCENTILE), key) - black_level) / (1.0 - black_level)
    white_level = max(0.0, 1.0 - ceiling / WHITE_TARGET)
    white_point = _clamp(white_level / COLOR_ADJUST["white_point_level"])
    return key.model_copy(update={"black_point": black_point, "white_point": white_point})


def _shape(light: _Light, adjust: ColorAdjust) -> ColorAdjust:
    """Highlights, shadows and contrast, read on the levelled frame."""
    frame = light.frame
    levelled = _encoded(light.luminance, adjust)
    clipped = _weighted_share(light.movable & (levelled > CLIPPED_LEVEL), frame.weights)
    highlights = (
        _clamp(-(clipped - CLIPPED_ALLOWANCE) * HIGHLIGHT_GAIN)
        if clipped > CLIPPED_ALLOWANCE
        else 0.0
    )

    face_leads = frame.face >= FACE_LEADS
    deep_mask = light.movable & (levelled < DEEP_SHADOW_LEVEL)
    deep = _weighted_share(deep_mask, frame.weights)
    # A dark room around a lit face stays dark; only a face in shadow is lifted.
    lifted = _weighted_share(deep_mask, frame.skin) if face_leads else deep
    shadows = (
        _clamp((lifted - DEEP_SHADOW_ALLOWANCE) * SHADOW_GAIN)
        if lifted > DEEP_SHADOW_ALLOWANCE
        else 0.0
    )

    extreme = (levelled < EXTREME_LOW) | (levelled > EXTREME_HIGH)
    if face_leads:
        harsh, allowance = _weighted_share(extreme, frame.skin), SKIN_HARSH
    else:
        harsh, allowance = _weighted_share(extreme, frame.weights), HARSH_EXTREMES
    shaped = adjust.model_copy(update={"highlights": highlights, "shadows": shadows})
    if harsh > allowance:
        contrast = -_clamp((harsh - allowance) * HARSH_GAIN + DEAD_ZONE, MAX_CONTRAST)
    elif (
        deep > DEEP_SHADOW_ALLOWANCE
        or _weighted_percentile(levelled, frame.weights, 50.0) < DARK_MEDIAN
    ):
        contrast = 0.0
    else:
        contrast = _contrast(light, shaped, max(harsh, allowance) if face_leads else None)
    return shaped.model_copy(update={"contrast": contrast})


def _contrast(light: _Light, adjust: ColorAdjust, skin_harsh: float | None) -> float:
    """Stretches a flat frame to the flat line, short of crushing or blowing more of the face."""
    low, middle, high = (light.percentile(percent) for percent in (5.0, 50.0, 95.0))
    floor = min(_landed(middle, adjust), CONTRASTED_MEDIAN)
    skin = light.frame.skin > 0
    luminance, weights = light.luminance[skin], light.frame.skin[skin]

    def fits(contrast: float) -> bool:
        trial = adjust.model_copy(update={"contrast": contrast})
        if _landed(high, trial) - _landed(low, trial) > FLAT_SPREAD:
            return False
        if _landed(middle, trial) < floor:
            return False
        if skin_harsh is None:
            return True
        skin_tones = _encoded(luminance, trial)
        extreme = (skin_tones < EXTREME_LOW) | (skin_tones > EXTREME_HIGH)
        return _weighted_share(extreme, weights) <= skin_harsh

    return _clamp(_largest(fits, MAX_CONTRAST), MAX_CONTRAST)


LIFTING_TOOLS = ("exposure", "white_point", "shadows", "contrast")


def _unclipped(light: _Light, adjust: ColorAdjust, balance: ColorAdjust) -> ColorAdjust:
    """Lifts back off together until they pin no more colour, and clip no more skin, than before.

    Otherwise the colour stage would have to desaturate the whole frame to undo them.
    """
    lifts = {tool: getattr(adjust, tool) for tool in LIFTING_TOOLS if getattr(adjust, tool) > 0}
    if not lifts:
        return adjust
    rgb, weights, _ = _colour_sample(light.frame)
    pinned = max(PINNED_ALLOWANCE, _pinned_share(adjust_pixels(rgb, balance), weights))
    skin = light.frame.face > 0
    skin_limit = max(SKIN_CHANNEL_MAX, light.skin_channel(ColorAdjust())) if skin else 1.0

    def scaled(scale: float) -> ColorAdjust:
        return adjust.model_copy(update={tool: scale * value for tool, value in lifts.items()})

    def fits(scale: float) -> bool:
        trial = scaled(scale)
        if skin and light.skin_channel(trial) > skin_limit:
            return False
        rendered = adjust_pixels(
            rgb, trial.model_copy(update=balance.model_dump(include={"warmth", "tint"}))
        )
        return _pinned_share(rendered, weights) <= pinned

    scale = _largest(fits, 1.0)
    return adjust.model_copy(update={tool: _clamp(scale * value) for tool, value in lifts.items()})


def _tone(frame: _Frame, warmth: float, tint: float) -> ColorAdjust:
    light = _Light.of(frame, white_balance_gains(warmth, tint))
    key = _key(light, ColorAdjust())
    low_key = _low_key(light, key)
    levels = _levels(light, key, low_key=low_key)
    keyed = _key(light, levels.model_copy(update={"exposure": 0.0, "brightness": 0.0}))
    # Set for the first key, the levels are set again for the second so whites land on target;
    # the second key leans on the white point, so it does not decide low key.
    unlevelled = keyed.model_copy(update={"black_point": 0.0, "white_point": 0.0})
    levels = _levels(light, unlevelled, low_key=low_key)
    return _unclipped(light, _shape(light, levels), ColorAdjust(warmth=warmth, tint=tint))


# Colour intensity


def _colourfulness(rgb: np.ndarray, weights: np.ndarray) -> float:
    share = weights / weights.sum()
    red_green = rgb[:, 0] - rgb[:, 1]
    yellow_blue = 0.5 * (rgb[:, 0] + rgb[:, 1]) - rgb[:, 2]
    means = np.array([red_green @ share, yellow_blue @ share])
    spreads = np.array(
        [
            np.sqrt(((red_green - means[0]) ** 2) @ share),
            np.sqrt(((yellow_blue - means[1]) ** 2) @ share),
        ]
    )
    return float(np.hypot(*spreads) + 0.3 * np.hypot(*means))


def _pinned_share(rgb: np.ndarray, weights: np.ndarray) -> float:
    luma = linear_to_srgb(srgb_to_linear(rgb) @ LUMA)
    lit = (luma > PINNED_LOW) & (luma < PINNED_HIGH)
    pinned = lit & ((rgb.min(axis=-1) < PINNED_CHANNEL) | (rgb.max(axis=-1) > 1 - PINNED_CHANNEL))
    return _weighted_share(pinned, weights)


def _skin_chroma(rgb: np.ndarray, skin: np.ndarray) -> float:
    on_skin = skin > 0
    _, chroma, _ = _lch(srgb_to_linear(rgb[on_skin]))
    return _weighted_percentile(chroma, skin[on_skin], 50.0)


def _skin_channel(rgb: np.ndarray, skin: np.ndarray) -> float:
    on_skin = skin > 0
    return _weighted_percentile(rgb[on_skin].max(axis=-1), skin[on_skin], SKIN_CHANNEL_PERCENTILE)


def _colour_sample(frame: _Frame) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    step = max(1, -(-len(frame.rgb) // COLOUR_SAMPLE_PIXELS))
    return frame.rgb[::step], frame.weights[::step], frame.skin[::step]


def _colour(frame: _Frame, adjust: ColorAdjust, skin_ceiling: float) -> float:
    """Vibrance, which spares colour that is already vivid: a red dress is meant to be red.

    Orange skin is pulled back to its ceiling; dull colour is raised to the dull line, as far
    as skin and the gamut allow.
    """
    rgb, weights, skin = _colour_sample(frame)
    has_skin = bool((skin > 0).any())

    def rendered(vibrance: float) -> np.ndarray:
        return adjust_pixels(rgb, adjust.model_copy(update={"vibrance": vibrance}))

    plain = rendered(0.0)
    if has_skin and _skin_chroma(plain, skin) > skin_ceiling:
        cut = _smallest(
            lambda cut: _skin_chroma(rendered(-cut), skin) <= skin_ceiling, MAX_SUGGESTION
        )
        return -_clamp(cut) or 0.0
    if _colourfulness(plain, weights) >= DULL_COLOURFULNESS:
        return 0.0
    pinned = max(PINNED_ALLOWANCE, _pinned_share(plain, weights))
    if has_skin:
        chroma_limit = max(SKIN_CHROMA_TARGET, _skin_chroma(plain, skin))
        channel_limit = max(SKIN_CHANNEL_MAX, _skin_channel(plain, skin))

    def fits(vibrance: float) -> bool:
        out = rendered(vibrance)
        if _colourfulness(out, weights) > DULL_COLOURFULNESS:
            return False
        if _pinned_share(out, weights) > pinned:
            return False
        return not has_skin or (
            _skin_chroma(out, skin) <= chroma_limit and _skin_channel(out, skin) <= channel_limit
        )

    return _clamp(_largest(fits, MAX_VIBRANCE), MAX_VIBRANCE)


def suggest_adjust(
    rgb: np.ndarray, weights: np.ndarray, skin: np.ndarray | None = None
) -> ColorAdjust:
    """See ``AnalysisPixels``; without ``skin`` the wand judges the frame alone."""
    counted = weights > 0
    if rgb.size == 0 or not counted.any():
        raise NothingToAnalyseError("There is nothing left to analyse")
    step = max(1, -(-int(counted.sum()) // SAMPLE_PIXELS))
    kept_weights = weights[counted][::step].astype(np.float64)
    on_skin = np.zeros(len(rgb)) if skin is None else skin
    kept = rgb[counted][::step].astype(np.float64)
    frame = _Frame(
        rgb=kept,
        linear=srgb_to_linear(kept),
        weights=kept_weights,
        skin=kept_weights * on_skin[counted][::step],
    )

    balance = _white_balance(frame)
    tone = _tone(frame, balance.warmth, balance.tint).model_copy(
        update={"warmth": balance.warmth, "tint": balance.tint}
    )
    skin_ceiling = SKIN_CHROMA_MAX + LIT_SKIN_CHROMA * balance.deliberate
    return tone.model_copy(update={"vibrance": _colour(frame, tone, skin_ceiling)})


def _tool_range(tool: str) -> tuple[float, float]:
    if tool == "hue":
        return -ADJUST_MAX_HUE, ADJUST_MAX_HUE
    return (-1.0, 1.0) if tool in GLOBAL_TOOLS else (0.0, 1.0)


def _shifted(adjust: ColorAdjust, suggestion: ColorAdjust, by: float) -> ColorAdjust:
    values = adjust.model_dump()
    for tool, value in suggestion.model_dump().items():
        low, high = _tool_range(tool)
        values[tool] = min(high, max(low, values[tool] + by * value))
    return ColorAdjust(**values)


def _share(amount: float) -> float:
    return amount / AUTO_ADJUST_DEFAULT_AMOUNT


def without_auto(adjust: ColorAdjust, auto: AutoAdjust) -> ColorAdjust:
    """Moves the user made on top of the wand survive its removal."""
    if auto.base is None:
        return _shifted(adjust, auto.suggestion, -_share(auto.amount))
    composed = _shifted(auto.base, auto.suggestion, _share(auto.amount))
    drift = ColorAdjust.model_construct(
        **{tool: value - getattr(composed, tool) for tool, value in adjust.model_dump().items()}
    )
    return _shifted(auto.base, drift, 1.0)


def with_auto(
    adjust: ColorAdjust, previous: AutoAdjust | None, suggestion: ColorAdjust
) -> tuple[ColorAdjust, AutoAdjust]:
    """The earlier suggestion is swapped out at the default amount."""
    base = adjust if previous is None else without_auto(adjust, previous)
    return _shifted(base, suggestion, 1.0), AutoAdjust(suggestion=suggestion, base=base)


def _frame_weights(
    shape: tuple[int, int], masks: Sequence[MaskRegion], crop: EditCropRect | None
) -> tuple[np.ndarray, tuple[slice, slice]]:
    """Masked pixels count for nothing."""
    height, width = shape
    weights = np.ones(shape, dtype=np.float64)
    for region in masks:
        top, bottom = round(region.y * height), round((region.y + region.height) * height)
        left, right = round(region.x * width), round((region.x + region.width) * width)
        weights[top:bottom, left:right] = 0.0

    if crop is None:
        return weights, (slice(None), slice(None))
    rows = slice(round(crop.y * height), max(round((crop.y + crop.height) * height), 1))
    columns = slice(round(crop.x * width), max(round((crop.x + crop.width) * width), 1))
    return weights, (rows, columns)


def _flattened(
    rgba: np.ndarray, skin: np.ndarray, masks: Sequence[MaskRegion], crop: EditCropRect | None
) -> AnalysisPixels:
    """``skin`` covers the whole frame: a face cut by the crop is still found."""
    weights, (rows, columns) = _frame_weights(rgba.shape[:2], masks, crop)
    weights = weights * (rgba[..., 3] if rgba.shape[-1] == 4 else 1.0)
    return AnalysisPixels(
        rgba[rows, columns, :3].reshape(-1, 3),
        weights[rows, columns].reshape(-1),
        skin[rows, columns].reshape(-1),
    )


def image_analysis_pixels(
    source: Path, masks: Sequence[MaskRegion], crop: EditCropRect | None
) -> AnalysisPixels:
    """Crop and masks are fractions, so shrinking first cuts the same pixels."""
    image, _ = load_image_for_edit(source)
    image.thumbnail((ANALYSIS_SIDE, ANALYSIS_SIDE), Image.Resampling.BOX)
    rgba = np.asarray(image, dtype=np.float64) / 255.0
    return _flattened(rgba, skin_map(rgba[..., :3]), masks, crop)


def _sample_times(start: float, end: float) -> list[float]:
    step = (end - start) / VIDEO_SAMPLE_FRAMES
    return [start + step * (index + 0.5) for index in range(VIDEO_SAMPLE_FRAMES)]


def _shrunk(frame: np.ndarray, side: int) -> np.ndarray:
    import cv2

    height, width = frame.shape[:2]
    factor = min(1.0, side / max(height, width))
    if factor == 1.0:
        return frame
    size = (max(1, round(width * factor)), max(1, round(height * factor)))
    return cv2.resize(frame, size, interpolation=cv2.INTER_AREA)


def video_analysis_pixels(
    source: Path,
    masks: Sequence[MaskRegion],
    crop: EditCropRect | None,
    *,
    start: float,
    end: float | None,
    duration: float | None,
) -> AnalysisPixels:
    """Always ``release()``: an unopened capture still locks the file on Windows."""
    import cv2

    stop = end if end is not None else duration
    times = _sample_times(start, stop) if stop is not None and stop > start else [start]
    frames: list[np.ndarray] = []
    skins: list[np.ndarray] = []

    capture = cv2.VideoCapture(str(source))
    try:
        for seconds in times:
            capture.set(cv2.CAP_PROP_POS_MSEC, seconds * 1000.0)
            read, frame = capture.read()
            if not read or frame is None:
                continue
            rgb = cv2.cvtColor(_shrunk(frame, VIDEO_FACE_SIDE), cv2.COLOR_BGR2RGB) / 255.0
            small = _shrunk(rgb, VIDEO_ANALYSIS_SIDE)
            skin = _shrunk(skin_map(rgb), VIDEO_ANALYSIS_SIDE)
            frames.append(small)
            skins.append((skin > 0.5).astype(np.float64))
    finally:
        capture.release()

    if not frames:
        raise ValueError("No frame of the video could be read")
    if sum(bool(skin.any()) for skin in skins) < min(VIDEO_FACE_FRAMES, len(frames)):
        skins = [np.zeros_like(skin) for skin in skins]
    parts = [_flattened(rgb, skin, masks, crop) for rgb, skin in zip(frames, skins, strict=True)]
    return AnalysisPixels(
        np.concatenate([part.rgb for part in parts]),
        np.concatenate([part.weights for part in parts]),
        np.concatenate([part.skin for part in parts]),
    )


def warm_auto_adjust_worker() -> None:
    """Preload OpenCV and the Haar cascade inside a compute worker before the first request."""
    skin_map(np.zeros((32, 32, 3), dtype=np.float64))


def _suggest_image_adjust_sync(
    source: Path, masks: tuple[MaskRegion, ...], crop: EditCropRect | None
) -> ColorAdjust:
    pixels = image_analysis_pixels(source, masks, crop)
    return suggest_adjust(*pixels)


def _suggest_video_adjust_sync(
    source: Path,
    masks: tuple[MaskRegion, ...],
    crop: EditCropRect | None,
    start: float,
    end: float | None,
    duration: float | None,
) -> ColorAdjust:
    pixels = video_analysis_pixels(source, masks, crop, start=start, end=end, duration=duration)
    return suggest_adjust(*pixels)


def suggest_image_adjust(
    source: Path,
    masks: Sequence[MaskRegion],
    crop: EditCropRect | None,
    *,
    pool: ComputeExecutor | None = None,
) -> ColorAdjust:
    """Run image auto-adjust analysis in the compute pool and return the small suggestion."""
    executor = pool if pool is not None else InlineComputePool()
    return executor.run(_suggest_image_adjust_sync, source, tuple(masks), crop)


def suggest_video_adjust(
    source: Path,
    masks: Sequence[MaskRegion],
    crop: EditCropRect | None,
    *,
    start: float,
    end: float | None,
    duration: float | None,
    pool: ComputeExecutor | None = None,
) -> ColorAdjust:
    """Run video auto-adjust analysis in the compute pool and return the small suggestion."""
    executor = pool if pool is not None else InlineComputePool()
    return executor.run(
        _suggest_video_adjust_sync, source, tuple(masks), crop, start, end, duration
    )
