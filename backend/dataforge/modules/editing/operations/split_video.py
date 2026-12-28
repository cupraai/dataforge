"""Cut videos into ``clips/`` at scene changes or a fixed interval, measured on video frames."""

from __future__ import annotations

import math
import os
import re
from dataclasses import dataclass
from itertools import pairwise
from pathlib import Path

from dataforge.assets.changes import Changes, current_changes
from dataforge.assets.claims import MediaBusyError
from dataforge.assets.companions import (
    media_group_paths,
    publish_leftover_paths,
    shared_stem_paths,
)
from dataforge.assets.constants import VIDEO_EXTENSIONS
from dataforge.assets.probe.scene_detect import (
    ANALYSIS_FRAME_BYTES,
    ANALYSIS_HEIGHT,
    ANALYSIS_WIDTH,
    CutDetector,
    frame_features,
)
from dataforge.assets.probe.video_frames import VideoFrames, read_video_frames
from dataforge.assets.stars import forget_star
from dataforge.assets.wire import SceneSensitivity
from dataforge.engine.operation import (
    FolderFile,
    Operation,
    PlanContext,
    PlanOutcome,
    RunContext,
    RunResult,
    RunStats,
    Scope,
    SettingsMemory,
    Verdict,
    build_plan,
)
from dataforge.engine.outcome import OutcomeRules, finished_cleanly, warning_message
from dataforge.engine.runner import FileOutcome, ProgressCallback, run_media_job
from dataforge.engine.scope import filter_media_list, list_folder_media, require_folder
from dataforge.engine.wire import OperationPlan
from dataforge.modules.editing.constants import (
    CLIPS_DIR_NAME,
    MAX_SPLIT_CLIP_SECONDS,
    MIN_SPLIT_CLIP_SECONDS,
)
from dataforge.modules.editing.messages import ffmpeg_job_error_message
from dataforge.modules.editing.operation_settings import SETTINGS_STORES
from dataforge.modules.editing.video import AAC_OUTPUT_ARGS, H264_OUTPUT_ARGS
from dataforge.modules.editing.wire import SplitVideoJobSettings
from dataforge.platform.ffmpeg.binary import require_ffmpeg
from dataforge.platform.ffmpeg.run import (
    FFMPEG_QUIET_ARGS,
    FfmpegCancelled,
    ShouldCancel,
    run_ffmpeg,
    stream_ffmpeg,
)
from dataforge.platform.files.publish import publish_replacing, unlink_quietly
from dataforge.platform.files.trash import delete_path

CLIP_EXTENSION = ".mp4"
SPLIT_TEMP_MARKER = ".split-tmp"
SPLIT_STALE_MARKER = ".split-stale"


class NothingToKeepError(Exception):
    """Every piece came out shorter than the shortest clip."""


@dataclass(frozen=True)
class ClipPiece:
    start: float
    end: float

    @property
    def seconds(self) -> float:
        return self.end - self.start


def plan_pieces(
    frames: VideoFrames, cuts: list[float], *, longest: float | None = None
) -> list[ClipPiece]:
    """Long pieces are divided equally; every boundary is a frame start."""
    first = frames.starts[0]
    # A cut after the picture would snap onto its last frame.
    inner = {frames.snap(cut) for cut in cuts if first < cut < frames.end}
    bounds = sorted({first, *(cut for cut in inner if first < cut < frames.end), frames.end})

    pieces: list[ClipPiece] = []
    for start, end in pairwise(bounds):
        parts = 1 if longest is None else max(1, math.ceil((end - start) / longest - 1e-9))
        step = (end - start) / parts
        edges = [start, *(frames.snap(start + step * index) for index in range(1, parts)), end]
        pieces += [ClipPiece(a, b) for a, b in pairwise(sorted(set(edges))) if b > a]
    return pieces


def interval_cuts(frames: VideoFrames, interval: float) -> list[float]:
    first = frames.starts[0]
    count = math.ceil((frames.end - first) / interval - 1e-9)
    return [first + interval * index for index in range(1, count)]


