from __future__ import annotations

from pathlib import Path

from dataforge.assets.changes import Changes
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
from dataforge.modules.captions.batch import (
    caption_memory,
    caption_result,
    caption_undo_journal,
    caption_verdict,
    run_caption_job,
)
from dataforge.modules.captions.files import (
    CAPTION_CHANGED_STATUS,
    CAPTION_READ_ERROR,
    NO_CAPTION_FILE,
    CaptionConflictError,
    CaptionJournal,
    CaptionTarget,
    load_reference_caption,
    read_folder_captions,
    save_caption_undoably,
    stem_key_for_name,
)
from dataforge.modules.captions.ideogram import (
    JSON_ERROR,
    IdeogramCaptionError,
    ideogram_description,
    is_ideogram_caption,
    with_ideogram_description,
)
from dataforge.modules.captions.undo import undo_caption_writes
from dataforge.modules.captions.wire import (
    CaptionFormat,
    SetCaptionsJobSettings,
    SetCaptionsRunSettings,
)


def list_set_captions_media(folder: Path) -> list[Path]:
    return list_folder_media(folder, MEDIA_EXTENSIONS, order="name")


def validate_set_captions_folder(folder: Path) -> None:
    require_folder(folder)

    if not list_set_captions_media(folder):
        raise ValueError("No supported images or videos found in folder")


def run_set_captions_job(
    folder: Path,
    *,
    caption: str,
    overwrite: bool = False,
    caption_format: CaptionFormat = "text",
    on_progress: ProgressCallback | None = None,
    should_cancel: ShouldCancel | None = None,
    selected_paths: list[Path] | None = None,
    journal: CaptionJournal | None = None,
    changes: Changes,
) -> dict[str, object]:
    validate_set_captions_folder(folder)

    media_files = filter_media_list(list_set_captions_media(folder), selected_paths)
    text = (caption or "").strip()

    def process(target: CaptionTarget) -> FileOutcome:
        reference = load_reference_caption(target.primary)
        current = reference.text
        # An Ideogram caption keeps its JSON, unless the text set is a JSON caption itself.
        ideogram = caption_format == "ideogram" or (
            not text.startswith("{") and is_ideogram_caption(current)
        )
        if ideogram:
            # A JSON caption counts as captioned only once its description is filled in.
            try:
                current = ideogram_description(current) or None
            except IdeogramCaptionError as exc:
                return FileOutcome.counted(JSON_ERROR, exc)
        if not overwrite:
            # Unreadable is not absent: it may be another encoding.
            if reference.status == CAPTION_READ_ERROR:
                return FileOutcome.counted(CAPTION_READ_ERROR, "Existing caption could not be read")
            if current is not None:
                return FileOutcome.counted("skipped", "Existing caption present")

        if not text and current is None and reference.status != CAPTION_READ_ERROR:
            return FileOutcome.counted("skipped", "No caption to clear")

        try:
            save_caption_undoably(
                target.primary,
                with_ideogram_description(reference.text, text) if ideogram else text,
                base_revision=reference.revision,
                new_extension=".json" if ideogram else ".txt",
                journal=journal,
                changes=changes,
            )
        except CaptionConflictError as exc:
            return FileOutcome.counted(CAPTION_CHANGED_STATUS, exc)
        except Exception as exc:
            return FileOutcome.counted("write_error", exc)

        return FileOutcome(
            status="success",
            stats={"success": 1},
            fields={"description": text or None},
        )

    return run_caption_job(
        folder,
        media_files,
        stats={
            "total": len(media_files),
            "success": 0,
            "skipped": 0,
            CAPTION_READ_ERROR: 0,
            "write_error": 0,
            JSON_ERROR: 0,
            CAPTION_CHANGED_STATUS: 0,
            "cancelled": 0,
        },
        process=process,
        on_progress=on_progress,
        should_cancel=should_cancel,
        processed_stat_keys=(
            "success",
            "skipped",
            CAPTION_READ_ERROR,
            "write_error",
            JSON_ERROR,
            CAPTION_CHANGED_STATUS,
        ),
    )


