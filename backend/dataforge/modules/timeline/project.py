"""Editor projects: drafts beside their sources, and export snapshots."""

from __future__ import annotations

import json
import logging
import uuid
from datetime import UTC, datetime
from pathlib import Path

from dataforge.assets.changes import Changes, current_changes
from dataforge.assets.claims import claim
from dataforge.assets.constants import GALLERY_EXTENSIONS, VIDEO_PROJECT_SUFFIX
from dataforge.assets.probe.dimensions import media_info
from dataforge.assets.probe.video import probe_source
from dataforge.assets.probe.video_frames import media_has_audio
from dataforge.modules.timeline.constants import (
    VIDEO_PROJECT_AUDIO_EXTENSIONS,
    VIDEO_PROJECT_DRAFT_TAG,
    VIDEO_PROJECT_IMAGE_EXTENSIONS,
    VIDEO_PROJECT_UNTITLED_NAME,
    VIDEO_PROJECT_VIDEO_EXTENSIONS,
)
from dataforge.modules.timeline.wire import (
    VideoProject,
    VideoProjectClip,
    VideoProjectDocument,
    VideoProjectSource,
    VideoProjectSourceInfo,
    VideoProjectSourceKind,
    VideoProjectSourceStatus,
    VideoProjectSummary,
    VideoProjectTrack,
)
from dataforge.platform.files.paths import is_plain_filename, sanitize_entry_name

logger = logging.getLogger(__name__)

DEFAULT_FRAME_RATE = 24.0
DEFAULT_CANVAS = (1920, 1080)
#: Numbered names tried before giving up; far beyond anything a person makes by hand.
MAX_NUMBERED_NAMES = 9999
MAX_PROJECT_FILE_BYTES = 16 * 1024 * 1024

UNREADABLE_PROJECT_MESSAGE = "This project file cannot be read"
CONFLICT_MESSAGE = (
    "This project was saved from another window since you opened it, so saving here would "
    "discard those edits"
)


def resolve_project_source_path(folder: Path, name: str) -> Path:
    """Resolve a project source strictly to a non-symlink file inside ``folder``."""
    if not is_plain_filename(name) or sanitize_entry_name(name) is None:
        raise ValueError("A project source must be a plain file name in the project folder")
    root = folder.resolve()
    candidate = root / name
    if candidate.is_symlink():
        raise ValueError("Project sources cannot be symbolic links")
    resolved = candidate.resolve(strict=False)
    if resolved.parent != root:
        raise ValueError("A project source must reside inside the project folder")
    return candidate


class ProjectConflictError(Exception):
    """A save named an older revision than the one on disk."""


def now_iso() -> str:
    return datetime.now(tz=UTC).isoformat()


def new_id() -> str:
    return uuid.uuid4().hex[:12]


def source_kind_for(path: Path) -> VideoProjectSourceKind | None:
    suffix = path.suffix.lower()
    if suffix in VIDEO_PROJECT_VIDEO_EXTENSIONS:
        return "video"
    if suffix in VIDEO_PROJECT_IMAGE_EXTENSIONS:
        return "image"
    if suffix in VIDEO_PROJECT_AUDIO_EXTENSIONS:
        return "audio"
    return None


def snapshot_path_for(media: Path) -> Path:
    """Keeps the whole video name, like an edit backup, so `x.mp4` and `x.mov` stay apart."""
    return media.with_name(f"{media.name}{VIDEO_PROJECT_SUFFIX}")


def is_project_file(path: Path) -> bool:
    return path.name.lower().endswith(VIDEO_PROJECT_SUFFIX)


def project_stem(path: Path) -> str:
    return path.name[: -len(VIDEO_PROJECT_SUFFIX)]


def is_snapshot_file(path: Path) -> bool:
    """A snapshot's name is a media filename plus the suffix; a draft's never is."""
    return is_project_file(path) and Path(project_stem(path)).suffix.lower() in GALLERY_EXTENSIONS


def is_draft_file(path: Path) -> bool:
    return is_project_file(path) and not is_snapshot_file(path)