def _analysis_command(executable: str, source: Path) -> list[str]:
    """``passthrough`` so no frame is dropped or repeated."""
    return [
        executable,
        *FFMPEG_QUIET_ARGS,
        *("-i", str(source), "-map", "0:v:0", "-an", "-sn", "-fps_mode", "passthrough"),
        *("-vf", f"scale={ANALYSIS_WIDTH}:{ANALYSIS_HEIGHT}:flags=area"),
        *("-f", "rawvideo", "-pix_fmt", "bgr24", "pipe:1"),
    ]


def detect_scene_cuts(
    executable: str,
    source: Path,
    frames: VideoFrames,
    sensitivity: SceneSensitivity,
    should_cancel: ShouldCancel | None = None,
) -> list[float]:
    detector = CutDetector(sensitivity, frames.frame_rate or 24.0)
    stream_ffmpeg(
        _analysis_command(executable, source),
        ANALYSIS_FRAME_BYTES,
        lambda chunk: detector.push(frame_features(chunk)),
        should_cancel=should_cancel,
    )
    # Decoded frames come out in display order, one per packet.
    return [frames.starts[index] for index in detector.finish() if index < len(frames.starts)]


def build_clip_command(
    executable: str,
    source: Path,
    destination: Path,
    piece: ClipPiece,
    *,
    frame_seconds: float,
    frame_rate: int | None,
) -> list[str]:
    """``-ss`` half a frame early and ``-t`` half a frame short, as the editor's trims do."""
    half_frame = frame_seconds / 2
    command = [executable, *FFMPEG_QUIET_ARGS, "-y"]
    start = max(0.0, piece.start - half_frame)
    if start > 0:
        command += ["-ss", f"{start:.6f}"]
    duration = piece.seconds - half_frame if piece.seconds > half_frame + 1e-3 else piece.seconds
    command += ["-t", f"{max(duration, 0.001):.6f}"]
    command += ["-i", str(source), "-map", "0:v:0", "-map", "0:a:0?"]

    # yuv420p needs even sides; fps goes last.
    filters = ["scale=trunc(iw/2)*2:trunc(ih/2)*2", "setsar=1"]
    if frame_rate is not None:
        filters.append(f"fps={frame_rate}")
    command += ["-vf", ",".join(filters), *H264_OUTPUT_ARGS, *AAC_OUTPUT_ARGS]
    return [*command, "-movflags", "+faststart", "-f", "mp4", str(destination)]


def list_split_files(folder: Path) -> list[Path]:
    return list_folder_media(folder, VIDEO_EXTENSIONS)


def validate_split_video_folder(folder: Path, selected_paths: list[Path] | None = None) -> None:
    require_folder(folder)

    if folder.name.lower() == CLIPS_DIR_NAME:
        raise ValueError(
            f'Cannot split videos inside the "{CLIPS_DIR_NAME}" folder. '
            "Open the parent folder and run the job there."
        )

    if not filter_media_list(list_split_files(folder), selected_paths):
        raise ValueError("No videos found in folder")

    output_dir = folder / CLIPS_DIR_NAME
    if output_dir.is_symlink():
        raise ValueError(
            f'Cannot create the "{CLIPS_DIR_NAME}" folder: a symbolic link with that name '
            "already exists."
        )
    if output_dir.exists() and not output_dir.is_dir():
        raise ValueError(
            f'Cannot create the "{CLIPS_DIR_NAME}" folder: a file with that name already exists.'
        )


def _clip_stems(videos: list[Path]) -> dict[Path, str]:
    """Assign each video a unique case-insensitive clip stem."""
    stem_counts: dict[str, int] = {}
    for video in videos:
        key = video.stem.lower()
        stem_counts[key] = stem_counts.get(key, 0) + 1

    used: set[str] = set()
    assigned: dict[Path, str] = {}
    for video in sorted(videos, key=lambda path: (path.name.lower(), path.name)):
        base = (
            f"{video.stem}_{video.suffix.lstrip('.').lower()}"
            if stem_counts[video.stem.lower()] > 1
            else video.stem
        )
        candidate = base
        counter = 2
        while candidate.lower() in used:
            candidate = f"{base}_{counter}"
            counter += 1
        used.add(candidate.lower())
        assigned[video] = candidate
    return assigned