def set_captions_error_message(stats: dict[str, int]) -> str | None:
    write_errors = count_stats(stats, "write_error")
    if write_errors:
        return plural_message(
            write_errors,
            "Failed to write caption for 1 file.",
            "Failed to write caption for {n} files.",
        )
    read_errors = count_stats(stats, "read_error")
    if read_errors:
        return plural_message(
            read_errors,
            "Left 1 caption unchanged because it could not be read.",
            "Left {n} captions unchanged because they could not be read.",
        )
    return None


OUTCOME_RULES = NO_WARNING_OUTCOME_RULES

_NON_MEDIA_TYPES = frozenset({"audio", "model"})

_SET_OUTCOMES: tuple[PlanOutcome, ...] = (
    PlanOutcome(key="write", tone="run", label="Write", active=True),
    PlanOutcome(key="over", tone="attn", label="Overwrite", active=True),
    PlanOutcome(key="keep", tone="dim", label="Keep the existing caption"),
)

_CLEAR_OUTCOMES: tuple[PlanOutcome, ...] = (
    PlanOutcome(key="over", tone="attn", label="Clear the caption", active=True),
    PlanOutcome(key="keep", tone="dim", label="Has no caption"),
)


def plan_set_captions(
    ctx: PlanContext, scope: Scope, settings: SetCaptionsRunSettings
) -> OperationPlan:
    """Plan bulk caption writes or clears, deduplicating shared stems in ``action_count``."""
    trimmed = settings.caption.strip()
    problem = "Enter the caption text." if not trimmed and not settings.overwrite else None
    clearing = not trimmed and settings.overwrite
    items = ctx.folder_view.files(scope)
    stems = {
        stem_key_for_name(item.name) for item in items if item.media_type not in _NON_MEDIA_TYPES
    }
    captions = read_folder_captions(scope.folder, stems, normalized=True)

    def classify(item: FolderFile) -> str:
        read = captions.get(stem_key_for_name(item.name), NO_CAPTION_FILE)
        if read.status == "unreadable":
            return "over" if settings.overwrite else "keep"
        if read.status != "text" or not read.text:
            return "keep" if clearing else "write"
        text = read.text
        if text.startswith("{") and is_ideogram_caption(text) and not ideogram_description(text):
            return "keep" if clearing else "write"
        return "over" if settings.overwrite else "keep"

    plan = build_plan(
        items,
        _CLEAR_OUTCOMES if clearing else _SET_OUTCOMES,
        classify,
        problem=problem,
        shared_stem=True,
        deduplicate_legend=False,
    )
    if clearing:
        count = plan.action_count
        noun = "caption" if count == 1 else "captions"
        plan = plan.model_copy(update={"verb": f"Clear {count:,} {noun}"})
    return plan


def _prepare_set_captions(
    _ctx: RunContext, scope: Scope, _settings: SetCaptionsRunSettings
) -> None:
    validate_set_captions_folder(scope.folder)


def _run_set_captions(
    ctx: RunContext,
    scope: Scope,
    settings: SetCaptionsRunSettings,
    _prepared: object,
) -> RunResult:
    assert ctx.changes is not None
    raw = run_set_captions_job(
        scope.folder,
        caption=settings.caption,
        overwrite=settings.overwrite,
        caption_format=settings.caption_format,
        on_progress=ctx.on_progress,
        should_cancel=ctx.should_cancel,
        selected_paths=scope.files,
        journal=caption_undo_journal(ctx),
        changes=ctx.changes,
    )
    return caption_result(raw)


SET_CAPTIONS_OPERATION: Operation[SetCaptionsRunSettings] = Operation(
    id="set_captions",
    label="Set captions",
    settings=SetCaptionsRunSettings,
    plan=plan_set_captions,
    prepare=_prepare_set_captions,
    run=_run_set_captions,
    verdict=caption_verdict("set_captions", set_captions_error_message, OUTCOME_RULES),
    memory=caption_memory("set_captions", SetCaptionsJobSettings),
    step_settings=SetCaptionsRunSettings,
    undo=undo_caption_writes,
    undo_kind="undo",
    outcome_rules=OUTCOME_RULES,
    thread_prefix="set-captions",
)
