from itertools import pairwise
from pathlib import Path
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints, model_validator

from dataforge.modules.editing.constants import AUDIO_EQ_MAX_DB, VIDEO_PROJECT_TIME_EPSILON
from dataforge.modules.editing.wire import (
    MAX_EDIT_SPEED,
    MAX_EDIT_VOLUME,
    MAX_TIMELINE_SECONDS,
    MIN_EDIT_SPEED,
    MIN_EDIT_VOLUME,
    AudioEffects,
    AutoAdjust,
    ColorAdjust,
    EditCropRect,
    StyleEffect,
    VideoProjectFadeCurve,
    validated_crop,
)
from dataforge.modules.timeline.constants import (
    VIDEO_PROJECT_AUDIO_EXTENSIONS,
    VIDEO_PROJECT_IMAGE_EXTENSIONS,
    VIDEO_PROJECT_MAX_KEYFRAMES,
    VIDEO_PROJECT_MAX_TRACKS,
    VIDEO_PROJECT_MIN_CLIP_SECONDS,
    VIDEO_PROJECT_VIDEO_EXTENSIONS,
)
from dataforge.platform.files.paths import is_plain_filename
from dataforge.platform.wire import AudioLevel, _FiniteModel

type VideoProjectSourceKind = Literal["video", "image", "audio"]

type VideoProjectTrackKind = Literal["video", "audio"]

type VideoProjectClipKind = Literal["video", "image", "audio", "title"]

#: ``fit`` letterboxes inside the canvas, ``fill`` covers it and crops the overflow.
type VideoProjectFitMode = Literal["fit", "fill"]

type VideoProjectTitleAlign = Literal["left", "center", "right"]

#: ``source`` keeps the project's own size; the others fix the short side.
type VideoProjectSizePreset = Literal["source", "480p", "720p", "1080p", "1440p", "2160p"]

type VideoProjectOrientation = Literal["landscape", "portrait", "square"]

type VideoProjectQuality = Literal["standard", "high", "small"]

#: ``changed`` means the file's size or modification time no longer matches the recorded one.
type VideoProjectSourceState = Literal["ok", "missing", "changed"]

type VideoProjectExportStatus = Literal["running", "completed", "failed", "cancelled"]

#: How a keyframe travels to the next one; ``hold`` keeps its value until the next one starts.
type VideoProjectEasing = Literal["linear", "ease_in", "ease_out", "ease_in_out", "hold"]

MAX_PROJECT_SOURCES = 500

MAX_PROJECT_CLIPS = 1000

MAX_PROJECT_TRANSITIONS = 1000

MAX_PROJECT_DIMENSION = 7680

MIN_PROJECT_DIMENSION = 16

MAX_PROJECT_FRAME_RATE = 120.0

MAX_TITLE_LENGTH = 500

MAX_PROJECT_MARKERS = 500

_PROJECT_SOURCE_EXTENSIONS: dict[str, set[str]] = {
    "video": VIDEO_PROJECT_VIDEO_EXTENSIONS,
    "image": VIDEO_PROJECT_IMAGE_EXTENSIONS,
    "audio": VIDEO_PROJECT_AUDIO_EXTENSIONS,
}

type HexColor = Annotated[str, StringConstraints(pattern=r"^#[0-9a-fA-F]{6}$")]

type ProjectId = Annotated[str, StringConstraints(min_length=1, max_length=64)]


class VideoProjectSource(_FiniteModel):
    """A file in the project's own folder, named rather than pathed so the folder can move."""

    id: ProjectId
    name: Annotated[str, StringConstraints(min_length=1, max_length=255)]
    kind: VideoProjectSourceKind
    #: Size and mtime when the source was added or accepted, in µs (2**53 safe in a browser).
    size: int = Field(ge=0)
    modified_us: int = Field(ge=0)
    duration: float | None = Field(None, gt=0, le=MAX_TIMELINE_SECONDS)
    width: int | None = Field(None, gt=0)
    height: int | None = Field(None, gt=0)
    frame_rate: float | None = Field(None, gt=0)
    has_audio: bool = False

    @model_validator(mode="after")
    def _check_name(self) -> VideoProjectSource:
        name = self.name
        if not is_plain_filename(name):
            raise ValueError("A source name must be a plain file name in the project folder")
        suffix = Path(name).suffix.lower()
        if suffix not in _PROJECT_SOURCE_EXTENSIONS[self.kind]:
            raise ValueError(f"A {self.kind} source must name a supported {self.kind} file")
        return self