def clip_stem(source: Path, videos: list[Path]) -> str:
    """``walk_mkv`` when another video is ``walk.*``, disambiguating all collisions."""
    all_videos = list(videos) if source in videos else [*videos, source]
    return _clip_stems(all_videos)[source]


def earlier_clips(output_dir: Path, stem: str) -> list[Path]:
    pattern = re.compile(rf"{re.escape(stem)}_\d{{3,}}{re.escape(CLIP_EXTENSION)}", re.IGNORECASE)
    try:
        entries = list(output_dir.iterdir())
    except OSError:
        return []
    return sorted(entry for entry in entries if pattern.fullmatch(entry.name) and entry.is_file())


def _sweep_temp_files(output_dir: Path, *, changes: Changes | None = None) -> None:
    # Registered leftover rules are anchored at the dataset root (`folder/clips`).
    (changes if changes is not None else current_changes()).sweep(output_dir.parent)


def recover_split_video_folder(folder: Path) -> None:
    output_dir = folder / CLIPS_DIR_NAME
    if output_dir.is_dir() and not output_dir.is_symlink():
        _sweep_temp_files(output_dir)


def split_file(
    source: Path,
    output_dir: Path,
    settings: SplitVideoJobSettings,
    *,
    ffmpeg: str,
    stem: str | None = None,
    should_cancel: ShouldCancel | None = None,
    changes: Changes | None = None,
    run_id: str | None = None,
) -> int:
    """Write ``<stem>_001.mp4`` on into ``output_dir``; returns how many were kept."""
    stem = stem or source.stem
    frames = read_video_frames(ffmpeg, source, should_cancel)

    if settings.mode == "scenes":
        cuts = detect_scene_cuts(ffmpeg, source, frames, settings.sensitivity, should_cancel)
        pieces = plan_pieces(frames, cuts, longest=settings.longest_seconds)
    else:
        pieces = plan_pieces(frames, interval_cuts(frames, settings.interval_seconds))

    # Half a frame of slack: 2 s at 23.976 fps is 1.9987 s.
    slack = frames.frame_seconds / 2
    kept = [piece for piece in pieces if piece.seconds + slack >= settings.shortest_seconds]
    if not kept:
        raise NothingToKeepError(
            f"Every piece is shorter than {settings.shortest_seconds:g} s; nothing was written"
        )

    temps = [
        output_dir / f"{stem}{SPLIT_TEMP_MARKER}-{index:04d}{CLIP_EXTENSION}"
        for index in range(len(kept))
    ]
    old_clips = earlier_clips(output_dir, stem)
    finals = [
        output_dir / f"{stem}_{number:03d}{CLIP_EXTENSION}" for number in range(1, len(temps) + 1)
    ]
    final_keys = {os.path.normcase(os.path.abspath(path)) for path in finals}
    claimed = [source, *(path for clip in old_clips for path in media_group_paths(clip)), *finals]
    stales = [
        final.with_name(f"{final.stem}{SPLIT_STALE_MARKER}{CLIP_EXTENSION}") for final in finals
    ]

    trash_paths: list[Path] = []
    seen_trash: set[str] = set()
    for clip in old_clips:
        shared = shared_stem_paths(clip)
        related = [path for path in media_group_paths(clip)[1:] if path not in shared]
        related.extend(publish_leftover_paths(clip))
        candidates = (
            related if os.path.normcase(os.path.abspath(clip)) in final_keys else [clip, *related]
        )
        for path in candidates:
            key = os.path.normcase(os.path.abspath(path))
            if key not in seen_trash and path.is_file():
                seen_trash.add(key)
                trash_paths.append(path)

    active_changes = changes if changes is not None else current_changes()
    # Open Changes before ffmpeg so mid-encode crashes sweep clips/*.split-tmp-*.
    with active_changes.begin(claimed, "export", run_id=run_id, direction="replace") as change:
        try:
            for piece, temp in zip(kept, temps, strict=True):
                run_ffmpeg(
                    build_clip_command(
                        ffmpeg,
                        source,
                        temp,
                        piece,
                        frame_seconds=frames.frame_seconds,
                        frame_rate=settings.frame_rate,
                    ),
                    should_cancel=should_cancel,
                )

            if should_cancel and should_cancel():
                raise FfmpegCancelled

            for temp, final, stale in zip(temps, finals, stales, strict=True):
                change.plan_replace(final, temp, stale_path=stale)
            if trash_paths:
                change.plan_trash(*trash_paths)

            for temp, final, stale in zip(temps, finals, stales, strict=True):
                change.replace(final, temp, stale_path=stale, publish=publish_replacing)

            for path in trash_paths:
                change.trash(path, trasher=delete_path)
            for clip in old_clips:
                forget_star(clip)
        finally:
            for temp in temps:
                unlink_quietly(temp)

    return len(kept)


