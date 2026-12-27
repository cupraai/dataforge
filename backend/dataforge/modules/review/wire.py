from typing import Literal

from pydantic import BaseModel, Field, model_validator

from dataforge.assets.wire import MediaDeleteResponse
from dataforge.engine.wire import JobSelectionRequest, VideoFrameRate
from dataforge.modules.review.constants import (
    DEFAULT_QUALITY_IMAGE_RESOLUTION,
    DEFAULT_QUALITY_MAX_SECONDS,
    DEFAULT_QUALITY_MIN_SECONDS,
    DEFAULT_QUALITY_VIDEO_RESOLUTION,
    MAX_QUALITY_CLIP_SECONDS,
    MAX_QUALITY_RESOLUTION,
    MIN_QUALITY_RESOLUTION,
)
from dataforge.platform.wire import _FiniteModel

#: Named rather than a raw distance so the wire does not depend on hash width.
type DuplicateThreshold = Literal["exact", "near", "loose"]

#: ``error``: AI-Toolkit skips or cannot use the file, or it teaches an obvious defect.
type QualitySeverity = Literal["error", "warning"]

#: ``QUALITY_CHECK_LABELS`` in constants names each one.
type QualityCheck = Literal[
    "unreadable",
    "truncated",
    "trainer_skips",
    "low_resolution",
    "extreme_aspect",
    "anamorphic",
    "scene_cut",
    "too_short",
    "too_long",
    "soft",
    "motion_blur",
    "interlaced",
    "compression",
    "low_bitrate",
    "noise",
    "posterized",
    "palette",
    "borders",
    "dark",
    "bright",
    "low_contrast",
    "blown_highlights",
    "crushed_shadows",
    "monochrome",
    "hdr",
    "color_profile",
    "cmyk",
    "transparency",
    "animated",
    "static",
    "low_frame_rate",
    "variable_frame_rate",
    "repeated_frames",
    "frozen",
    "fade",
    "flicker",
]


class QualityFinding(BaseModel):
    check: QualityCheck
    severity: QualitySeverity
    #: One sentence with the measured numbers, written for the gallery.
    message: str


class DuplicateResolveRequest(BaseModel):
    keep: str
    #: Deleted through the same path as any other media delete.
    discard: list[str]


class DuplicateResolveResponse(BaseModel):
    kept: str
    deleted: list[str]
    failed: list[str] = Field(default_factory=list)
    #: Every delete that went through: what it recycled for an undo, and what it left behind.
    deletes: list[MediaDeleteResponse] = Field(default_factory=list)


class DuplicateDismissRequest(BaseModel):
    #: Findings are cleared and no media is touched.
    paths: list[str]


class DuplicateDismissResponse(BaseModel):
    cleared: list[str]
    failed: list[str] = Field(default_factory=list)


class QualityDismissRequest(BaseModel):
    #: Findings are cleared and no media is touched; a rerun can flag the files again.
    paths: list[str] = Field(min_length=1)


class QualityDismissResponse(BaseModel):
    cleared: list[str]
    failed: list[str] = Field(default_factory=list)


class QualityCheckRequest(BaseModel):
    #: Checked with its folder's remembered Check quality settings, as the job would.
    path: str


class FindDuplicatesJobSettings(BaseModel):
    threshold: DuplicateThreshold = "near"


class FindDuplicatesStartRequest(JobSelectionRequest, FindDuplicatesJobSettings):
    pass


class CheckQualityJobSettings(_FiniteModel):
    """What the files will be trained at, so a finding is judged at that size and rate."""

    resolution: int = Field(
        DEFAULT_QUALITY_IMAGE_RESOLUTION, ge=MIN_QUALITY_RESOLUTION, le=MAX_QUALITY_RESOLUTION
    )
    video_resolution: int = Field(
        DEFAULT_QUALITY_VIDEO_RESOLUTION, ge=MIN_QUALITY_RESOLUTION, le=MAX_QUALITY_RESOLUTION
    )
    #: AI-Toolkit's dataset ``fps``; with auto frame count a clip trains at its real length.
    fps: VideoFrameRate = 24
    min_seconds: float = Field(DEFAULT_QUALITY_MIN_SECONDS, ge=0, le=MAX_QUALITY_CLIP_SECONDS)
    max_seconds: float = Field(DEFAULT_QUALITY_MAX_SECONDS, gt=0, le=MAX_QUALITY_CLIP_SECONDS)

    @model_validator(mode="after")
    def _ordered_lengths(self) -> CheckQualityJobSettings:
        if self.min_seconds > self.max_seconds:
            raise ValueError("The shortest clip length must not exceed the longest")
        return self


class CheckQualityStartRequest(JobSelectionRequest, CheckQualityJobSettings):
    pass