class VideoProjectTrack(_FiniteModel):
    id: ProjectId
    kind: VideoProjectTrackKind
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]
    locked: bool = False
    #: Video tracks only: a hidden track is left out of the preview and the export.
    hidden: bool = False
    #: Audio tracks only.
    muted: bool = False
    solo: bool = False
    #: Audio tracks only: multiplies every clip on the track.
    gain: float = Field(1.0, ge=MIN_EDIT_VOLUME, le=MAX_EDIT_VOLUME)
    #: Audio tracks only: while one of its clips sounds, the other tracks are ducked.
    speech: bool = False
    #: Ripple edits on other tracks move this one too; off, only linked clips follow.
    sync_lock: bool = True
    #: Display only: the lane shrinks to clip names; preview and export ignore it.
    collapsed: bool = False


class VideoProjectTransform(_FiniteModel):
    """Offsets are fractions of the canvas, measured from its center to the clip's center."""

    x: float = Field(0.0, ge=-2.0, le=2.0)
    y: float = Field(0.0, ge=-2.0, le=2.0)
    #: Multiplies the fit or fill size.
    scale: float = Field(1.0, ge=0.05, le=8.0)
    #: Clockwise degrees.
    rotation: float = Field(0.0, ge=-360.0, le=360.0)
    opacity: float = Field(1.0, ge=0.0, le=1.0)


class VideoProjectKeyframe(_FiniteModel):
    """Timeline seconds from the clip's start; may lie outside the clip after a split or trim."""

    time: float = Field(ge=-86400.0, le=86400.0)
    value: float
    #: Shapes the way from this keyframe to the next one.
    easing: VideoProjectEasing = "linear"


type KeyframeList = Annotated[
    list[VideoProjectKeyframe], Field(max_length=VIDEO_PROJECT_MAX_KEYFRAMES)
]

#: The range each animated property accepts, as its static value does.
KEYFRAME_RANGES: dict[str, tuple[float, float]] = {
    "x": (-2.0, 2.0),
    "y": (-2.0, 2.0),
    "scale": (0.05, 8.0),
    "rotation": (-360.0, 360.0),
    "opacity": (0.0, 1.0),
    "gain": (MIN_EDIT_VOLUME, MAX_EDIT_VOLUME),
    "bass": (-AUDIO_EQ_MAX_DB, AUDIO_EQ_MAX_DB),
    "mid": (-AUDIO_EQ_MAX_DB, AUDIO_EQ_MAX_DB),
    "treble": (-AUDIO_EQ_MAX_DB, AUDIO_EQ_MAX_DB),
}


class VideoProjectKeyframes(BaseModel):
    """Per property in time order; keyframes override the static value, holding at both ends."""

    x: KeyframeList = Field(default_factory=list)
    y: KeyframeList = Field(default_factory=list)
    scale: KeyframeList = Field(default_factory=list)
    rotation: KeyframeList = Field(default_factory=list)
    opacity: KeyframeList = Field(default_factory=list)
    #: Audio clips only: the gain envelope.
    gain: KeyframeList = Field(default_factory=list)
    #: Audio clips only: the EQ bands of ``audio_effects``, in dB.
    bass: KeyframeList = Field(default_factory=list)
    mid: KeyframeList = Field(default_factory=list)
    treble: KeyframeList = Field(default_factory=list)

    @model_validator(mode="after")
    def _check(self) -> VideoProjectKeyframes:
        for name, (low, high) in KEYFRAME_RANGES.items():
            keys: list[VideoProjectKeyframe] = getattr(self, name)
            for before, after in pairwise(keys):
                if after.time <= before.time + VIDEO_PROJECT_TIME_EPSILON:
                    raise ValueError(f"{name} keyframes must be apart and in time order")
            if any(not low <= key.value <= high for key in keys):
                raise ValueError(f"{name} keyframes must lie between {low} and {high}")
        return self


class VideoProjectFont(BaseModel):
    """An installed family and one of its styles, as Pillow names them; see ``system_fonts``."""

    family: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    style: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)] = (
        "Regular"
    )


