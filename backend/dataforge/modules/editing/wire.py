from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from dataforge.assets.wire import SceneSensitivity
from dataforge.engine.wire import VideoFrameRate
from dataforge.modules.editing.constants import (
    ADJUST_MAX_HUE,
    AUDIO_EQ_MAX_DB,
    AUDIO_HIGH_CUT_MAX_HZ,
    AUDIO_HIGH_CUT_MIN_HZ,
    AUDIO_LOW_CUT_MAX_HZ,
    AUDIO_LOW_CUT_MIN_HZ,
    AUDIO_PITCH_MAX_SEMITONES,
    AUTO_ADJUST_DEFAULT_AMOUNT,
    DEFAULT_RESIZE_MEGAPIXELS,
    DEFAULT_RESIZE_MULTIPLE,
    DEFAULT_SPLIT_INTERVAL_SECONDS,
    DEFAULT_SPLIT_LONGEST_SECONDS,
    DEFAULT_SPLIT_SHORTEST_SECONDS,
    DEFAULT_TRIM_LENGTH_SECONDS,
    MAX_FILL_INSTRUCTION_LENGTH,
    MAX_IMAGE_FILLS,
    MAX_SPLIT_CLIP_SECONDS,
    MAX_TRIM_LENGTH_SECONDS,
    MIN_SPLIT_CLIP_SECONDS,
    MIN_TRIM_LENGTH_SECONDS,
    VIDEO_PROJECT_TIME_EPSILON,
)
from dataforge.platform.constants import MAX_RESIZE_MEGAPIXELS, MAX_RESIZE_MULTIPLE
from dataforge.platform.wire import AudioLevel, ResizeMode, SizeFit, _FiniteModel

type WatermarkSizeName = Literal["small", "medium", "large"]

#: Shared by the text and the PNG mark.
type WatermarkOpacity = Literal[25, 50, 75, 100]

#: ``tiled`` repeats the mark over the whole frame, each row shifted along from the one above.
type WatermarkPosition = Literal[
    "top_left",
    "top_center",
    "top_right",
    "center_left",
    "center",
    "center_right",
    "bottom_left",
    "bottom_center",
    "bottom_right",
    "tiled",
]


class StripMetadataJobSettings(BaseModel):
    """Strip metadata takes no per-run settings."""


class AutoAdjustRunSettings(BaseModel):
    # Never remembered: discarding earlier adjustments must be re-chosen every run.
    replace_adjustments: bool = Field(
        default=False,
        description="Reset every Adjust tool first, so a file keeps only the wand's suggestion.",
    )
    reset_adjustments: bool = Field(
        default=False,
        description="Reset only color adjustments to zero without applying the wand; overrides replace.",
    )


class WatermarkJobSettings(BaseModel):
    text_enabled: bool = True
    # Unconstrained so refusal is the job's own 400.
    text: str = ""
    size: WatermarkSizeName = "medium"
    opacity: WatermarkOpacity = 50
    position: WatermarkPosition = "bottom_right"
    image_enabled: bool = Field(
        default=False,
        description="Composite the stored watermark PNG; upload it first.",
    )
    image_size: WatermarkSizeName = "medium"
    image_opacity: WatermarkOpacity = 100
    #: Not the text's corner, so turning both marks on does not stack them.
    image_position: WatermarkPosition = "top_right"
    #: Off by default: the marked copy keeps the original's metadata unless asked otherwise.
    strip_metadata: bool = Field(
        default=False,
        description="Remove EXIF and container metadata from the watermarked copies.",
    )


class WatermarkImageInfo(BaseModel):
    available: bool
    width: int = 0
    height: int = 0
    #: The PNG's mtime in µs (ns would pass 2**53); part of the preview URL.
    revision: int = 0


#: ``scenes`` cuts where the picture changes; ``interval`` cuts every ``interval_seconds``.
type SplitVideoMode = Literal["scenes", "interval"]


