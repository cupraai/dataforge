"""Exports run on their own thread, outside the job queue, and never replace anything."""

from __future__ import annotations

import logging
import math
import os
import re
import tempfile
import threading
import uuid
from contextlib import suppress
from dataclasses import dataclass, field
from pathlib import Path
from time import monotonic

from dataforge.assets.claims import claim
from dataforge.assets.companions import media_group_paths
from dataforge.assets.constants import GALLERY_EXTENSIONS
from dataforge.assets.probe.video import probe_stream_color
from dataforge.engine import notifications
from dataforge.engine.wire import NotificationVariant
from dataforge.modules.captions.files import caption_path_for
from dataforge.modules.editing.audio_effects import audio_proxy, needs_proxy
from dataforge.modules.timeline.constants import (
    VIDEO_PROJECT_EXPORT_EXTENSION,
    VIDEO_PROJECT_EXPORT_TEMP_SUFFIX,
    VIDEO_PROJECT_RANGE_EXPORT_TAG,
)
from dataforge.modules.timeline.project import (
    MAX_NUMBERED_NAMES,
    now_iso,
    numbered_name,
    resolve_project_source_path,
    serialize_project,
    snapshot_path_for,
    source_states,
    used_source_ids,
)
from dataforge.modules.timeline.render import SoundSource, build_mix_measure, build_render
from dataforge.modules.timeline.wire import (
    VideoProject,
    VideoProjectClip,
    VideoProjectExportEvent,
    VideoProjectExportSpan,
    VideoProjectExportState,
    VideoProjectExportStatus,
)
from dataforge.platform import events
from dataforge.platform.ffmpeg.binary import ffmpeg_path
from dataforge.platform.ffmpeg.loudness import build_file_measure, parse_loudness
from dataforge.platform.ffmpeg.run import FfmpegCancelled, ShouldCancel, run_ffmpeg
from dataforge.platform.files.publish import unlink_quietly
from dataforge.platform.files.write import copy_file_atomic, write_text_atomic
from dataforge.platform.files.write import publish_new_file as _publish_new_file

logger = logging.getLogger(__name__)


def clip_sound_source(executable: str, *, should_cancel: ShouldCancel | None = None) -> SoundSource:
    """A clip with noise reduction reads the proxy its preview played, so both hear one render."""

    def sound(path: Path, clip: VideoProjectClip) -> Path:
        strength = clip.audio_effects.noise_reduction
        if not needs_proxy(strength):
            return path
        return audio_proxy(executable, path, noise_reduction=strength, should_cancel=should_cancel)

    return sound


FFMPEG_MISSING_MESSAGE = "ffmpeg is required to export a video"
EXPORT_TIMEOUT_SECONDS = 6 * 3600
EVENT_MIN_INTERVAL_SECONDS = 0.25
#: Finished exports kept for a tab that comes back to ask how they went.
MAX_FINISHED_EXPORTS = 20

_UNSAFE_NAME = re.compile(r'[<>:"/\\|?*\x00-\x1f]')


@dataclass
class _Export:
    state: VideoProjectExportState
    cancel: threading.Event = field(default_factory=threading.Event)
    published_at: float = 0.0


def sanitize_output_stem(requested: str, fallback: str) -> str:
    """The stem of a requested filename; any extension given is dropped, the export is MP4."""
    name = _UNSAFE_NAME.sub("-", requested.strip()).strip(" .")
    stem = Path(name).stem if Path(name).suffix.lower() in GALLERY_EXTENSIONS else name
    return stem.strip(" .") or fallback


def default_output_stem(project: VideoProject, span: VideoProjectExportSpan | None) -> str:
    """The project's name; a part says so, or it would be taken for the whole edit."""
    stem = sanitize_output_stem(project.name, "video")
    return stem + VIDEO_PROJECT_RANGE_EXPORT_TAG if span else stem