class VideoProjectTitle(_FiniteModel):
    """A static text layer drawn over the full canvas."""

    text: Annotated[str, StringConstraints(max_length=MAX_TITLE_LENGTH)] = "Title"
    #: Line height as a fraction of the canvas height.
    size: float = Field(0.08, ge=0.01, le=0.5)
    color: HexColor = "#ffffff"
    align: VideoProjectTitleAlign = "center"
    #: Anchor point as fractions of the canvas; ``align`` decides which edge sits on it.
    x: float = Field(0.5, ge=0.0, le=1.0)
    y: float = Field(0.5, ge=0.0, le=1.0)
    #: Fraction of the text size; 0 draws no outline.
    outline: float = Field(0.0, ge=0.0, le=0.25)
    outline_color: HexColor = "#000000"
    #: None draws the default font, as does a family this machine does not have.
    font: VideoProjectFont | None = None


class VideoProjectClip(_FiniteModel):
    """Timeline seconds; ``source_in`` begins the take, spanning ``duration * speed``."""

    id: ProjectId
    track_id: ProjectId
    kind: VideoProjectClipKind
    #: None for titles only.
    source_id: ProjectId | None = None
    start: float = Field(ge=0.0, le=MAX_TIMELINE_SECONDS)
    #: Whole frames subtracted from each other can end a hair under the shortest length.
    duration: float = Field(
        ge=VIDEO_PROJECT_MIN_CLIP_SECONDS - VIDEO_PROJECT_TIME_EPSILON,
        le=MAX_TIMELINE_SECONDS,
    )
    source_in: float = Field(0.0, ge=0.0, le=MAX_TIMELINE_SECONDS)
    speed: float = Field(1.0, ge=MIN_EDIT_SPEED, le=MAX_EDIT_SPEED)
    #: Clips sharing a link id move, trim, split and retime together.
    link_id: ProjectId | None = None
    transform: VideoProjectTransform = Field(default_factory=VideoProjectTransform)
    crop: EditCropRect | None = None
    fit: VideoProjectFitMode = "fit"
    adjust: ColorAdjust = Field(default_factory=ColorAdjust)
    effect: StyleEffect | None = None
    #: What the wand last read, so its dial can rescale it; ``adjust`` already includes it.
    auto_adjust: AutoAdjust | None = None
    #: Audio clips only.
    gain: float = Field(1.0, ge=MIN_EDIT_VOLUME, le=MAX_EDIT_VOLUME)
    fade_in: float = Field(0.0, ge=0.0, le=MAX_TIMELINE_SECONDS)
    fade_out: float = Field(0.0, ge=0.0, le=MAX_TIMELINE_SECONDS)
    #: Audio clips only: the shape of its fades and of the crossfades it takes part in.
    fade_curve: VideoProjectFadeCurve = "equal_power"
    #: Audio clips only.
    audio_effects: AudioEffects = Field(default_factory=AudioEffects)
    title: VideoProjectTitle | None = None
    keyframes: VideoProjectKeyframes = Field(default_factory=VideoProjectKeyframes)

    @property
    def end(self) -> float:
        return self.start + self.duration

    @model_validator(mode="after")
    def _check(self) -> VideoProjectClip:
        self.crop = validated_crop(self.crop)
        if self.kind == "title":
            if self.source_id is not None or self.title is None:
                raise ValueError("A title clip carries its text and no source")
        elif self.source_id is None:
            raise ValueError(f"A {self.kind} clip needs a source")
        if self.fade_in + self.fade_out > self.duration + VIDEO_PROJECT_TIME_EPSILON:
            raise ValueError("A clip's fades cannot be longer than the clip")
        keys = self.keyframes
        if self.kind == "audio":
            if keys.x or keys.y or keys.scale or keys.rotation or keys.opacity:
                raise ValueError("Only pictures and titles animate a transform")
        elif keys.gain or keys.bass or keys.mid or keys.treble:
            raise ValueError("Only sound clips animate their sound")
        if self.effect is not None and self.kind not in ("image", "video"):
            raise ValueError("Only image and video clips carry style effects")
        if self.kind != "audio" and self.audio_effects != AudioEffects():
            raise ValueError("Only sound clips carry sound effects")
        return self


class VideoProjectTransition(BaseModel):
    """A cross-dissolve. Its length is the overlap of the two clips, never stored on its own."""

    id: ProjectId
    from_clip_id: ProjectId
    to_clip_id: ProjectId