class SplitVideoJobSettings(_FiniteModel):
    mode: SplitVideoMode = "scenes"
    sensitivity: SceneSensitivity = "medium"
    interval_seconds: float = Field(
        DEFAULT_SPLIT_INTERVAL_SECONDS, ge=MIN_SPLIT_CLIP_SECONDS, le=MAX_SPLIT_CLIP_SECONDS
    )
    #: Scenes only: a longer scene is divided into equal parts no longer than this.
    longest_seconds: float = Field(
        DEFAULT_SPLIT_LONGEST_SECONDS, ge=MIN_SPLIT_CLIP_SECONDS, le=MAX_SPLIT_CLIP_SECONDS
    )
    #: Shorter pieces are left out; 0 keeps every piece.
    shortest_seconds: float = Field(DEFAULT_SPLIT_SHORTEST_SECONDS, ge=0, le=MAX_SPLIT_CLIP_SECONDS)
    #: ``None`` keeps each source's own rate.
    frame_rate: VideoFrameRate | None = None

    @model_validator(mode="after")
    def _check(self) -> SplitVideoJobSettings:
        upper = self.longest_seconds if self.mode == "scenes" else self.interval_seconds
        if self.shortest_seconds > upper:
            limit = "longest clip" if self.mode == "scenes" else "clip length"
            raise ValueError(f"The shortest clip cannot be longer than the {limit}")
        return self


#: Which part of an overlong video Trim to length keeps.
type TrimVideoKeep = Literal["start", "middle", "end"]


class TrimVideoJobSettings(_FiniteModel):
    #: The played length, so a sped-up video keeps more of its source.
    max_seconds: float = Field(
        DEFAULT_TRIM_LENGTH_SECONDS, ge=MIN_TRIM_LENGTH_SECONDS, le=MAX_TRIM_LENGTH_SECONDS
    )
    keep: TrimVideoKeep = "start"


class TrimVideoRunSettings(TrimVideoJobSettings):
    # Never remembered: discarding earlier trims must be re-chosen every run.
    reset_trim: bool = Field(
        default=False,
        description="Clear the trim instead of shortening to the length.",
    )


class ResizeJobSettings(_FiniteModel):
    megapixels: float = Field(DEFAULT_RESIZE_MEGAPIXELS, gt=0, le=MAX_RESIZE_MEGAPIXELS)
    multiple: int = Field(DEFAULT_RESIZE_MULTIPLE, ge=1, le=MAX_RESIZE_MULTIPLE)
    mode: ResizeMode = "larger"
    #: Videos only; ``None`` leaves each video's stored rate as it is.
    frame_rate: VideoFrameRate | None = None


class ResizeRunSettings(ResizeJobSettings):
    # Never remembered: discarding earlier sizing must be re-chosen every run.
    reset_size: bool = Field(
        default=False,
        description="Clear the size fit and scale instead of applying the budget.",
    )


class ResizeSource(_FiniteModel):
    """What an edited file is resized from: its original, once cropped and turned."""

    #: ``None`` when the original could not be read.
    width: int | None = None
    height: int | None = None
    #: The sizing the edit already stores, which a new fit replaces.
    fit: SizeFit | None = None
    scale: float = 1.0
    frame_rate: VideoFrameRate | None = None


class ResizePreviewResponse(BaseModel):
    """Edited files by absolute path; every other file is resized as it is listed."""

    sources: dict[str, ResizeSource] = Field(default_factory=dict)


class AnimationToMp4StateResponse(BaseModel):
    """Read before conversion so a taken name becomes a prompt rather than a silent overwrite."""

    path: str
    target: str
    target_exists: bool


class AnimationToMp4Response(_FiniteModel):
    path: str
    size: int
    modified_at: str
    frame_rate: float


#: Speed is bounded by what a browser can preview through ``playbackRate``.
MIN_EDIT_SPEED = 0.25

MAX_EDIT_SPEED = 4.0

MIN_EDIT_SCALE = 0.05

#: 0 mutes by dropping the track; 2 is a safe boost before clipping gets ugly.
MIN_EDIT_VOLUME = 0.0

MAX_EDIT_VOLUME = 2.0

MIN_TRIM_SECONDS = 0.1

#: Float noise from a normalized drag can push a full-width rect past 1.0.
CROP_BOUNDS_EPSILON = 1e-6

MAX_MASK_REGIONS = 24

MIN_MASK_STRENGTH = 0.01

MAX_MASK_STRENGTH = 0.2

#: Upper bound on single-file and timeline time coordinates (24 hours).
MAX_TIMELINE_SECONDS = 86400.0