def finished_notice(state: VideoProjectExportState) -> tuple[str, NotificationVariant]:
    """How a finished export is announced: with its measured sound, a clipped one as a warning."""
    message = f"Exported {state.output_name}"
    if state.true_peak_db is None:
        return message, "success"
    if state.true_peak_db >= 0:
        return (
            f"{message}. Its sound peaks at {state.true_peak_db:+.1f} dB and can distort: "
            "limit the peaks, or lower a track.",
            "warning",
        )
    loudness = "" if state.loudness_lufs is None else f"{state.loudness_lufs:.1f} LUFS, "
    return f"{message}. {loudness}peak {state.true_peak_db:.1f} dB", "success"


def name_is_taken(folder: Path, name: str, reserved: set[str]) -> bool:
    """Taken by a file, a sidecar such a file would own, or a file of its stem."""
    if os.path.normcase(name) in reserved:
        return True
    target = folder / name
    if target.exists() or snapshot_path_for(target).exists():
        return True
    if len(media_group_paths(target)) > 1:
        return True
    stem = os.path.normcase(target.stem)
    try:
        entries = list(folder.iterdir())
    except OSError:
        return True
    return any(
        os.path.normcase(entry.stem) == stem and entry.suffix.lower() in GALLERY_EXTENSIONS
        for entry in entries
    )


def allocate_output_name(folder: Path, stem: str, reserved: set[str]) -> str:
    for index in range(1, MAX_NUMBERED_NAMES + 1):
        name = numbered_name(stem, index, VIDEO_PROJECT_EXPORT_EXTENSION)
        if not name_is_taken(folder, name, reserved):
            return name
    raise ValueError("No free name is left for another export of this project")


def check_sources(folder: Path, project: VideoProject) -> None:
    """Refuses a timeline using a missing or changed file."""
    used = used_source_ids(project)
    names = {source.id: source.name for source in project.sources}
    problems = [
        f"{names[status.source_id]} is {status.state}"
        for status in source_states(folder, project)
        if status.source_id in used and status.state != "ok"
    ]
    if project.export.copy_caption and project.initial_source_id is not None:
        initial_name = names.get(project.initial_source_id)
        if initial_name is not None:
            resolve_project_source_path(folder, initial_name)
    if problems:
        raise ValueError(
            "Relink or accept these sources before exporting: " + "; ".join(sorted(problems))
        )


def sweep_export_leftovers(folder: Path, running_outputs: set[str]) -> None:
    """A temp file whose export is no longer running was left by a crash or a hard kill."""
    with suppress(OSError):
        for leftover in folder.glob(f"*{VIDEO_PROJECT_EXPORT_TEMP_SUFFIX}"):
            owner = leftover.with_name(leftover.name.removesuffix(VIDEO_PROJECT_EXPORT_TEMP_SUFFIX))
            if os.path.normcase(str(owner)) not in running_outputs:
                unlink_quietly(leftover)


def publish_new_file(temp_path: Path, final_path: Path) -> None:
    """Never replaces: fails with ``FileExistsError`` if ``final_path`` already exists."""
    if not _publish_new_file(temp_path, final_path):
        raise FileExistsError(f"{final_path.name} already exists")
    if os.name != "nt":
        temp_path.unlink()