class VideoProjectMarker(_FiniteModel):
    """A named point on the timeline, such as a beat or a shot note. Edits never move it."""

    id: ProjectId
    time: float = Field(ge=0.0, le=MAX_TIMELINE_SECONDS)
    name: Annotated[str, StringConstraints(strip_whitespace=True, max_length=80)] = ""
    note: Annotated[str, StringConstraints(max_length=500)] = ""


class VideoProjectExportSettings(BaseModel):
    #: Empty asks for the default, the project's own name.
    filename: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)] = ""
    size: VideoProjectSizePreset = "source"
    #: None follows the project's own shape.
    orientation: VideoProjectOrientation | None = None
    quality: VideoProjectQuality = "standard"
    copy_caption: bool = False
    audio_level: AudioLevel = "limit"


class VideoProjectMix(_FiniteModel):
    #: Multiplies the whole mix before the export's level stage.
    master_gain: float = Field(1.0, ge=MIN_EDIT_VOLUME, le=MAX_EDIT_VOLUME)
    #: What tracks other than speech are multiplied by while speech sounds; 1 turns it off.
    duck_gain: float = Field(0.25, ge=0.0, le=1.0)


class VideoProject(_FiniteModel):
    """Tracks top to bottom as displayed: a video track composites above those listed after it."""

    format_version: Literal[1] = 1
    id: ProjectId
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    #: Bumped by every save; a save naming an older revision is refused.
    revision: int = Field(0, ge=0)
    created_at: str
    updated_at: str
    width: int = Field(ge=MIN_PROJECT_DIMENSION, le=MAX_PROJECT_DIMENSION)
    height: int = Field(ge=MIN_PROJECT_DIMENSION, le=MAX_PROJECT_DIMENSION)
    frame_rate: float = Field(gt=0.0, le=MAX_PROJECT_FRAME_RATE)
    #: Shows in gaps, around fitted pictures and in an export's padding.
    background: HexColor = "#000000"
    #: The video the project was started from; its caption is the one an export may copy.
    initial_source_id: ProjectId | None = None
    sources: list[VideoProjectSource] = Field(default_factory=list, max_length=MAX_PROJECT_SOURCES)
    tracks: list[VideoProjectTrack] = Field(min_length=1, max_length=VIDEO_PROJECT_MAX_TRACKS)
    clips: list[VideoProjectClip] = Field(default_factory=list, max_length=MAX_PROJECT_CLIPS)
    transitions: list[VideoProjectTransition] = Field(
        default_factory=list, max_length=MAX_PROJECT_TRANSITIONS
    )
    mix: VideoProjectMix = Field(default_factory=VideoProjectMix)
    #: In time order.
    markers: list[VideoProjectMarker] = Field(default_factory=list, max_length=MAX_PROJECT_MARKERS)
    export: VideoProjectExportSettings = Field(default_factory=VideoProjectExportSettings)

    @model_validator(mode="after")
    def _check(self) -> VideoProject:
        validate_project_structure(self)
        return self


_CLIP_KINDS_BY_TRACK: dict[str, frozenset[str]] = {
    "video": frozenset({"video", "image", "title"}),
    "audio": frozenset({"audio"}),
}

_SOURCE_KINDS_BY_CLIP: dict[str, frozenset[str]] = {
    "video": frozenset({"video"}),
    "image": frozenset({"image"}),
    "audio": frozenset({"audio", "video"}),
}


def _unique(ids: list[str], what: str) -> None:
    if len(set(ids)) != len(ids):
        raise ValueError(f"Two {what} share an id")


