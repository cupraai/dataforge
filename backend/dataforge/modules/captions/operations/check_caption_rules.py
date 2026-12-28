from __future__ import annotations

from pathlib import Path

from dataforge.assets.changes import Changes
from dataforge.assets.constants import CAPTION_RULES_FILENAME, MEDIA_EXTENSIONS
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
from dataforge.engine.outcome import DEFAULT_OUTCOME_RULES
from dataforge.engine.runner import FileOutcome, ProgressCallback, ShouldCancel, run_media_job
from dataforge.engine.scope import filter_media_list, list_folder_media, require_folder
from dataforge.engine.wire import OperationPlan
from dataforge.modules.captions.batch import caption_result, caption_verdict
from dataforge.modules.captions.files import (
    CAPTION_READ_ERROR,
    NO_CAPTION_FILE,
    NO_CAPTION_STATUS,
    load_reference_caption,
    read_folder_captions,
    save_issue_findings,
    stem_key_for_name,
)
from dataforge.modules.captions.ideogram import (
    DESCRIPTION_KEY,
    ideogram_prose_strings,
    is_ideogram_caption,
)
from dataforge.modules.captions.rules import (
    CaptionRuleChecker,
    cap_rule_findings,
    load_caption_rules_for,
)
from dataforge.modules.captions.wire import CheckCaptionRulesJobSettings

_NON_MEDIA_TYPES = frozenset({"audio", "model"})

_LINT_OUTCOMES: tuple[PlanOutcome, ...] = (
    PlanOutcome(key="write", tone="run", label="Check", active=True),
    PlanOutcome(key="keep", tone="dim", label="Skip, no caption"),
)


def list_check_caption_rules_media(folder: Path) -> list[Path]:
    return list_folder_media(folder, MEDIA_EXTENSIONS, order="name")


def validate_check_caption_rules_folder(folder: Path) -> None:
    require_folder(folder)

    load_caption_rules_for(folder)

    if not list_check_caption_rules_media(folder):
        raise ValueError("No supported images or videos found in folder")


def _check(checker: CaptionRuleChecker, caption: str) -> list[str]:
    """An Ideogram caption's description is its caption; flags are looked for in all its prose."""
    if not is_ideogram_caption(caption):
        return checker.check(caption)
    strings = ideogram_prose_strings(caption)
    description = next((s.value for s in strings if s.path == (DESCRIPTION_KEY,)), "")
    more = "\n".join(s.value for s in strings if s.path != (DESCRIPTION_KEY,))
    return checker.check(description, more=more)


def run_check_caption_rules_job(
    folder: Path,
    *,
    on_progress: ProgressCallback | None = None,
    should_cancel: ShouldCancel | None = None,
    selected_paths: list[Path] | None = None,
    changes: Changes,
) -> dict[str, object]:
    validate_check_caption_rules_folder(folder)

    checker = CaptionRuleChecker(load_caption_rules_for(folder))
    media_files = filter_media_list(list_check_caption_rules_media(folder), selected_paths)

    def process(media_path: Path) -> FileOutcome:
        # Per file: each file has its own issue sidecar.
        caption, status, revision = load_reference_caption(media_path)

        if status == CAPTION_READ_ERROR:
            return FileOutcome.counted(CAPTION_READ_ERROR, "Could not read the caption")

        findings = [] if caption is None else cap_rule_findings(_check(checker, caption))
        try:
            save_issue_findings(media_path, "rules", findings, revision=revision, changes=changes)
        except OSError as exc:
            return FileOutcome.counted("write_error", exc)

        if caption is None:
            return FileOutcome.counted(NO_CAPTION_STATUS)
        if not findings:
            return FileOutcome.counted("success")
        return FileOutcome(
            status="success",
            stats={"success": 1, "issues_found": 1},
            fields={"description": "; ".join(findings)},
        )

    # A sub-stat of success; it must not inflate ``processed``.
    return run_media_job(
        folder,
        media_files,
        stats={
            "total": len(media_files),
            "success": 0,
            "issues_found": 0,
            NO_CAPTION_STATUS: 0,
            "read_error": 0,
            "write_error": 0,
            "cancelled": 0,
        },
        process=process,
        on_progress=on_progress,
        should_cancel=should_cancel,
    )


def check_caption_rules_error_message(stats: dict[str, int]) -> str | None:
    failed = count_stats(stats, "read_error", "write_error")
    if failed == 0:
        return None
    return plural_message(
        failed,
        "Failed to lint 1 file. Its caption or issue file could not be read or written.",
        "Failed to lint {n} files. Their captions or issue files could not be read or written.",
    )


OUTCOME_RULES = DEFAULT_OUTCOME_RULES


def _rules_plan_problem(scope: Scope) -> str | None:
    if scope.as_step:
        return None
    try:
        load_caption_rules_for(scope.folder)
    except ValueError:
        return "Add caption rules in Instructions first."
    return None


def plan_check_caption_rules(
    ctx: PlanContext, scope: Scope, _settings: CheckCaptionRulesJobSettings
) -> OperationPlan:
    """Classify scoped files per file, since each media file holds its own issue sidecar."""
    problem = _rules_plan_problem(scope)
    items = ctx.folder_view.files(scope)
    stems = {
        stem_key_for_name(item.name) for item in items if item.media_type not in _NON_MEDIA_TYPES
    }
    captions = read_folder_captions(scope.folder, stems, normalized=True)

    def classify(item: FolderFile) -> str:
        read = captions.get(stem_key_for_name(item.name), NO_CAPTION_FILE)
        return "write" if read.status == "text" else "keep"

    return build_plan(items, _LINT_OUTCOMES, classify, problem=problem, shared_stem=False)


def _prepare_check_caption_rules(
    _ctx: RunContext, scope: Scope, _settings: CheckCaptionRulesJobSettings
) -> None:
    validate_check_caption_rules_folder(scope.folder)


def _run_check_caption_rules(
    ctx: RunContext,
    scope: Scope,
    _settings: CheckCaptionRulesJobSettings,
    _prepared: object,
) -> RunResult:
    assert ctx.changes is not None
    raw = run_check_caption_rules_job(
        scope.folder,
        on_progress=ctx.on_progress,
        should_cancel=ctx.should_cancel,
        selected_paths=scope.files,
        changes=ctx.changes,
    )
    return caption_result(raw)


CHECK_CAPTION_RULES_OPERATION: Operation[CheckCaptionRulesJobSettings] = Operation(
    id="check_caption_rules",
    label="Lint captions",
    settings=CheckCaptionRulesJobSettings,
    plan=plan_check_caption_rules,
    prepare=_prepare_check_caption_rules,
    run=_run_check_caption_rules,
    verdict=caption_verdict(
        "check_caption_rules", check_caption_rules_error_message, OUTCOME_RULES
    ),
    memory=None,
    step_settings=CheckCaptionRulesJobSettings,
    undo=None,
    undo_kind="none",
    instruction_files=lambda _settings: frozenset({CAPTION_RULES_FILENAME}),
    outcome_rules=OUTCOME_RULES,
    thread_prefix="check-caption-rules",
)