class ExportManager:
    def __init__(self) -> None:
        self._exports: dict[str, _Export] = {}
        self._lock = threading.Lock()

    def start(
        self,
        folder: Path,
        project: VideoProject,
        project_path: Path | None,
        span: VideoProjectExportSpan | None = None,
    ) -> VideoProjectExportState:
        executable = ffmpeg_path()
        if not executable:
            raise RuntimeError(FFMPEG_MISSING_MESSAGE)
        if not project.clips:
            raise ValueError("The timeline is empty, so there is nothing to export")
        check_sources(folder, project)

        stem = sanitize_output_stem(project.export.filename, default_output_stem(project, span))
        with self._lock:
            sweep_export_leftovers(folder, self._running_outputs())
            reserved = {
                os.path.normcase(record.state.output_name)
                for record in self._exports.values()
                if record.state.status == "running" and record.state.folder == str(folder)
            }
            name = allocate_output_name(folder, stem, reserved)
            state = VideoProjectExportState(
                id=uuid.uuid4().hex,
                folder=str(folder),
                status="running",
                output_path=str(folder / name),
                output_name=name,
                project_name=project.name,
                project_path=str(project_path) if project_path else None,
                started_at=now_iso(),
            )
            record = _Export(state=state)
            self._exports[state.id] = record
            self._prune_finished()

        frozen = project.model_copy(
            deep=True, update={"export": project.export.model_copy(update={"filename": name})}
        )
        self._publish(record, force=True)
        threading.Thread(
            target=self._run,
            args=(record, folder, frozen, executable, span),
            name=f"video-export-{state.id[:8]}",
            daemon=True,
        ).start()
        return state.model_copy()

    def _running_outputs(self) -> set[str]:
        return {
            os.path.normcase(record.state.output_path)
            for record in self._exports.values()
            if record.state.status == "running"
        }

    def list_exports(self, folder: Path | None = None) -> list[VideoProjectExportState]:
        with self._lock:
            states = [record.state.model_copy() for record in self._exports.values()]
        if folder is not None:
            states = [state for state in states if state.folder == str(folder)]
        return sorted(states, key=lambda state: state.started_at, reverse=True)

    def cancel(self, export_id: str) -> VideoProjectExportState | None:
        with self._lock:
            record = self._exports.get(export_id)
        if record is None:
            return None
        record.cancel.set()
        return record.state.model_copy()

    def _prune_finished(self) -> None:
        finished = [r for r in self._exports.values() if r.state.status != "running"]
        finished.sort(key=lambda r: r.state.started_at)
        for record in finished[: max(0, len(finished) - MAX_FINISHED_EXPORTS)]:
            self._exports.pop(record.state.id, None)

    def _publish(self, record: _Export, *, force: bool = False) -> None:
        now = monotonic()
        if not force and now - record.published_at < EVENT_MIN_INTERVAL_SECONDS:
            return
        record.published_at = now
        events.publish(VideoProjectExportEvent(export=record.state.model_copy()).model_dump())

    def _finish(
        self, record: _Export, status: VideoProjectExportStatus, error: str | None = None
    ) -> None:
        with self._lock:
            record.state.status = status
            record.state.error = error
            record.state.finished_at = now_iso()
            if status == "completed":
                record.state.progress = 1.0
        self._publish(record, force=True)

        # A cancel was the user's own doing, so it is not announced.
        name = record.state.output_name
        outcome: tuple[str, NotificationVariant] | None = None
        if status == "completed":
            outcome = finished_notice(record.state)
        elif status == "failed":
            outcome = (f"Export of {name} failed: {error}", "danger")
        if outcome is not None:
            with suppress(Exception):
                notifications.record_notification(*outcome, source="job", job_id=record.state.id)

    def _measure(self, record: _Export, executable: str, media: Path) -> None:
        """What the delivered file measures; an unmeasurable file is still a finished export."""
        try:
            loudness = parse_loudness(
                run_ffmpeg(
                    build_file_measure(executable, media),
                    should_cancel=record.cancel.is_set,
                    timeout=EXPORT_TIMEOUT_SECONDS,
                )
            )
        except FfmpegCancelled:
            raise
        except Exception:
            logger.warning("Could not measure the loudness of %s", media.name, exc_info=True)
            return
        if loudness is None:
            return
        with self._lock:
            record.state.loudness_lufs = _finite(loudness.integrated_lufs)
            record.state.true_peak_db = _finite(loudness.true_peak_db)

    def _run(
        self,
        record: _Export,
        folder: Path,
        project: VideoProject,
        executable: str,
        span: VideoProjectExportSpan | None,
    ) -> None:
        output = Path(record.state.output_path)
        temp_path = output.with_name(f"{output.name}{VIDEO_PROJECT_EXPORT_TEMP_SUFFIX}")

        def on_progress(seconds: float) -> None:
            duration = max(plan_duration[0], 1e-6)
            record.state.progress = min(0.99, max(0.0, seconds / duration))
            self._publish(record)

        plan_duration = [0.0]
        sound_source = clip_sound_source(executable, should_cancel=record.cancel.is_set)
        try:
            with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as workspace:
                measured = None
                if project.export.audio_level == "normalize":
                    log = run_ffmpeg(
                        build_mix_measure(
                            project,
                            folder,
                            executable=executable,
                            workspace=Path(workspace),
                            span=span,
                            sound_source=sound_source,
                        ),
                        should_cancel=record.cancel.is_set,
                        timeout=EXPORT_TIMEOUT_SECONDS,
                        cwd=Path(workspace),
                    )
                    loudness = parse_loudness(log)
                    if loudness is None:
                        raise RuntimeError("The mix's loudness could not be measured")
                    measured = loudness.integrated_lufs
                plan = build_render(
                    project,
                    folder,
                    temp_path,
                    settings=project.export,
                    executable=executable,
                    workspace=Path(workspace),
                    probe_color=lambda path: probe_stream_color(executable, path),
                    measured_lufs=measured,
                    span=span,
                    sound_source=sound_source,
                )
                plan_duration[0] = plan.duration
                run_ffmpeg(
                    plan.command,
                    should_cancel=record.cancel.is_set,
                    on_progress=on_progress,
                    timeout=EXPORT_TIMEOUT_SECONDS,
                    cwd=Path(workspace),
                )
            if record.cancel.is_set():
                raise FfmpegCancelled
            self._measure(record, executable, temp_path)
            if span is None:
                publish_export(folder, project, temp_path, output)
            else:
                publish_new_file(temp_path, output)
        except FfmpegCancelled:
            self._finish(record, "cancelled")
        except Exception as exc:
            logger.warning("Export of %s failed", output.name, exc_info=True)
            self._finish(record, "failed", str(exc) or exc.__class__.__name__)
        else:
            self._finish(record, "completed")
        finally:
            unlink_quietly(temp_path)