def validate_project_structure(project: VideoProject) -> None:
    """Video overlaps only within a dissolve; see ``check_crossfades`` for sound."""
    _unique([source.id for source in project.sources], "sources")
    _unique([track.id for track in project.tracks], "tracks")
    _unique([clip.id for clip in project.clips], "clips")
    _unique([transition.id for transition in project.transitions], "transitions")
    _unique([marker.id for marker in project.markers], "markers")
    if any(b.time < a.time for a, b in pairwise(project.markers)):
        raise ValueError("Markers must be in time order")

    sources = {source.id: source for source in project.sources}
    tracks = {track.id: track for track in project.tracks}
    clips = {clip.id: clip for clip in project.clips}

    if project.initial_source_id is not None and project.initial_source_id not in sources:
        raise ValueError("The initial source is not one of the project's sources")

    for clip in project.clips:
        track = tracks.get(clip.track_id)
        if track is None:
            raise ValueError(f"Clip {clip.id} is on a track the project does not have")
        if clip.kind not in _CLIP_KINDS_BY_TRACK[track.kind]:
            raise ValueError(f"A {clip.kind} clip cannot sit on a {track.kind} track")
        if clip.source_id is not None:
            source = sources.get(clip.source_id)
            if source is None:
                raise ValueError(f"Clip {clip.id} names a source the project does not have")
            if source.kind not in _SOURCE_KINDS_BY_CLIP[clip.kind]:
                raise ValueError(f"A {clip.kind} clip cannot play a {source.kind} file")

    paired: set[frozenset[str]] = set()
    for transition in project.transitions:
        first = clips.get(transition.from_clip_id)
        second = clips.get(transition.to_clip_id)
        if first is None or second is None:
            raise ValueError("A dissolve names a clip the project does not have")
        if first.track_id != second.track_id or tracks[first.track_id].kind != "video":
            raise ValueError("A dissolve joins two clips on the same video track")
        if not (first.start < second.start < first.end - VIDEO_PROJECT_TIME_EPSILON):
            raise ValueError("A dissolve needs its second clip to overlap the end of the first")
        if second.end <= first.end:
            raise ValueError("A dissolve's second clip must run past the first")
        pair = frozenset({first.id, second.id})
        if pair in paired:
            raise ValueError("Two dissolves join the same pair of clips")
        paired.add(pair)

    by_track: dict[str, list[VideoProjectClip]] = {}
    for clip in project.clips:
        by_track.setdefault(clip.track_id, []).append(clip)
    for track_id, track_clips in by_track.items():
        ordered = sorted(track_clips, key=lambda clip: clip.start)
        if tracks[track_id].kind == "audio":
            check_crossfades(ordered, tracks[track_id].name)
            continue
        for index, clip in enumerate(ordered):
            for later in ordered[index + 1 :]:
                if later.start >= clip.end - VIDEO_PROJECT_TIME_EPSILON:
                    break
                if frozenset({clip.id, later.id}) not in paired:
                    track = tracks[clip.track_id]
                    raise ValueError(f"Two clips overlap on {track.name}")


def check_crossfades(ordered: list[VideoProjectClip], track_name: str) -> None:
    """Sound may cross-fade into the next clip, but never cover one or stack three."""
    for index, clip in enumerate(ordered):
        for later in ordered[index + 1 :]:
            if later.start >= clip.end - VIDEO_PROJECT_TIME_EPSILON:
                break
            if later is not ordered[index + 1]:
                raise ValueError(f"Three clips overlap on {track_name}")
            if later.start <= clip.start + VIDEO_PROJECT_TIME_EPSILON or later.end <= clip.end:
                raise ValueError(f"A clip on {track_name} covers another one whole")


class VideoProjectSourceStatus(BaseModel):
    source_id: str
    state: VideoProjectSourceState
    #: Where the source is looked for: the project folder joined with its name.
    path: str


class VideoProjectDocument(BaseModel):
    """A project as the editor opens it, with each source checked against the folder."""

    #: None for a project not saved yet; the first save allocates a draft name.
    path: str | None = None
    folder: str
    project: VideoProject
    sources: list[VideoProjectSourceStatus] = Field(default_factory=list)
    #: The exported video this project is the snapshot of, when opened from one.
    opened_from_export: str | None = None


class VideoProjectSummary(_FiniteModel):
    path: str
    name: str
    updated_at: str
    duration: float
    frame_rate: float
    clip_count: int
    initial_source_name: str | None = None
    #: The first video while its file exists, else the earliest video or still shown; None if none.
    thumbnail_path: str | None = None


class VideoProjectListResponse(BaseModel):
    projects: list[VideoProjectSummary] = Field(default_factory=list)


class VideoProjectSaveRequest(BaseModel):
    folder: str
    #: None saves a new draft under an allocated name.
    path: str | None = None
    #: The revision the client last read or saved; a newer one on disk refuses the save.
    base_revision: int | None = None
    project: VideoProject


class VideoProjectSaveResponse(BaseModel):
    path: str
    revision: int
    updated_at: str


