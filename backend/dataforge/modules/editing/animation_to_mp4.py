"""Rate is an ``fps`` filter, so per-frame delays still set duration."""

from __future__ import annotations

from pathlib import Path

from pydantic import BaseModel

from dataforge.assets.changes import Changes, current_changes
from dataforge.assets.claims import claim
from dataforge.assets.edit_state import (
    backup_path_for,
    edit_spec_path,
    fill_assets_path,
    stale_path_for,
    temp_path_for,
)
from dataforge.engine.operation import (
    DirectLimits,
    Operation,
    PlanContext,
    RunContext,
    RunResult,
    RunStats,
    Scope,
    Verdict,
)
from dataforge.engine.wire import OperationPlan
from dataforge.modules.editing.constants import ANIMATION_MP4_EXTENSION, ANIMATION_MP4_FRAME_RATE
from dataforge.modules.editing.wire import AnimationToMp4Response, AnimationToMp4StateResponse
from dataforge.platform.ffmpeg.binary import require_ffmpeg
from dataforge.platform.ffmpeg.run import FFMPEG_QUIET_ARGS, ShouldCancel, run_ffmpeg
from dataforge.platform.files.publish import publish_replacing, unlink_quietly
from dataforge.platform.files.trash import delete_path
from dataforge.platform.time_format import format_iso_timestamp

FFMPEG_MISSING_MESSAGE = "ffmpeg is required to convert an animation to MP4"

ANIMATION_TO_MP4_TIMEOUT_SECONDS = 900


def mp4_target_for(media: Path) -> Path:
    return media.with_suffix(ANIMATION_MP4_EXTENSION)


def read_animation_to_mp4_state(media: Path) -> AnimationToMp4StateResponse:
    target = mp4_target_for(media)

    return AnimationToMp4StateResponse(
        path=str(media),
        target=str(target),
        target_exists=target.is_file(),
    )


def build_animation_to_mp4_command(
    source: Path,
    destination: Path,
    *,
    executable: str,
    frame_rate: float = ANIMATION_MP4_FRAME_RATE,
) -> list[str]:
    """``yuv420p`` cannot express an odd dimension."""
    return [
        executable,
        *FFMPEG_QUIET_ARGS,
        "-y",
        "-i",
        str(source),
        "-vf",
        f"fps={frame_rate:.6f},scale=trunc(iw/2)*2:trunc(ih/2)*2",
        # `-an`, so a mislabelled file gains no audio track.
        "-an",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "20",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        "-f",
        "mp4",
        str(destination),
    ]


def convert_animation_to_mp4(
    media: Path,
    *,
    ffmpeg: str | None = None,
    should_cancel: ShouldCancel | None = None,
    changes: Changes | None = None,
    run_id: str | None = None,
) -> AnimationToMp4Response:
    """Failure leaves an existing MP4 byte-identical."""
    executable = require_ffmpeg(ffmpeg, FFMPEG_MISSING_MESSAGE)

    target = mp4_target_for(media)
    active_changes = changes if changes is not None else current_changes()
    # The target, not the source: a GIF and a WebP of one stem share it.
    with (
        active_changes.begin([target], "render", run_id=run_id, direction="replace") as change,
        claim([target], "render") as held,
    ):
        temp_path = temp_path_for(target)
        stale_path = stale_path_for(target)
        command = build_animation_to_mp4_command(media, temp_path, executable=executable)
        edit_state = [
            path
            for path in (backup_path_for(target), edit_spec_path(target), fill_assets_path(target))
            if path.is_file()
        ]

        try:
            run_ffmpeg(
                command,
                should_cancel=held.cancel_check(should_cancel),
                timeout=ANIMATION_TO_MP4_TIMEOUT_SECONDS,
            )
            # Plan replace and edit-state trash before touching disk so recovery finishes both.
            change.plan_replace(target, temp_path, stale_path=stale_path)
            if edit_state:
                change.plan_trash(*edit_state)
            change.replace(target, temp_path, stale_path=stale_path, publish=publish_replacing)
        finally:
            unlink_quietly(temp_path)

        # Otherwise the next edit would render from a gone file's backup.
        for path in edit_state:
            change.trash(path, trasher=delete_path)

    stat = target.stat()
    return AnimationToMp4Response(
        path=str(target),
        size=stat.st_size,
        modified_at=format_iso_timestamp(stat.st_mtime),
        frame_rate=ANIMATION_MP4_FRAME_RATE,
    )


ANIMATION_TO_MP4_DIRECT_OPERATION_ID = "animation_to_mp4"


class AnimationToMp4DirectRequest(BaseModel):
    """Internal settings wrapper for ``animation_to_mp4`` direct runs."""

    overwrite: bool = False


def _animation_direct_plan(
    _ctx: PlanContext, _scope: Scope, _settings: AnimationToMp4DirectRequest
) -> OperationPlan:
    return OperationPlan()


def _animation_direct_verdict(_stats: RunStats, _generates: bool) -> Verdict:
    return Verdict(status="completed")


def _prepare_animation_direct(
    _ctx: RunContext, _scope: Scope, _settings: AnimationToMp4DirectRequest
) -> str:
    return require_ffmpeg(None, FFMPEG_MISSING_MESSAGE)


def _run_animation_direct(
    ctx: RunContext,
    scope: Scope,
    _settings: AnimationToMp4DirectRequest,
    prepared: object,
) -> RunResult:
    assert scope.files
    media = scope.files[0]
    executable = prepared if isinstance(prepared, str) else None
    response = convert_animation_to_mp4(
        media,
        ffmpeg=executable,
        should_cancel=ctx.should_cancel,
        changes=ctx.changes,
        run_id=ctx.run_id,
    )
    return RunResult(total=1, processed=1, stats={"success": 1}, details=response)


ANIMATION_TO_MP4_DIRECT_OPERATION: Operation[AnimationToMp4DirectRequest] = Operation(
    id=ANIMATION_TO_MP4_DIRECT_OPERATION_ID,
    label="Convert animation to MP4",
    settings=AnimationToMp4DirectRequest,
    plan=_animation_direct_plan,
    prepare=_prepare_animation_direct,
    run=_run_animation_direct,
    verdict=_animation_direct_verdict,
    direct=DirectLimits(active=None, per_target=1, remembered=20),
    thread_prefix="animation-to-mp4",
)