class EditCropRect(_FiniteModel):
    """Fractions of the source frame so ffmpeg can use ``iw``/``ih`` without ffprobe."""

    x: float = Field(0.0, ge=0.0, lt=1.0)
    y: float = Field(0.0, ge=0.0, lt=1.0)
    width: float = Field(1.0, gt=0.0, le=1.0)
    height: float = Field(1.0, gt=0.0, le=1.0)


def validated_crop(crop: EditCropRect | None) -> EditCropRect | None:
    """A full-frame rect is ``None`` so identity detection cannot disagree across the wire."""
    if crop is None:
        return None

    if crop.x + crop.width > 1.0 + CROP_BOUNDS_EPSILON:
        raise ValueError("The crop reaches past the right edge of the frame")
    if crop.y + crop.height > 1.0 + CROP_BOUNDS_EPSILON:
        raise ValueError("The crop reaches past the bottom edge of the frame")

    if crop.x == 0.0 and crop.y == 0.0 and crop.width == 1.0 and crop.height == 1.0:
        return None

    return crop


class MaskRegion(EditCropRect):
    """One rectangle of the source frame to obscure, applied before the crop."""

    mode: Literal["blur", "pixelate", "blackout"] = "blur"
    #: Fraction of the frame's shorter side, so resizing a region never changes how hard it hides.
    strength: float = Field(0.035, ge=MIN_MASK_STRENGTH, le=MAX_MASK_STRENGTH)


type AdjustTone = Annotated[float, Field(ge=-1.0, le=1.0, allow_inf_nan=False)]

type AdjustDetail = Annotated[float, Field(ge=0.0, le=1.0, allow_inf_nan=False)]


class ColorAdjust(_FiniteModel):
    """Adjust tool positions, each 0 at rest. Detail runs first, then everything else as one LUT."""

    exposure: AdjustTone = 0.0
    brilliance: AdjustTone = 0.0
    highlights: AdjustTone = 0.0
    shadows: AdjustTone = 0.0
    contrast: AdjustTone = 0.0
    brightness: AdjustTone = 0.0
    black_point: AdjustTone = 0.0
    white_point: AdjustTone = 0.0
    saturation: AdjustTone = 0.0
    vibrance: AdjustTone = 0.0
    warmth: AdjustTone = 0.0
    tint: AdjustTone = 0.0
    hue: float = Field(0.0, ge=-ADJUST_MAX_HUE, le=ADJUST_MAX_HUE)
    definition: AdjustDetail = 0.0
    noise_reduction: AdjustDetail = 0.0


class StyleEffect(_FiniteModel):
    preset: Literal[
        "vivid", "golden", "arctic", "glacier", "blue_hour", "moonlight", "faded", "cinema", "noir"
    ]
    strength: float = Field(1.0, ge=0.0, le=1.0)


class AutoAdjust(_FiniteModel):
    """What the wand last read, kept so its dial can rescale it after a reopen. Never rendered."""

    amount: float = Field(AUTO_ADJUST_DEFAULT_AMOUNT, ge=0.0, le=1.0)
    suggestion: ColorAdjust
    base: ColorAdjust | None = None


class AutoAdjustResponse(BaseModel):
    suggestion: ColorAdjust


def validated_masks(masks: list[MaskRegion]) -> list[MaskRegion]:
    """Unlike a crop, a full-frame region stands: obscuring the whole picture is a real request."""
    for mask in masks:
        if mask.x + mask.width > 1.0 + CROP_BOUNDS_EPSILON:
            raise ValueError("A blur region reaches past the right edge of the frame")
        if mask.y + mask.height > 1.0 + CROP_BOUNDS_EPSILON:
            raise ValueError("A blur region reaches past the bottom edge of the frame")

    return masks


#: ``equal_power`` keeps the sum of a crossfade's two sides at a steady loudness.
type VideoProjectFadeCurve = Literal["linear", "equal_power"]

type EqGain = Annotated[float, Field(ge=-AUDIO_EQ_MAX_DB, le=AUDIO_EQ_MAX_DB, allow_inf_nan=False)]


