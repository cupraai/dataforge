import io
import json
import logging
import tempfile
from pathlib import Path

from fastapi import APIRouter, HTTPException, Query, Response
from pydantic import ValidationError

from dataforge.app.api.resolve import resolve_folder, resolve_media_file
from dataforge.app.context import ContextDep
from dataforge.app.file_response import MediaFileResponse
from dataforge.assets.edit_state import original_path_for
from dataforge.assets.media_cache import ThumbnailError
from dataforge.assets.probe.video import probe_stream_color
from dataforge.modules.editing.color.auto import (
    suggest_image_adjust,
    suggest_video_adjust,
)
from dataforge.modules.editing.wire import MAX_TIMELINE_SECONDS, AutoAdjustResponse
from dataforge.modules.timeline.compatible_copy import (
    COMPATIBLE_COPY_FFMPEG_MISSING_MESSAGE,
    COMPATIBLE_COPY_OPERATION_ID,
    CompatibleCopyDetails,
    CompatibleCopySettings,
)
from dataforge.modules.timeline.export import (
    FFMPEG_MISSING_MESSAGE,
    cancel_export,
    list_exports,
    start_export,
)
from dataforge.modules.timeline.grades import delete_grade, list_grades, save_grade
from dataforge.modules.timeline.index import forget_draft, known_draft_paths, remember_drafts
from dataforge.modules.timeline.media import filmstrip, waveform
from dataforge.modules.timeline.project import (
    ProjectConflictError,
    delete_draft,
    document_for,
    is_draft_file,
    is_project_file,
    list_drafts,
    new_empty_project,
    probe_source_file,
    read_project_file,
    save_project,
    source_kind_for,
    source_states,
    start_document,
    summarize_draft,
)
from dataforge.modules.timeline.render import build_frame, render_title_image
from dataforge.modules.timeline.versions import (
    delete_project_versions,
    delete_version,
    list_versions,
    read_version,
    record_checkpoint,
    save_named_version,
)
from dataforge.modules.timeline.wire import (
    MAX_PROJECT_DIMENSION,
    MIN_PROJECT_DIMENSION,
    VideoProjectAutoAdjustRequest,
    VideoProjectCompatibleCopyRequest,
    VideoProjectDocument,
    VideoProjectExportRequest,
    VideoProjectExportsResponse,
    VideoProjectExportState,
    VideoProjectFontFamily,
    VideoProjectFontsResponse,
    VideoProjectFrameRequest,
    VideoProjectGrade,
    VideoProjectGradeRequest,
    VideoProjectGradesResponse,
    VideoProjectListResponse,
    VideoProjectSaveRequest,
    VideoProjectSaveResponse,
    VideoProjectSourceInfo,
    VideoProjectTitle,
    VideoProjectVersionDocument,
    VideoProjectVersionRequest,
    VideoProjectVersionsResponse,
    VideoProjectVersionSummary,
)
from dataforge.platform.ffmpeg.binary import ffmpeg_path
from dataforge.platform.ffmpeg.run import FfmpegCancelled, run_ffmpeg
from dataforge.platform.files.paths import normalize_user_path
from dataforge.platform.fonts import installed_families
from dataforge.platform.imaging.io import ImageReadError

logger = logging.getLogger(__name__)

router = APIRouter()

#: One frame renders only nearby clips.
FRAME_TIMEOUT_SECONDS = 120

_TIMELINE_CACHE = "public, max-age=31536000, immutable"


def _editor_source(path: str) -> Path:
    media = resolve_media_file(path)
    if source_kind_for(media) is None:
        raise HTTPException(
            status_code=400, detail=f"{media.suffix} files cannot be used in the video editor"
        )
    return media


def _project_file(path: str) -> Path:
    project = normalize_user_path(path)
    if not is_project_file(project):
        raise HTTPException(status_code=400, detail="Not a video project file")
    if not project.is_file():
        raise HTTPException(status_code=404, detail="Project not found")
    return project