def numbered_name(stem: str, index: int, suffix: str) -> str:
    return f"{stem}{suffix}" if index == 1 else f"{stem}-{index}{suffix}"


def allocate_draft_path(folder: Path, stem: str) -> Path:
    base = f"{stem}{VIDEO_PROJECT_DRAFT_TAG}"
    for index in range(1, MAX_NUMBERED_NAMES + 1):
        candidate = folder / numbered_name(base, index, VIDEO_PROJECT_SUFFIX)
        if not candidate.exists():
            return candidate
    raise ValueError("No free name is left for another draft of this video")


def _stat_pair(path: Path) -> tuple[int, int]:
    """Size and modification time in microseconds, the precision a project records."""
    stat = path.stat()
    return stat.st_size, stat.st_mtime_ns // 1000


def probe_source_file(path: Path) -> VideoProjectSourceInfo:
    """Raises ``ValueError`` for an unsupported file and ``OSError`` for an unreadable one."""
    kind = source_kind_for(path)
    if kind is None:
        raise ValueError(f"{path.suffix or 'This'} files cannot be used in the video editor")
    stat = path.stat()
    size, modified_us, mtime_ns = stat.st_size, stat.st_mtime_ns // 1000, stat.st_mtime_ns

    if kind == "image":
        info = media_info(path, "image", mtime_ns, size)
        return VideoProjectSourceInfo(
            path=str(path),
            name=path.name,
            kind=kind,
            size=size,
            modified_us=modified_us,
            width=info.width,
            height=info.height,
        )

    if kind == "audio":
        info = media_info(path, "audio", mtime_ns, size)
        return VideoProjectSourceInfo(
            path=str(path),
            name=path.name,
            kind=kind,
            size=size,
            modified_us=modified_us,
            duration=info.duration,
            has_audio=True,
        )

    info = media_info(path, "video", mtime_ns, size)
    probe = probe_source(path)
    if probe.size is not None:
        width, height = probe.size
    else:
        width, height = (info.width, info.height)
    has_audio = info.has_audio if info.has_audio is not None else media_has_audio(path)
    return VideoProjectSourceInfo(
        path=str(path),
        name=path.name,
        kind=kind,
        size=size,
        modified_us=modified_us,
        duration=info.duration or probe.seconds,
        width=width,
        height=height,
        frame_rate=probe.frame_rate,
        has_audio=bool(has_audio),
    )


def source_from_info(
    info: VideoProjectSourceInfo, source_id: str | None = None
) -> VideoProjectSource:
    return VideoProjectSource(
        id=source_id or new_id(),
        name=info.name,
        kind=info.kind,
        size=info.size,
        modified_us=info.modified_us,
        duration=info.duration,
        width=info.width,
        height=info.height,
        frame_rate=info.frame_rate,
        has_audio=info.has_audio,
    )


def source_state(folder: Path, source: VideoProjectSource) -> VideoProjectSourceStatus:
    try:
        path = resolve_project_source_path(folder, source.name)
    except ValueError:
        return VideoProjectSourceStatus(
            source_id=source.id, state="missing", path=str(folder / source.name)
        )
    try:
        size, modified_us = _stat_pair(path) if path.is_file() else (None, None)
    except OSError:
        size, modified_us = None, None
    if size is None:
        state = "missing"
    elif size != source.size or modified_us != source.modified_us:
        state = "changed"
    else:
        state = "ok"
    return VideoProjectSourceStatus(source_id=source.id, state=state, path=str(path))


def source_states(folder: Path, project: VideoProject) -> list[VideoProjectSourceStatus]:
    return [source_state(folder, source) for source in project.sources]


def used_source_ids(project: VideoProject) -> set[str]:
    return {clip.source_id for clip in project.clips if clip.source_id is not None}


def project_duration(project: VideoProject) -> float:
    return max((clip.end for clip in project.clips), default=0.0)