class AudioEffects(_FiniteModel):
    """Sound shaping, each 0 at rest. Noise reduction runs first, then the bands low to high."""

    #: Hz, 0 for off: a high-pass that removes rumble below it.
    low_cut: float = 0.0
    #: Hz, 0 for off: a low-pass that removes hiss above it.
    high_cut: float = 0.0
    #: Shelf and peak gains in dB.
    bass: EqGain = 0.0
    mid: EqGain = 0.0
    treble: EqGain = 0.0
    noise_reduction: float = Field(0.0, ge=0.0, le=1.0)

    @model_validator(mode="after")
    def _check(self) -> AudioEffects:
        if self.low_cut and not AUDIO_LOW_CUT_MIN_HZ <= self.low_cut <= AUDIO_LOW_CUT_MAX_HZ:
            raise ValueError(
                f"The low cut runs from {AUDIO_LOW_CUT_MIN_HZ:g} to {AUDIO_LOW_CUT_MAX_HZ:g} Hz"
            )
        if self.high_cut and not AUDIO_HIGH_CUT_MIN_HZ <= self.high_cut <= AUDIO_HIGH_CUT_MAX_HZ:
            raise ValueError(
                f"The high cut runs from {AUDIO_HIGH_CUT_MIN_HZ:g} to {AUDIO_HIGH_CUT_MAX_HZ:g} Hz"
            )
        return self


class VideoEditSpec(_FiniteModel):
    """Applied to the untouched original in one pass; every field defaults to identity."""

    trim_start: float = Field(0.0, ge=0.0, le=MAX_TIMELINE_SECONDS)
    #: ``None`` runs to the end, so the client need not be right about a duration of ``Infinity``.
    trim_end: float | None = Field(None, gt=0.0, le=MAX_TIMELINE_SECONDS)
    masks: list[MaskRegion] = Field(default_factory=list, max_length=MAX_MASK_REGIONS)
    crop: EditCropRect | None = None
    speed: float = Field(1.0, ge=MIN_EDIT_SPEED, le=MAX_EDIT_SPEED)
    scale: float = Field(1.0, ge=MIN_EDIT_SCALE, le=1.0)
    fit: SizeFit | None = None
    #: The output's frame rate; ``None`` keeps the source's. Frames are dropped or repeated.
    frame_rate: VideoFrameRate | None = None
    #: Audio gain: 1 unchanged, 0 mutes (the track is dropped), up to 2 for a boost.
    volume: float = Field(1.0, ge=MIN_EDIT_VOLUME, le=MAX_EDIT_VOLUME)
    #: Seconds of the output, so a retime does not stretch them.
    fade_in: float = Field(0.0, ge=0.0, le=MAX_TIMELINE_SECONDS)
    fade_out: float = Field(0.0, ge=0.0, le=MAX_TIMELINE_SECONDS)
    fade_curve: VideoProjectFadeCurve = "equal_power"
    level: AudioLevel = "unchanged"
    #: Semitones; keeps the length.
    pitch: int = Field(0, ge=-AUDIO_PITCH_MAX_SEMITONES, le=AUDIO_PITCH_MAX_SEMITONES)
    audio_effects: AudioEffects = Field(default_factory=AudioEffects)
    adjust: ColorAdjust = Field(default_factory=ColorAdjust)
    effect: StyleEffect | None = None
    auto_adjust: AutoAdjust | None = None
    #: Re-encoded to H.264 and AAC so a browser can play it, even with nothing else changed.
    transcode: bool = False

    @model_validator(mode="after")
    def _check(self) -> VideoEditSpec:
        if self.trim_end is not None:
            if self.trim_end <= self.trim_start:
                raise ValueError("The trim end must come after the trim start")
            kept = self.trim_end - self.trim_start
            if kept < MIN_TRIM_SECONDS:
                raise ValueError(f"A trim must keep at least {MIN_TRIM_SECONDS} seconds")
            if self.fade_in + self.fade_out > kept / self.speed + VIDEO_PROJECT_TIME_EPSILON:
                raise ValueError("The fades cannot be longer than the sound they shape")

        self.crop = validated_crop(self.crop)
        self.masks = validated_masks(self.masks)

        return self


class VideoEditStateResponse(_FiniteModel):
    path: str
    has_backup: bool
    #: None when no rate could be read; the editor then falls back to an assumed frame grid.
    frame_rate: float | None = None
    #: Whether the untouched original has an audio track; ``None`` when it could not be probed.
    has_audio: bool | None = None
    spec: VideoEditSpec | None


class VideoEditResponse(BaseModel):
    path: str
    size: int
    modified_at: str
    width: int | None = None
    height: int | None = None
    has_backup: bool
    #: The live file had been replaced outside DataForge and was adopted as the original.
    replaced_externally: bool = False