@router.get("/video-projects/start", response_model=VideoProjectDocument)
def start_video_project(
    path: str = Query(..., description="Absolute path to the video the editor opens on"),
) -> VideoProjectDocument:
    """Or the edit an exported video was made from."""
    media = _editor_source(path)
    if source_kind_for(media) != "video":
        raise HTTPException(status_code=400, detail="Only a video can start a project")
    try:
        return start_document(media)
    except (ValueError, OSError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/video-projects/new", response_model=VideoProjectDocument)
def new_video_project(
    folder: str = Query(..., description="Absolute path to the folder the project works in"),
) -> VideoProjectDocument:
    """Nothing is written until the first save."""
    return document_for(None, resolve_folder(folder), new_empty_project())


@router.get("/video-projects", response_model=VideoProjectListResponse)
def list_video_projects(
    context: ContextDep,
    folder: str = Query(..., description="Absolute path to the folder holding the drafts"),
) -> VideoProjectListResponse:
    projects = list_drafts(resolve_folder(folder))
    remember_drafts(context.db, (Path(project.path) for project in projects))
    return VideoProjectListResponse(projects=projects)


@router.get("/video-projects/all", response_model=VideoProjectListResponse)
def list_all_video_projects(context: ContextDep) -> VideoProjectListResponse:
    """Newest first."""
    projects = []
    for path in known_draft_paths(context.db):
        if not path.is_file():
            forget_draft(context.db, path)
        elif is_draft_file(path) and (summary := summarize_draft(path)):
            projects.append(summary)
    projects.sort(key=lambda summary: summary.updated_at, reverse=True)
    return VideoProjectListResponse(projects=projects)


@router.get("/video-projects/project", response_model=VideoProjectDocument)
def read_video_project(
    path: str = Query(..., description="Absolute path to a draft"),
) -> VideoProjectDocument:
    project_path = _project_file(path)
    if not is_draft_file(project_path):
        raise HTTPException(status_code=400, detail="Open an export's record from its video")
    try:
        project = read_project_file(project_path)
    except (ValueError, OSError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return document_for(project_path, project_path.parent, project)


@router.put("/video-projects/project", response_model=VideoProjectSaveResponse)
def save_video_project(
    body: VideoProjectSaveRequest, context: ContextDep
) -> VideoProjectSaveResponse:
    folder = resolve_folder(body.folder)
    path = normalize_user_path(body.path) if body.path else None
    try:
        saved_path, saved = save_project(
            folder, path, body.base_revision, body.project, changes=context.changes
        )
    except ProjectConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except OSError as exc:
        raise HTTPException(
            status_code=500, detail=f"The project could not be saved: {exc}"
        ) from exc
    try:
        record_checkpoint(context.db, saved)
    except Exception:
        # A missing checkpoint only shortens the history.
        logger.warning("Could not record a checkpoint of %s", saved_path.name, exc_info=True)
    try:
        remember_drafts(context.db, [saved_path])
    except Exception:
        # Indexed again when its folder is listed.
        logger.warning("Could not index %s", saved_path.name, exc_info=True)
    return VideoProjectSaveResponse(
        path=str(saved_path), revision=saved.revision, updated_at=saved.updated_at
    )


@router.delete("/video-projects/project", status_code=204)
def delete_video_project(
    context: ContextDep,
    path: str = Query(..., description="Absolute path to a draft"),
) -> Response:
    project_path = _project_file(path)
    try:
        project_id = read_project_file(project_path).id
    except ValueError, OSError:
        project_id = None
    try:
        delete_draft(project_path.parent, project_path, changes=context.changes)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except OSError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    forget_draft(context.db, project_path)
    if project_id is not None:
        delete_project_versions(context.db, project_id)
    return Response(status_code=204)


@router.get("/video-projects/versions", response_model=VideoProjectVersionsResponse)
def list_video_project_versions(
    context: ContextDep,
    project_id: str = Query(..., min_length=1, description="The project's id"),
) -> VideoProjectVersionsResponse:
    """Newest first."""
    return VideoProjectVersionsResponse(versions=list_versions(context.db, project_id))


@router.post("/video-projects/versions", response_model=VideoProjectVersionSummary)
def save_video_project_version(
    body: VideoProjectVersionRequest, context: ContextDep
) -> VideoProjectVersionSummary:
    return save_named_version(context.db, body.project, body.label)


@router.get("/video-projects/versions/{version_id}", response_model=VideoProjectVersionDocument)
def read_video_project_version(
    version_id: str,
    context: ContextDep,
    folder: str = Query(..., description="The folder the version would be restored into"),
) -> VideoProjectVersionDocument:
    try:
        project = read_version(context.db, version_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if project is None:
        raise HTTPException(status_code=404, detail="Version not found")
    return VideoProjectVersionDocument(
        project=project, sources=source_states(resolve_folder(folder), project)
    )


@router.delete("/video-projects/versions/{version_id}", status_code=204)
def delete_video_project_version(version_id: str, context: ContextDep) -> Response:
    if not delete_version(context.db, version_id):
        raise HTTPException(status_code=404, detail="Version not found")
    return Response(status_code=204)


@router.get("/video-projects/source", response_model=VideoProjectSourceInfo)
def probe_video_project_source(
    path: str = Query(..., description="Absolute path to a file to add or relink"),
) -> VideoProjectSourceInfo:
    media = _editor_source(path)
    try:
        return probe_source_file(media)
    except (ValueError, OSError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/video-projects/compatible-copy", response_model=VideoProjectSourceInfo)
def make_video_project_compatible_copy(
    body: VideoProjectCompatibleCopyRequest,
    context: ContextDep,
) -> VideoProjectSourceInfo:
    """Beside it; the original stays."""
    media = _editor_source(body.path)
    if source_kind_for(media) != "video":
        raise HTTPException(status_code=400, detail="Only a video can be copied this way")
    try:
        result = context.engine.run_and_wait(
            COMPATIBLE_COPY_OPERATION_ID,
            media,
            CompatibleCopySettings(),
        )
        if not isinstance(result.details, CompatibleCopyDetails):
            raise HTTPException(status_code=409, detail="The copy was cancelled")
        return probe_source_file(Path(result.details.output_path))
    except HTTPException:
        raise
    except RuntimeError as exc:
        if str(exc) == COMPATIBLE_COPY_FFMPEG_MISSING_MESSAGE:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        raise HTTPException(
            status_code=422, detail=f"{media.name} could not be converted: {exc}"
        ) from exc
    except (ValueError, OSError) as exc:
        raise HTTPException(
            status_code=422, detail=f"{media.name} could not be converted: {exc}"
        ) from exc


@router.post("/video-projects/frame")
def render_video_project_frame(body: VideoProjectFrameRequest) -> Response:
    """Drawn by the export's renderer, for checking against the preview."""
    folder = resolve_folder(body.folder)
    executable = ffmpeg_path()
    if not executable:
        raise HTTPException(status_code=503, detail="ffmpeg is required to render a frame")
    try:
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as workspace:
            output = Path(workspace) / "frame.png"
            command = build_frame(
                body.project,
                folder,
                output,
                body.time,
                executable=executable,
                workspace=Path(workspace),
                probe_color=lambda path: probe_stream_color(executable, path),
            )
            run_ffmpeg(command, timeout=FRAME_TIMEOUT_SECONDS, cwd=Path(workspace))
            picture = output.read_bytes()
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except (RuntimeError, OSError) as exc:
        raise HTTPException(
            status_code=422, detail=f"The frame could not be rendered: {exc}"
        ) from exc
    return Response(content=picture, media_type="image/png", headers={"Cache-Control": "no-store"})


@router.get("/video-projects/grades", response_model=VideoProjectGradesResponse)
def list_video_project_grades(context: ContextDep) -> VideoProjectGradesResponse:
    return VideoProjectGradesResponse(grades=list_grades(context.db))


@router.post("/video-projects/grades", response_model=VideoProjectGrade)
def save_video_project_grade(
    body: VideoProjectGradeRequest, context: ContextDep
) -> VideoProjectGrade:
    return save_grade(context.db, body.name, body.adjust)


@router.delete("/video-projects/grades/{grade_id}", status_code=204)
def delete_video_project_grade(grade_id: str, context: ContextDep) -> Response:
    if not delete_grade(context.db, grade_id):
        raise HTTPException(status_code=404, detail="Grade not found")
    return Response(status_code=204)


@router.get("/video-projects/fonts", response_model=VideoProjectFontsResponse)
def list_video_project_fonts() -> VideoProjectFontsResponse:
    """Read once and kept until a font is installed."""
    return VideoProjectFontsResponse(
        families=[
            VideoProjectFontFamily(family=family, styles=styles)
            for family, styles in installed_families()
        ]
    )


@router.post("/video-projects/auto-adjust", response_model=AutoAdjustResponse)
def auto_adjust_video_project_clip(
    context: ContextDep,
    body: VideoProjectAutoAdjustRequest,
) -> AutoAdjustResponse:
    """Reads the current file, not an edit backup: that is what the project composites."""
    media = _editor_source(body.path)
    kind = source_kind_for(media)
    if kind == "audio":
        raise HTTPException(status_code=400, detail="Sound has no colors to adjust")
    try:
        if kind == "image":
            suggestion = suggest_image_adjust(media, [], body.crop, pool=context.compute)
        else:
            suggestion = suggest_video_adjust(
                media,
                [],
                body.crop,
                start=body.start,
                end=body.end,
                duration=None,
                pool=context.compute,
            )
        return AutoAdjustResponse(suggestion=suggestion)
    except (ValueError, ImageReadError, OSError) as exc:
        raise HTTPException(
            status_code=400, detail=f"Could not analyse {media.name}: {exc}"
        ) from exc


@router.get("/video-projects/title")
def render_video_project_title(
    width: int = Query(..., ge=MIN_PROJECT_DIMENSION, le=MAX_PROJECT_DIMENSION),
    height: int = Query(..., ge=MIN_PROJECT_DIMENSION, le=MAX_PROJECT_DIMENSION),
    spec: str = Query(..., description="The title as JSON"),
) -> Response:
    """The exact layer the export overlays."""
    try:
        title = VideoProjectTitle.model_validate(json.loads(spec))
    except (ValueError, ValidationError) as exc:
        raise HTTPException(status_code=400, detail="Not a valid title") from exc
    buffer = io.BytesIO()
    render_title_image(title, width, height).save(buffer, format="PNG", optimize=False)
    return Response(
        content=buffer.getvalue(),
        media_type="image/png",
        headers={"Cache-Control": _TIMELINE_CACHE},
    )


def _timeline_picture(build) -> Response:
    executable = ffmpeg_path()
    if not executable:
        raise HTTPException(status_code=503, detail="ffmpeg is required for timeline pictures")
    try:
        picture = build(executable)
    except (ThumbnailError, RuntimeError, OSError, FfmpegCancelled) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return MediaFileResponse(
        picture, media_type="image/webp", headers={"Cache-Control": _TIMELINE_CACHE}
    )


@router.get("/video-projects/filmstrip")
def video_project_filmstrip(
    context: ContextDep,
    path: str = Query(..., description="Absolute path to a video"),
    start: float = Query(0.0, ge=0.0, le=MAX_TIMELINE_SECONDS, allow_inf_nan=False),
    end: float = Query(..., gt=0.0, le=MAX_TIMELINE_SECONDS, allow_inf_nan=False),
    count: int = Query(6, ge=1),
    height: int = Query(48, ge=1),
    original: bool = Query(False, description="Show the untouched original of an edited file"),
    v: str | None = Query(None, description="Client cache-busting token"),
) -> Response:
    media = _editor_source(path)
    if source_kind_for(media) != "video":
        raise HTTPException(status_code=400, detail="Only a video has a filmstrip")
    if original:
        media = original_path_for(media)
    return _timeline_picture(
        lambda executable: filmstrip(
            executable,
            media,
            start,
            max(end, start),
            count,
            height,
            media_cache=context.media_cache,
        )
    )


@router.get("/video-projects/waveform")
def video_project_waveform(
    context: ContextDep,
    path: str = Query(..., description="Absolute path to a video or audio file"),
    start: float = Query(
        0.0,
        ge=0.0,
        le=MAX_TIMELINE_SECONDS,
        allow_inf_nan=False,
        description="Source seconds the stretch starts at",
    ),
    duration: float = Query(
        ...,
        gt=0.0,
        le=MAX_TIMELINE_SECONDS,
        allow_inf_nan=False,
        description="Seconds the stretch lasts",
    ),
    width: int = Query(512, ge=1),
    height: int = Query(96, ge=1),
    combined: bool = Query(False, description="One lane, with the channels over one another"),
    original: bool = Query(False, description="Draw the untouched original of an edited file"),
    v: str | None = Query(None, description="Client cache-busting token"),
) -> Response:
    """One stretch of a file's sound, one lane per channel or all in one."""
    media = _editor_source(path)
    if source_kind_for(media) == "image":
        raise HTTPException(status_code=400, detail="An image has no sound")
    drawn = original_path_for(media) if original else media
    return _timeline_picture(
        lambda executable: waveform(
            executable,
            drawn,
            start,
            duration,
            width,
            height,
            combined=combined,
            media_cache=context.media_cache,
        )
    )


@router.post("/video-projects/exports", response_model=VideoProjectExportState)
def start_video_project_export(
    body: VideoProjectExportRequest,
    context: ContextDep,
) -> VideoProjectExportState:
    folder = resolve_folder(body.folder)
    project_path = normalize_user_path(body.project_path) if body.project_path else None
    try:
        return start_export(folder, body.project, project_path, body.span, engine=context.engine)
    except RuntimeError as exc:
        status = 503 if str(exc) == FFMPEG_MISSING_MESSAGE else 500
        raise HTTPException(status_code=status, detail=str(exc)) from exc
    except (ValueError, OSError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/video-projects/exports", response_model=VideoProjectExportsResponse)
def list_video_project_exports(
    context: ContextDep,
    folder: str | None = Query(None, description="Only exports into this folder"),
) -> VideoProjectExportsResponse:
    target = normalize_user_path(folder) if folder else None
    return VideoProjectExportsResponse(exports=list_exports(target, engine=context.engine))


@router.post("/video-projects/exports/{export_id}/cancel", response_model=VideoProjectExportState)
def cancel_video_project_export(
    export_id: str,
    context: ContextDep,
) -> VideoProjectExportState:
    state = cancel_export(export_id, engine=context.engine)
    if state is None:
        raise HTTPException(status_code=404, detail="Export not found")
    return state
