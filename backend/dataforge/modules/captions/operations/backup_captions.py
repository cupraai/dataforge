"""Copy each folder caption sidecar into ``.backup/``."""

from __future__ import annotations

from pathlib import Path

from dataforge.assets.constants import MEDIA_EXTENSIONS
from dataforge.engine.messages import count_stats, plural_message
from dataforge.engine.operation import (
    FolderFile,
    Operation,
    PlanContext,
    PlanOutcome,
    RunContext,
    RunResult,
    Scope,
    build_plan,
)
from dataforge.engine.outcome import NO_WARNING_OUTCOME_RULES
from dataforge.engine.runner import FileOutcome, ProgressCallback, ShouldCancel
from dataforge.engine.scope import filter_media_list, list_folder_media, require_folder
from dataforge.engine.wire import OperationPlan
from dataforge.modules.captions.backup_dir import (
    back_up_caption,
    caption_backup_dir,
    ensure_backup_dir,
    has_caption_backup,
    list_backup_sidecars,
)
from dataforge.modules.captions.batch import (
    caption_memory,
    caption_result,
    caption_verdict,
    run_caption_job,
)
from dataforge.modules.captions.files import (
    CaptionTarget,
    caption_path_for,
    caption_sidecar_stems,
    stem_key_for_name,
)

# Temporary until T3.9 removes legacy callers importing restore symbols from backup_captions.
from dataforge.modules.captions.operations.restore_captions import (
    RESTORE_OUTCOME_RULES,
    preview_restore_captions,
    restore_captions_error_message,
    run_restore_captions_job,
    validate_restore_captions_folder,
)
from dataforge.modules.captions.wire import BackupCaptionsJobSettings

__all__ = [
    "BACKUP_CAPTIONS_OPERATION",
    "BACKUP_OUTCOME_RULES",
    "RESTORE_OUTCOME_RULES",
    "back_up_caption",
    "backup_captions_error_message",
    "caption_backup_dir",
    "ensure_backup_dir",
    "has_caption_backup",
    "list_backup_captions_media",
    "list_backup_sidecars",
    "plan_backup_captions",
    "preview_restore_captions",
    "restore_captions_error_message",
    "run_backup_captions_job",
    "run_restore_captions_job",
    "validate_backup_captions_folder",
    "validate_restore_captions_folder",
]

_NON_MEDIA_TYPES = frozenset({"audio", "model"})

_BACKUP_OUTCOMES: tuple[PlanOutcome, ...] = (
    PlanOutcome(key="write", tone="run", label="Copy", active=True),
    PlanOutcome(key="skip", tone="dim", label="Skip, no caption"),
)


def list_backup_captions_media(folder: Path) -> list[Path]:
    return list_folder_media(folder, MEDIA_EXTENSIONS, order="name")


def validate_backup_captions_folder(folder: Path) -> None:
    require_folder(folder)

    media_files = list_backup_captions_media(folder)
    if not media_files:
        raise ValueError("No supported images or videos found in folder")

    if not any(caption_path_for(media_path).is_file() for media_path in media_files):
        raise ValueError("No captions found to back up")


def run_backup_captions_job(
    folder: Path,
    *,
    on_progress: ProgressCallback | None = None,
    should_cancel: ShouldCancel | None = None,
    selected_paths: list[Path] | None = None,
) -> dict[str, object]:
    validate_backup_captions_folder(folder)

    media_files = filter_media_list(list_backup_captions_media(folder), selected_paths)
    backup_dir = ensure_backup_dir(folder)

    def process(target: CaptionTarget) -> FileOutcome:
        try:
            if not back_up_caption(target.caption, backup_dir):
                return FileOutcome.counted("skipped", "No sidecar to back up")
        except OSError as exc:
            return FileOutcome.counted("write_error", exc)

        return FileOutcome(status="success", stats={"success": 1, "sidecars": 1})

    return run_caption_job(
        folder,
        media_files,
        stats={
            "total": len(media_files),
            "success": 0,
            "sidecars": 0,
            "skipped": 0,
            "write_error": 0,
            "cancelled": 0,
        },
        process=process,
        on_progress=on_progress,
        should_cancel=should_cancel,
        processed_stat_keys=("success", "skipped", "write_error"),
    )


def backup_captions_error_message(stats: dict[str, int]) -> str | None:
    write_errors = count_stats(stats, "write_error")
    if write_errors == 0:
        return None
    return plural_message(
        write_errors,
        "Failed to back up the caption for 1 file.",
        "Failed to back up captions for {n} files.",
    )


BACKUP_OUTCOME_RULES = NO_WARNING_OUTCOME_RULES


def plan_backup_captions(
    ctx: PlanContext, scope: Scope, _settings: BackupCaptionsJobSettings
) -> OperationPlan:
    """Mark every scoped media file that has a caption sidecar, counting shared stems once."""
    items = ctx.folder_view.files(scope)
    stems = (
        None
        if scope.files is None
        else (
            stem_key_for_name(item.name)
            for item in items
            if item.media_type not in _NON_MEDIA_TYPES
        )
    )
    backed_stems = caption_sidecar_stems(scope.folder, stems)

    def classify(item: FolderFile) -> str:
        return "write" if stem_key_for_name(item.name) in backed_stems else "skip"

    return build_plan(items, _BACKUP_OUTCOMES, classify, shared_stem=True)


def _prepare_backup_captions(
    _ctx: RunContext, scope: Scope, _settings: BackupCaptionsJobSettings
) -> None:
    validate_backup_captions_folder(scope.folder)


def _run_backup_captions(
    ctx: RunContext,
    scope: Scope,
    _settings: BackupCaptionsJobSettings,
    _prepared: object,
) -> RunResult:
    raw = run_backup_captions_job(
        scope.folder,
        on_progress=ctx.on_progress,
        should_cancel=ctx.should_cancel,
        selected_paths=scope.files,
    )
    return caption_result(raw)


BACKUP_CAPTIONS_OPERATION: Operation[BackupCaptionsJobSettings] = Operation(
    id="backup_captions",
    label="Backup captions",
    settings=BackupCaptionsJobSettings,
    plan=plan_backup_captions,
    prepare=_prepare_backup_captions,
    run=_run_backup_captions,
    verdict=caption_verdict("backup_captions", backup_captions_error_message, BACKUP_OUTCOME_RULES),
    memory=caption_memory("backup_captions", BackupCaptionsJobSettings),
    step_settings=BackupCaptionsJobSettings,
    undo=None,
    undo_kind="none",
    outcome_rules=BACKUP_OUTCOME_RULES,
    thread_prefix="backup-captions",
)