#: Opaque server-issued ids; a browser never names a file path for fill pixels.
FILL_ID_PATTERN = r"^[0-9a-f]{32}$"

#: ``fast`` is the Turbo LoRA on the base model; ``quality`` is the base model alone.
type FillPreset = Literal["fast", "quality"]

type FillOperationStatus = Literal[
    "waiting", "queued", "running", "succeeded", "failed", "cancelled"
]


class FillBox(BaseModel):
    """The context crop a fill was generated in, in pixels of the EXIF-oriented original."""

    left: int = Field(ge=0)
    top: int = Field(ge=0)
    width: int = Field(gt=0)
    height: int = Field(gt=0)


class ImageFill(BaseModel):
    """One kept generative fill. Its stored pixels are authoritative; the rest is provenance."""

    id: str = Field(pattern=FILL_ID_PATTERN)
    #: The fill it was generated on top of; ``None`` for one made from the bare original.
    parent_id: str | None = Field(None, pattern=FILL_ID_PATTERN)
    #: SHA-256 of the original file the chain was generated from.
    source_digest: str = Field(pattern=r"^[0-9a-f]{64}$")
    box: FillBox
    #: The size the model saw, which a large crop is scaled down to.
    inference_width: int = Field(gt=0)
    inference_height: int = Field(gt=0)
    #: What the user asked for; empty means the default background continuation.
    instruction: str = Field(max_length=MAX_FILL_INSTRUCTION_LENGTH)
    preset: FillPreset
    seed: int = Field(ge=0)
    #: Template name and content digest, for provenance only.
    workflow: str
    created_at: str


def validated_fills(fills: list[ImageFill]) -> list[ImageFill]:
    """Each fill must sit on the one before it: removing an earlier fill drops every later one."""
    parent: str | None = None
    for fill in fills:
        if fill.parent_id != parent:
            raise ValueError("The fills do not form one chain; remove the later fills first")
        parent = fill.id
    return fills


class ImageEditSpec(_FiniteModel):
    """Order is fill, mask, crop, mirror, rotate, scale, adjust, as in the frontend overlay."""

    #: Generated before everything else, so later edits never get baked into fill pixels.
    fills: list[ImageFill] = Field(default_factory=list, max_length=MAX_IMAGE_FILLS)
    masks: list[MaskRegion] = Field(default_factory=list, max_length=MAX_MASK_REGIONS)
    crop: EditCropRect | None = None
    mirror_h: bool = False
    mirror_v: bool = False
    #: Clockwise degrees, applied after the mirrors.
    rotate: Literal[0, 90, 180, 270] = 0
    #: Capped at 1: upscaling invents detail a caption would then describe.
    scale: float = Field(1.0, ge=MIN_EDIT_SCALE, le=1.0)
    fit: SizeFit | None = None
    adjust: ColorAdjust = Field(default_factory=ColorAdjust)
    effect: StyleEffect | None = None
    auto_adjust: AutoAdjust | None = None

    @model_validator(mode="after")
    def _check(self) -> ImageEditSpec:
        self.fills = validated_fills(self.fills)
        self.crop = validated_crop(self.crop)
        self.masks = validated_masks(self.masks)

        return self


class ImageEditStateResponse(BaseModel):
    path: str
    has_backup: bool
    spec: ImageEditSpec | None


class ImageEditResponse(BaseModel):
    path: str
    size: int
    modified_at: str
    width: int | None = None
    height: int | None = None
    has_backup: bool
    #: The live file had been replaced outside DataForge and was adopted as the original.
    replaced_externally: bool = False


#: A base64 PNG of a mask the size of the 24-megapixel frames the editor opens stays far below.
MAX_FILL_MASK_BASE64_LENGTH = 16 * 1024 * 1024


class ImageFillRequest(BaseModel):
    """Generate one fill on top of the draft's current chain."""

    #: The draft's kept fills, oldest first; the new fill is generated on top of the last one.
    fills: list[ImageFill] = Field(default_factory=list, max_length=MAX_IMAGE_FILLS - 1)
    #: Base64 PNG the size of the oriented original: white regenerates, black keeps.
    mask_png: str = Field(min_length=1, max_length=MAX_FILL_MASK_BASE64_LENGTH)
    #: What goes in the selection; empty continues the background, removing what was there.
    instruction: str = Field("", max_length=MAX_FILL_INSTRUCTION_LENGTH)
    preset: FillPreset
    #: Omitted for a random one; the result records the seed it used.
    seed: int | None = Field(None, ge=0, le=2**53 - 1)

    @model_validator(mode="after")
    def _check(self) -> ImageFillRequest:
        self.fills = validated_fills(self.fills)
        return self