def run_split_video_job(
    folder: Path,
    *,
    on_progress: ProgressCallback | None = None,
    should_cancel: ShouldCancel | None = None,
    ffmpeg: str | None = None,
    selected_paths: list[Path] | None = None,
    changes: Changes | None = None,
    run_id: str | None = None,
    **settings: object,
) -> dict[str, object]:
    validate_split_video_folder(folder, selected_paths)
    parsed = SplitVideoJobSettings.model_validate(settings)

    resolved_ffmpeg = require_ffmpeg(ffmpeg, "FFmpeg was not found, so videos cannot be split")

    videos = list_split_files(folder)
    media_files = filter_media_list(videos, selected_paths)
    output_dir = folder / CLIPS_DIR_NAME
    output_dir.mkdir(exist_ok=True)
    _sweep_temp_files(output_dir, changes=changes)

    def process(media_path: Path) -> FileOutcome:
        try:
            clips = split_file(
                media_path,
                output_dir,
                parsed,
                ffmpeg=resolved_ffmpeg,
                stem=clip_stem(media_path, videos),
                should_cancel=should_cancel,
                changes=changes,
                run_id=run_id,
            )
            return FileOutcome(status="success", stats={"success": 1, "clips": clips})
        except FfmpegCancelled:
            return FileOutcome.cancelled()
        except MediaBusyError as exc:
            return FileOutcome.counted("busy", exc)
        except NothingToKeepError as exc:
            return FileOutcome.counted("skipped", exc)
        except ValueError as exc:
            return FileOutcome.counted("read_error", exc)
        except RuntimeError as exc:
            return FileOutcome.counted("ffmpeg_error", exc)
        except OSError as exc:
            return FileOutcome.counted("write_error", exc)

    return run_media_job(
        folder,
        media_files,
        stats={
            "total": len(media_files),
            "success": 0,
            "clips": 0,
            "skipped": 0,
            "busy": 0,
            "read_error": 0,
            "write_error": 0,
            "ffmpeg_error": 0,
            "cancelled": 0,
        },
        process=process,
        on_progress=on_progress,
        should_cancel=should_cancel,
        # A replacement mid-encode would cut a mix.
        claim_activity="export",
        # clips counts outputs, not files.
        processed_stat_keys=(
            "success",
            "skipped",
            "busy",
            "read_error",
            "write_error",
            "ffmpeg_error",
        ),
    )


def split_video_error_message(stats: dict[str, int]) -> str | None:
    return ffmpeg_job_error_message(
        stats,
        "split",
        kept_one=" Its earlier clips were kept.",
        kept_many=" Their earlier clips were kept.",
    )


def _no_clips_warning(count: int) -> str | None:
    if count == 0:
        return None
    if count == 1:
        return "1 video had no piece as long as the shortest clip, so it gave no clips."
    return f"{count} videos had no piece as long as the shortest clip, so they gave no clips."


OUTCOME_RULES = OutcomeRules(
    warning_rules=(("skipped", _no_clips_warning),),
)

_VIDEO_EXT_SET = frozenset(VIDEO_EXTENSIONS)

_SPLIT_OUTCOMES: tuple[PlanOutcome, ...] = (
    PlanOutcome(key="write", tone="run", label="Split", active=True),
    PlanOutcome(key="skip", tone="dim", label="Not a video"),
)


