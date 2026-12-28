"""A browser-playable H.264/AAC copy beside the original; frame timing passes through."""

from __future__ import annotations

import os
import tempfile
from contextlib import suppress
from dataclasses import dataclass
from pathlib import Path

from pydantic import BaseModel

from dataforge.assets.changes import Changes
from dataforge.engine.direct import DirectPrepared, DirectRunContext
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
from dataforge.modules.editing.video import scale_filter
from dataforge.modules.timeline.constants import VIDEO_PROJECT_COMPATIBLE_TAG
from dataforge.modules.timeline.export import allocate_output_name
from dataforge.platform.ffmpeg.binary import ffmpeg_path
from dataforge.platform.ffmpeg.run import FFMPEG_QUIET_ARGS, ShouldCancel, run_ffmpeg
from dataforge.platform.files.publish import unlink_quietly

COMPATIBLE_COPY_OPERATION_ID = "compatible_copy"
COMPATIBLE_COPY_FFMPEG_MISSING_MESSAGE = "ffmpeg is required to convert a video"
COMPATIBLE_COPY_TIMEOUT_SECONDS = 1800
#: Visually lossless for generated footage; the copy stands in for the original in the export.
COMPATIBLE_COPY_CRF = 16
#: Not the export's temp suffix: a starting export sweeps those as crash leftovers.
COMPATIBLE_COPY_TEMP_SUFFIX = ".compat-tmp"
MAX_FINISHED_COMPATIBLE_COPIES = 20


class CompatibleCopySettings(BaseModel):
    """Settings carried by the direct ``compatible_copy`` operation."""

    executable: str | None = None


class CompatibleCopyDetails(BaseModel):
    """Output file facts carried on ``Run.details`` for compatible-copy runs."""

    output_path: str
    output_name: str


@dataclass(frozen=True)
class _PreparedCompatibleCopy:
    executable: str
    source: Path
    output: Path
    details: CompatibleCopyDetails


def _sweep_compat_leftovers(folder: Path, active_names: set[str]) -> None:
    with suppress(OSError):
        for leftover in folder.glob(f"*{COMPATIBLE_COPY_TEMP_SUFFIX}"):
            owner = leftover.name.removesuffix(COMPATIBLE_COPY_TEMP_SUFFIX)
            if os.path.normcase(owner) not in active_names:
                unlink_quietly(leftover)


def build_compatible_copy(executable: str, source: Path, output: Path) -> list[str]:
    return [
        *(executable, *FFMPEG_QUIET_ARGS, "-y"),
        *("-i", str(source), "-map", "0:v:0", "-map", "0:a:0?"),
        *("-vf", scale_filter("'max(2,trunc(iw/2)*2)'", "'max(2,trunc(ih/2)*2)'")),
        *("-c:v", "libx264", "-preset", "medium", "-crf", str(COMPATIBLE_COPY_CRF)),
        *("-pix_fmt", "yuv420p", "-fps_mode", "passthrough"),
        *("-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-f", "mp4", str(output)),
    ]


def _render_compatible_copy(
    executable: str,
    source: Path,
    output: Path,
    *,
    changes: Changes,
    run_id: str | None = None,
    should_cancel: ShouldCancel | None = None,
) -> Path:
    temp_path = output.with_name(f"{output.name}{COMPATIBLE_COPY_TEMP_SUFFIX}")
    try:
        with (
            changes.begin([output], "export", run_id=run_id, direction="create") as change,
            tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as workspace,
        ):
            run_ffmpeg(
                build_compatible_copy(executable, source, temp_path),
                should_cancel=should_cancel,
                timeout=COMPATIBLE_COPY_TIMEOUT_SECONDS,
                cwd=Path(workspace),
            )
            change.create(output, temp_path)
    finally:
        unlink_quietly(temp_path)
    return output


def make_compatible_copy(
    executable: str,
    source: Path,
    *,
    changes: Changes,
    run_id: str | None = None,
) -> Path:
    """Returns the new file, ``<stem>-h264.mp4`` or the next free numbered name."""
    folder = source.parent
    _sweep_compat_leftovers(folder, set())
    name = allocate_output_name(
        folder, f"{source.stem}{VIDEO_PROJECT_COMPATIBLE_TAG}", set(), companions=changes.companions
    )
    return _render_compatible_copy(
        executable,
        source,
        folder / name,
        changes=changes,
        run_id=run_id,
    )


def _compatible_copy_plan(
    _ctx: PlanContext, _scope: Scope, _settings: CompatibleCopySettings
) -> OperationPlan:
    return OperationPlan()


def _compatible_copy_verdict(_stats: RunStats, _generates: bool) -> Verdict:
    return Verdict(status="completed", lets_next_start=True)


def _prepare_compatible_copy(
    ctx: RunContext, scope: Scope, settings: CompatibleCopySettings
) -> DirectPrepared:
    executable = settings.executable or ffmpeg_path()
    if not executable:
        raise RuntimeError(COMPATIBLE_COPY_FFMPEG_MISSING_MESSAGE)
    assert scope.files
    source = scope.files[0]
    folder = scope.folder
    folder_key = os.path.normcase(str(folder))
    active = ctx.active_runs() if isinstance(ctx, DirectRunContext) else []
    reserved = {
        os.path.normcase(run.details.output_name)
        for run in active
        if isinstance(run.details, CompatibleCopyDetails)
        and os.path.normcase(run.folder) == folder_key
    }
    _sweep_compat_leftovers(folder, reserved)
    assert ctx.changes is not None
    name = allocate_output_name(
        folder,
        f"{source.stem}{VIDEO_PROJECT_COMPATIBLE_TAG}",
        reserved,
        companions=ctx.changes.companions,
    )
    output = folder / name
    details = CompatibleCopyDetails(output_path=str(output), output_name=name)
    return DirectPrepared(
        payload=_PreparedCompatibleCopy(
            executable=executable,
            source=source,
            output=output,
            details=details,
        ),
        details=details,
    )


def _run_compatible_copy(
    ctx: RunContext,
    _scope: Scope,
    _settings: CompatibleCopySettings,
    prepared: object,
) -> RunResult:
    if not isinstance(prepared, _PreparedCompatibleCopy):
        raise TypeError("compatible_copy requires prepared copy state")
    assert ctx.changes is not None
    _render_compatible_copy(
        prepared.executable,
        prepared.source,
        prepared.output,
        changes=ctx.changes,
        run_id=ctx.run_id,
        should_cancel=ctx.should_cancel,
    )
    return RunResult(
        total=1,
        processed=1,
        stats={"success": 1},
        details=prepared.details,
    )


COMPATIBLE_COPY_OPERATION: Operation[CompatibleCopySettings] = Operation(
    id=COMPATIBLE_COPY_OPERATION_ID,
    label="Compatible copy",
    settings=CompatibleCopySettings,
    plan=_compatible_copy_plan,
    prepare=_prepare_compatible_copy,
    run=_run_compatible_copy,
    verdict=_compatible_copy_verdict,
    direct=DirectLimits(active=None, per_target=None, remembered=MAX_FINISHED_COMPATIBLE_COPIES),
    thread_prefix="compatible-copy",
)