class ImageFillOperationResponse(_FiniteModel):
    """One generation. Operations live in memory: after a restart the id answers 404."""

    id: str
    path: str
    status: FillOperationStatus
    preset: FillPreset
    error: str | None = None
    #: Set once it succeeded; keep it by adding it to the draft's fills.
    fill: ImageFill | None = None
    #: What ComfyUI's progress stands at; null until it samples.
    step: int | None = None
    steps: int | None = None
    #: Measured seconds per step for the active pass; null until two steps have been observed.
    seconds_per_step: float | None = Field(default=None, gt=0, allow_inf_nan=False)
    #: UTC ISO timestamp of the latest step update, for smoothing countdowns between steps.
    step_updated_at: str | None = None
    #: Estimated remaining sampling seconds at ``step_updated_at`` across active and upcoming passes.
    step_remaining_seconds: float | None = Field(default=None, ge=0, allow_inf_nan=False)


class FillPresetState(BaseModel):
    preset: FillPreset
    available: bool
    #: Why it cannot run, naming what to install or configure.
    reason: str | None = None


class FillPresetsResponse(BaseModel):
    presets: list[FillPresetState]


class AudioEditSpec(_FiniteModel):
    """Applied to the untouched original in one pass; extra fields are forbidden."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    trim_start: float = Field(0.0, ge=0.0, le=MAX_TIMELINE_SECONDS)
    #: ``None`` runs to the end.
    trim_end: float | None = Field(None, gt=0.0, le=MAX_TIMELINE_SECONDS)
    #: Seconds of the output, so a retime does not stretch them.
    fade_in: float = Field(0.0, ge=0.0, le=MAX_TIMELINE_SECONDS)
    fade_out: float = Field(0.0, ge=0.0, le=MAX_TIMELINE_SECONDS)
    fade_curve: VideoProjectFadeCurve = "equal_power"
    #: Gain: 1 unchanged, up to 2 for a boost. A file of silence is not an edit worth having.
    volume: float = Field(1.0, gt=0.0, le=MAX_EDIT_VOLUME)
    level: AudioLevel = "unchanged"
    #: Changes the length and keeps the pitch.
    speed: float = Field(1.0, ge=MIN_EDIT_SPEED, le=MAX_EDIT_SPEED)
    #: Semitones; keeps the length.
    pitch: int = Field(0, ge=-AUDIO_PITCH_MAX_SEMITONES, le=AUDIO_PITCH_MAX_SEMITONES)
    effects: AudioEffects = Field(default_factory=AudioEffects)

    @model_validator(mode="after")
    def _check(self) -> AudioEditSpec:
        if self.trim_end is not None:
            if self.trim_end <= self.trim_start:
                raise ValueError("The trim end must come after the trim start")
            kept = self.trim_end - self.trim_start
            if kept < MIN_TRIM_SECONDS:
                raise ValueError(f"A trim must keep at least {MIN_TRIM_SECONDS} seconds")
            if self.fade_in + self.fade_out > kept / self.speed + VIDEO_PROJECT_TIME_EPSILON:
                raise ValueError("The fades cannot be longer than the sound they shape")
        return self


class AudioEditStateResponse(_FiniteModel):
    path: str
    has_backup: bool
    #: Of the original, which is what the editor plays and what a trim is measured against.
    duration: float | None = None
    spec: AudioEditSpec | None


class AudioEditResponse(_FiniteModel):
    path: str
    size: int
    modified_at: str
    duration: float | None = None
    has_backup: bool
    #: The live file had been replaced outside DataForge and was adopted as the original.
    replaced_externally: bool = False


class AudioLoudnessResponse(_FiniteModel):
    #: ``None`` for silence, which loudness gating leaves out entirely.
    integrated_lufs: float | None


class MediaAudioInfoResponse(_FiniteModel):
    """Audio stream summary for a video or audio file inspected in the gallery."""

    path: str
    has_audio: bool
    codec: str | None = None
    channels: str | None = None
    sample_rate: int | None = None
    kbps: int | None = None
    duration: float | None = None
    frame_rate: float | None = None