class VideoProjectFontFamily(BaseModel):
    family: str
    styles: list[str]


class VideoProjectFontsResponse(BaseModel):
    families: list[VideoProjectFontFamily] = Field(default_factory=list)


class VideoProjectAutoAdjustRequest(_FiniteModel):
    """The part of a source one clip shows: its take, and its crop."""

    path: str
    start: float = Field(0.0, ge=0.0, le=MAX_TIMELINE_SECONDS)
    #: None reads to the end of the source; a still has no time and ignores both.
    end: float | None = Field(None, ge=0.0, le=MAX_TIMELINE_SECONDS)
    crop: EditCropRect | None = None

    @model_validator(mode="after")
    def _check(self) -> VideoProjectAutoAdjustRequest:
        self.crop = validated_crop(self.crop)
        return self


class VideoProjectSourceInfo(_FiniteModel):
    """What adding or relinking a file records about it."""

    path: str
    name: str
    kind: VideoProjectSourceKind
    size: int
    modified_us: int
    duration: float | None = None
    width: int | None = None
    height: int | None = None
    frame_rate: float | None = None
    has_audio: bool = False


class VideoProjectExportSpan(_FiniteModel):
    """Timeline seconds; an export of a span renders only that part of the edit."""

    start: float = Field(ge=0.0, le=MAX_TIMELINE_SECONDS)
    end: float = Field(gt=0.0, le=MAX_TIMELINE_SECONDS)

    @model_validator(mode="after")
    def _check(self) -> VideoProjectExportSpan:
        if self.end - self.start < VIDEO_PROJECT_MIN_CLIP_SECONDS:
            raise ValueError("The range to export is too short")
        return self


class VideoProjectExportRequest(BaseModel):
    folder: str
    #: The draft the export was started from, recorded for the outcome message only.
    project_path: str | None = None
    #: Frozen when the export starts: later draft edits never reach this render.
    project: VideoProject
    #: None exports the whole timeline.
    span: VideoProjectExportSpan | None = None


class VideoProjectExportState(_FiniteModel):
    id: str
    folder: str
    status: VideoProjectExportStatus
    #: 0..1 of the rendered duration.
    progress: float = 0.0
    output_path: str
    output_name: str
    project_name: str
    project_path: str | None = None
    error: str | None = None
    started_at: str
    finished_at: str | None = None
    #: Measured on the finished file; None while running or when it could not be measured.
    loudness_lufs: float | None = None
    true_peak_db: float | None = None


class VideoProjectExportsResponse(BaseModel):
    exports: list[VideoProjectExportState] = Field(default_factory=list)


class VideoProjectFrameRequest(_FiniteModel):
    """One frame of the project as the export draws it, at the project's own size."""

    folder: str
    project: VideoProject
    #: Timeline seconds; the frame showing at that time is drawn.
    time: float = Field(ge=0.0, le=MAX_TIMELINE_SECONDS)


class VideoProjectCompatibleCopyRequest(BaseModel):
    """A source video the browser cannot play, to be copied as H.264 beside it."""

    path: str


class VideoProjectGradeRequest(BaseModel):
    """A grade kept under a name; saving one under a taken name replaces it."""

    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
    adjust: ColorAdjust


class VideoProjectGrade(BaseModel):
    id: str
    name: str
    adjust: ColorAdjust
    created_at: str


class VideoProjectGradesResponse(BaseModel):
    grades: list[VideoProjectGrade] = Field(default_factory=list)


class VideoProjectVersionRequest(BaseModel):
    project: VideoProject
    label: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]


class VideoProjectVersionSummary(_FiniteModel):
    id: str
    created_at: str
    #: None for an automatic checkpoint; a named version carries the name it was saved under.
    label: str | None = None
    revision: int
    name: str
    duration: float
    clip_count: int


class VideoProjectVersionsResponse(BaseModel):
    versions: list[VideoProjectVersionSummary] = Field(default_factory=list)


class VideoProjectVersionDocument(BaseModel):
    """A stored version, with its sources checked against the folder it is restored into."""

    project: VideoProject
    sources: list[VideoProjectSourceStatus] = Field(default_factory=list)


class VideoProjectExportEvent(BaseModel):
    """Broadcast to every tab, so an export left running in the background stays visible."""

    type: Literal["video_project_export"] = "video_project_export"
    export: VideoProjectExportState