def _split_video_problem(scope: Scope, settings: SplitVideoJobSettings) -> str | None:
    if not scope.as_step and scope.folder.name.lower() == CLIPS_DIR_NAME:
        return f"Cannot split videos inside a {CLIPS_DIR_NAME} folder."
    active = settings.longest_seconds if settings.mode == "scenes" else settings.interval_seconds
    if (
        not math.isfinite(active)
        or active < MIN_SPLIT_CLIP_SECONDS
        or active > MAX_SPLIT_CLIP_SECONDS
    ):
        return f"Clip length must be {MIN_SPLIT_CLIP_SECONDS:g} to {MAX_SPLIT_CLIP_SECONDS:g} s."
    if (
        not math.isfinite(settings.shortest_seconds)
        or settings.shortest_seconds < 0
        or settings.shortest_seconds > MAX_SPLIT_CLIP_SECONDS
    ):
        return f"Shortest clip must be 0 to {MAX_SPLIT_CLIP_SECONDS:g} s."
    if settings.shortest_seconds > active:
        return "The shortest clip is longer than the clip length."
    return None


def plan_split_video(
    ctx: PlanContext, scope: Scope, settings: SplitVideoJobSettings
) -> OperationPlan:
    """Classify scoped files into videos to split and non-videos to skip."""
    problem = _split_video_problem(scope, settings)
    items = ctx.folder_view.files(scope)

    def classify(item: FolderFile) -> str:
        name = item.name
        dot = name.rfind(".")
        return "write" if dot > 0 and name[dot:].lower() in _VIDEO_EXT_SET else "skip"

    return build_plan(items, _SPLIT_OUTCOMES, classify, problem=problem)


def _prepare_split_video(_ctx: RunContext, scope: Scope, _settings: SplitVideoJobSettings) -> None:
    validate_split_video_folder(scope.folder, scope.files)


def _run_split_video(
    ctx: RunContext,
    scope: Scope,
    settings: SplitVideoJobSettings,
    _prepared: object,
) -> RunResult:
    raw = run_split_video_job(
        scope.folder,
        on_progress=ctx.on_progress,
        should_cancel=ctx.should_cancel,
        selected_paths=scope.files,
        changes=ctx.changes,
        run_id=ctx.run_id,
        **settings.model_dump(),
    )
    raw_total = raw.get("total")
    raw_processed = raw.get("processed")
    raw_stats = raw.get("stats")
    raw_results = raw.get("results")
    return RunResult(
        total=raw_total if isinstance(raw_total, int) else 0,
        processed=raw_processed if isinstance(raw_processed, int) else 0,
        stats=dict(raw_stats) if isinstance(raw_stats, dict) else {},
        results=list(raw_results) if isinstance(raw_results, list) else [],
    )


def verdict_split_video(stats: RunStats, _generates: bool) -> Verdict:
    error = split_video_error_message(stats)
    if error is not None:
        return Verdict(status="failed", error=error, lets_next_start=False)
    rule_map = {"split_video": OUTCOME_RULES}
    clean = finished_cleanly("split_video", "completed", stats, rules=rule_map)
    warning = warning_message("split_video", "completed", stats, rules=rule_map)
    return Verdict(status="completed", warning=warning, lets_next_start=clean)


SPLIT_VIDEO_MEMORY: SettingsMemory[SplitVideoJobSettings] = SettingsMemory(
    response=SplitVideoJobSettings,
    load=lambda folder_key: SETTINGS_STORES["split_video"].get(folder_key),
    save=lambda folder_key, settings: SETTINGS_STORES["split_video"].save(folder_key, settings),
    folder_keys=lambda: SETTINGS_STORES["split_video"].folder_keys(),
    forget_folders=lambda: SETTINGS_STORES["split_video"].forget_folders(),
)


SPLIT_VIDEO_OPERATION: Operation[SplitVideoJobSettings] = Operation(
    id="split_video",
    label="Split into clips",
    settings=SplitVideoJobSettings,
    plan=plan_split_video,
    prepare=_prepare_split_video,
    run=_run_split_video,
    verdict=verdict_split_video,
    memory=SPLIT_VIDEO_MEMORY,
    step_settings=SplitVideoJobSettings,
    undo=None,
    undo_kind="none",
    slot="cpu",
    recover=recover_split_video_folder,
    outcome_rules=OUTCOME_RULES,
    thread_prefix="split-video",
)