def _even(value: int) -> int:
    return max(2, value // 2 * 2)


def default_tracks() -> list[VideoProjectTrack]:
    """Two of each kind, top to bottom as displayed: V2 above V1, then A1 and A2."""
    return [
        VideoProjectTrack(id=new_id(), kind="video", name="V2"),
        VideoProjectTrack(id=new_id(), kind="video", name="V1"),
        VideoProjectTrack(id=new_id(), kind="audio", name="A1"),
        VideoProjectTrack(id=new_id(), kind="audio", name="A2"),
    ]


def new_project_for_video(media: Path) -> VideoProject:
    """The selected file as it is now, at 00:00 on V1, with its sound linked on A1."""
    info = probe_source_file(media)
    if info.kind != "video":
        raise ValueError("Only a video can start a project")
    if info.duration is None:
        raise ValueError("The video's length could not be read, so it cannot be placed")

    source = source_from_info(info)
    tracks = default_tracks()
    v1 = tracks[1]
    a1 = tracks[2]
    link_id = new_id() if info.has_audio else None

    clips = [
        VideoProjectClip(
            id=new_id(),
            track_id=v1.id,
            kind="video",
            source_id=source.id,
            start=0.0,
            duration=info.duration,
            link_id=link_id,
        )
    ]
    if info.has_audio:
        clips.append(
            VideoProjectClip(
                id=new_id(),
                track_id=a1.id,
                kind="audio",
                source_id=source.id,
                start=0.0,
                duration=info.duration,
                link_id=link_id,
            )
        )

    width, height = (info.width, info.height) if info.width and info.height else DEFAULT_CANVAS
    stamp = now_iso()
    return VideoProject(
        id=new_id(),
        name=f"{media.stem} edit",
        created_at=stamp,
        updated_at=stamp,
        width=_even(width),
        height=_even(height),
        frame_rate=round(info.frame_rate or DEFAULT_FRAME_RATE, 3),
        initial_source_id=source.id,
        sources=[source],
        tracks=tracks,
        clips=clips,
    )


def new_empty_project() -> VideoProject:
    """No media yet: the default canvas and rate until the first video sets its own."""
    stamp = now_iso()
    return VideoProject(
        id=new_id(),
        name=VIDEO_PROJECT_UNTITLED_NAME,
        created_at=stamp,
        updated_at=stamp,
        width=DEFAULT_CANVAS[0],
        height=DEFAULT_CANVAS[1],
        frame_rate=DEFAULT_FRAME_RATE,
        tracks=default_tracks(),
    )


def read_project_file(path: Path) -> VideoProject:
    """Raises ``ValueError`` for a file that is not a valid project, ``OSError`` if unreadable."""
    if path.stat().st_size > MAX_PROJECT_FILE_BYTES:
        raise ValueError(UNREADABLE_PROJECT_MESSAGE)
    raw = path.read_text(encoding="utf-8")
    try:
        return VideoProject.model_validate(json.loads(raw))
    except (ValueError, RecursionError) as exc:
        logger.warning("Unreadable video project %s", path.name, exc_info=True)
        raise ValueError(UNREADABLE_PROJECT_MESSAGE) from exc


def serialize_project(project: VideoProject) -> str:
    return json.dumps(project.model_dump(mode="json"), indent=2, allow_nan=False)


def document_for(path: Path | None, folder: Path, project: VideoProject) -> VideoProjectDocument:
    return VideoProjectDocument(
        path=str(path) if path is not None else None,
        folder=str(folder),
        project=project,
        sources=source_states(folder, project),
    )


def start_document(media: Path) -> VideoProjectDocument:
    """An exported video reopens its edit as an unsaved draft; others start a new project."""
    snapshot = snapshot_path_for(media)
    if snapshot.is_file():
        recorded = read_project_file(snapshot)
        stamp = now_iso()
        project = recorded.model_copy(
            update={"id": new_id(), "revision": 0, "created_at": stamp, "updated_at": stamp}
        )
        document = document_for(None, media.parent, project)
        document.opened_from_export = str(media)
        return document
    return document_for(None, media.parent, new_project_for_video(media))


PROJECT_CREATE_LOCK_NAME = ".df-project-create.lock"


def _draft_stem(project: VideoProject) -> str:
    initial = next((s for s in project.sources if s.id == project.initial_source_id), None)
    raw = Path(initial.name).stem if initial is not None else project.name
    cleaned = "".join(ch if ch.isalnum() or ch in "-_ " else "-" for ch in raw).strip(" .")
    if not cleaned:
        return "project"
    return sanitize_entry_name(cleaned) or "project"


def checked_draft_path(folder: Path, path: Path) -> Path:
    """Saving and deleting reach drafts in the project's own folder, never a snapshot."""
    if path.parent != folder:
        raise ValueError("A draft is saved in the folder of its sources")
    if not is_draft_file(path):
        raise ValueError("Only an editor draft can be changed; an export's record stays as made")
    return path


def save_project(
    folder: Path,
    path: Path | None,
    base_revision: int | None,
    project: VideoProject,
    *,
    changes: Changes | None = None,
    run_id: str | None = None,
) -> tuple[Path, VideoProject]:
    """Write the next revision; a draft not at ``base_revision`` on disk is refused."""
    active_changes = changes if changes is not None else current_changes()
    if path is None:
        with claim([folder / PROJECT_CREATE_LOCK_NAME], "caption", wait_s=5.0):
            target = allocate_draft_path(folder, _draft_stem(project))
            revision = 1
            saved = project.model_copy(update={"revision": revision, "updated_at": now_iso()})
            with active_changes.begin(
                [target], "caption", wait_s=5.0, run_id=run_id, direction="replace"
            ) as ch:
                ch.write(target, serialize_project(saved))
        return target, saved

    target = checked_draft_path(folder, path)
    with active_changes.begin(
        [target], "caption", wait_s=5.0, run_id=run_id, direction="replace"
    ) as ch:
        if target.exists():
            current = read_project_file(target)
            if current.id != project.id or current.revision != base_revision:
                raise ProjectConflictError(CONFLICT_MESSAGE)
            revision = current.revision + 1
        else:
            revision = (base_revision or 0) + 1
        saved = project.model_copy(update={"revision": revision, "updated_at": now_iso()})
        ch.write(target, serialize_project(saved))
    return target, saved


def thumbnail_path(folder: Path, project: VideoProject) -> str | None:
    """The first video while its file exists, else the earliest picture still shown."""
    sources = {source.id: source for source in project.sources}
    candidates = [sources.get(project.initial_source_id or "")]
    pictured = sorted(
        (clip for clip in project.clips if clip.kind in ("video", "image")),
        key=lambda clip: clip.start,
    )
    candidates += [sources.get(clip.source_id or "") for clip in pictured]
    for source in candidates:
        if source is None:
            continue
        try:
            candidate = resolve_project_source_path(folder, source.name)
        except ValueError:
            continue
        if candidate.is_file():
            return str(candidate)
    return None


def summarize_draft(path: Path) -> VideoProjectSummary | None:
    """None for a draft that cannot be read."""
    try:
        project = read_project_file(path)
    except OSError, ValueError:
        return None
    initial = next((s for s in project.sources if s.id == project.initial_source_id), None)
    return VideoProjectSummary(
        path=str(path),
        name=project.name,
        updated_at=project.updated_at,
        duration=project_duration(project),
        frame_rate=project.frame_rate,
        clip_count=len(project.clips),
        initial_source_name=initial.name if initial else None,
        thumbnail_path=thumbnail_path(path.parent, project),
    )


def list_drafts(folder: Path) -> list[VideoProjectSummary]:
    try:
        entries = [entry for entry in folder.iterdir() if is_draft_file(entry)]
    except OSError:
        return []
    summaries = [summary for entry in entries if (summary := summarize_draft(entry))]
    summaries.sort(key=lambda summary: summary.updated_at, reverse=True)
    return summaries


def delete_draft(folder: Path, path: Path) -> None:
    """Only the draft's own file; its sources and earlier exports are not touched."""
    target = checked_draft_path(folder, path)
    with claim([target], "delete", wait_s=5.0):
        target.unlink()