def _finite(value: float) -> float | None:
    """Silence measures -inf, which JSON cannot carry; it reads as no measurement."""
    return value if math.isfinite(value) else None


def publish_export(folder: Path, project: VideoProject, temp_path: Path, output: Path) -> None:
    """Snapshot, caption, then video; a failure takes back what was written."""
    snapshot = snapshot_path_for(output)
    caption = caption_path_for(output)
    with claim([output, caption], "export"):
        _publish_claimed(folder, project, temp_path, output, snapshot, caption)


def _publish_claimed(
    folder: Path,
    project: VideoProject,
    temp_path: Path,
    output: Path,
    snapshot: Path,
    caption: Path,
) -> None:
    written: list[Path] = []
    try:
        if snapshot.exists():
            raise FileExistsError(f"{snapshot.name} already exists")
        write_text_atomic(snapshot, serialize_project(project))
        written.append(snapshot)

        if project.export.copy_caption:
            initial = next((s for s in project.sources if s.id == project.initial_source_id), None)
            source_media = (
                resolve_project_source_path(folder, initial.name) if initial is not None else None
            )
            source_caption = caption_path_for(source_media) if source_media is not None else None
            if source_caption is not None and source_caption.is_file():
                if not copy_file_atomic(source_caption, caption, overwrite=False):
                    raise FileExistsError(f"{caption.name} already exists")
                written.append(caption)

        publish_new_file(temp_path, output)
    except Exception:
        for path in written:
            unlink_quietly(path)
        raise


export_manager = ExportManager()
