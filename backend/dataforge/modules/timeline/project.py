"""Editor projects: drafts beside their sources, and export snapshots."""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from dataforge.assets.changes import Changes
from dataforge.assets.constants import GALLERY_EXTENSIONS, VIDEO_PROJECT_SUFFIX
from dataforge.assets.probe.dimensions import media_info
from dataforge.assets.probe.video import probe_source
from dataforge.assets.probe.video_frames import media_has_audio
from dataforge.assets.project_files import (
    allocate_project_path,
    delete_project_file,
    first_source_file,
    new_id,
    now_iso,
    project_file_stem,
    project_files_in,
    read_project,
    resolve_project_source_path,
    save_project_file,
    summarize_projects,
)
from dataforge.assets.project_index import ProjectIndex
from dataforge.modules.timeline.constants import (
    VIDEO_PROJECT_AUDIO_EXTENSIONS,
    VIDEO_PROJECT_DRAFT_TAG,
    VIDEO_PROJECT_IMAGE_EXTENSIONS,
    VIDEO_PROJECT_MIN_CLIP_SECONDS,
    VIDEO_PROJECT_STILL_SECONDS,
    VIDEO_PROJECT_UNTITLED_NAME,
    VIDEO_PROJECT_VIDEO_EXTENSIONS,
)
from dataforge.modules.timeline.wire import (
    MAX_PROJECT_SOURCES,
    VideoProject,
    VideoProjectClip,
    VideoProjectDocument,
    VideoProjectMarker,
    VideoProjectSource,
    VideoProjectSourceInfo,
    VideoProjectSourceKind,
    VideoProjectSourceStatus,
    VideoProjectSummary,
    VideoProjectTrack,
)

DEFAULT_FRAME_RATE = 24.0
DEFAULT_CANVAS = (1920, 1080)

#: The drafts of every folder the app has seen.
DRAFT_INDEX = ProjectIndex("video_project_drafts")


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


def _on_frame(seconds: float, frame_rate: float) -> float:
    """As many whole frames as fit, so that the cut after them lies between two."""
    return math.floor(seconds * frame_rate + 1e-3) / frame_rate


def new_project_for_sequence(
    name: str, media: Sequence[Path], *, chapters: Mapping[int, str]
) -> VideoProject:
    """The files one after the other on V1, with their sound linked on A1.

    ``chapters`` name the places of the files that begin one; each gets a marker.
    """
    if len(media) > MAX_PROJECT_SOURCES:
        raise ValueError(f"A video project holds up to {MAX_PROJECT_SOURCES} files")
    with ThreadPoolExecutor(max_workers=8) as pool:
        infos = list(pool.map(probe_source_file, media))
    film = next((info for info in infos if info.kind == "video"), None)
    canvas = film or next((info for info in infos if info.kind == "image"), None)
    width, height = DEFAULT_CANVAS
    if canvas and canvas.width and canvas.height:
        width, height = canvas.width, canvas.height
    frame_rate = round((film.frame_rate if film else None) or DEFAULT_FRAME_RATE, 3)

    tracks = default_tracks()
    _, v1, a1, _ = tracks
    sources: list[VideoProjectSource] = []
    clips: list[VideoProjectClip] = []
    markers: list[VideoProjectMarker] = []
    start = 0.0
    for index, info in enumerate(infos):
        length = VIDEO_PROJECT_STILL_SECONDS if info.kind == "image" else info.duration
        if length is None:
            raise ValueError(f"The length of {info.name} could not be read")
        duration = max(_on_frame(length, frame_rate), VIDEO_PROJECT_MIN_CLIP_SECONDS)
        if index in chapters:
            markers.append(VideoProjectMarker(id=new_id(), time=start, name=chapters[index][:80]))
        source = source_from_info(info)
        sources.append(source)
        sounds = info.kind == "video" and info.has_audio
        clip = VideoProjectClip(
            id=new_id(),
            track_id=a1.id if info.kind == "audio" else v1.id,
            kind=info.kind,
            source_id=source.id,
            start=start,
            duration=duration,
            link_id=new_id() if sounds else None,
        )
        clips.append(clip)
        if sounds:
            linked = {"id": new_id(), "track_id": a1.id, "kind": "audio"}
            clips.append(clip.model_copy(update=linked))
        # Counted in frames, as many lengths added up would drift off them.
        start = round((start + duration) * frame_rate) / frame_rate

    stamp = now_iso()
    return VideoProject(
        id=new_id(),
        name=name,
        created_at=stamp,
        updated_at=stamp,
        width=_even(width),
        height=_even(height),
        frame_rate=frame_rate,
        sources=sources,
        tracks=tracks,
        clips=clips,
        markers=markers,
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
    return read_project(path, VideoProject)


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


def _draft_stem(project: VideoProject) -> str:
    initial = next((s for s in project.sources if s.id == project.initial_source_id), None)
    return project_file_stem(Path(initial.name).stem if initial is not None else project.name)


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
    changes: Changes,
    run_id: str | None = None,
) -> tuple[Path, VideoProject]:
    """Write the next revision; a draft not at ``base_revision`` on disk is refused."""
    return save_project_file(
        folder,
        None if path is None else checked_draft_path(folder, path),
        base_revision,
        project,
        allocate=lambda: allocate_project_path(
            folder, f"{_draft_stem(project)}{VIDEO_PROJECT_DRAFT_TAG}", VIDEO_PROJECT_SUFFIX
        ),
        changes=changes,
        run_id=run_id,
    )


def thumbnail_path(folder: Path, project: VideoProject) -> str | None:
    """The first video while its file exists, else the earliest picture still shown."""
    sources = {source.id: source for source in project.sources}
    candidates = [sources.get(project.initial_source_id or "")]
    pictured = sorted(
        (clip for clip in project.clips if clip.kind in ("video", "image")),
        key=lambda clip: clip.start,
    )
    candidates += [sources.get(clip.source_id or "") for clip in pictured]
    return first_source_file(folder, (source.name for source in candidates if source is not None))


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
    return summarize_projects(project_files_in(folder, is_draft_file), summarize_draft)


def delete_draft(folder: Path, path: Path, *, changes: Changes) -> None:
    """Only the draft's own file; its sources and earlier exports are not touched."""
    delete_project_file(checked_draft_path(folder, path), changes=changes)
