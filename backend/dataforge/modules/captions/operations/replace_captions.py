from __future__ import annotations

import re
from collections.abc import Callable
from pathlib import Path
from time import monotonic

import regex

from dataforge.assets.changes import Changes
from dataforge.assets.claims import MediaBusyError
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
from dataforge.engine.outcome import DEFAULT_OUTCOME_RULES
from dataforge.engine.runner import FileOutcome, ProgressCallback, ShouldCancel
from dataforge.engine.scope import filter_media_list, list_folder_media, require_folder
from dataforge.engine.wire import OperationPlan
from dataforge.modules.captions.backup_dir import back_up_caption, ensure_backup_dir
from dataforge.modules.captions.batch import (
    caption_memory,
    caption_result,
    caption_undo_journal,
    caption_verdict,
    run_caption_job,
)
from dataforge.modules.captions.constants import CAPTION_REGEX_TIMEOUT_SECONDS
from dataforge.modules.captions.files import (
    CAPTION_CHANGED_STATUS,
    CAPTION_READ_ERROR,
    CaptionConflictError,
    CaptionJournal,
    CaptionTarget,
    caption_targets,
    load_reference_caption,
    read_folder_captions,
    save_caption_undoably,
    stem_key_for_name,
)
from dataforge.modules.captions.ideogram import (
    DESCRIPTION_KEY,
    ideogram_prose_strings,
    is_ideogram_caption,
    map_ideogram_prose,
    with_ideogram_prose,
)
from dataforge.modules.captions.undo import undo_caption_writes
from dataforge.modules.captions.wire import (
    ReplaceCaptionsJobSettings,
    ReplaceCaptionsPreviewResponse,
    ReplaceCaptionsRunSettings,
)

REPLACE_MODES = ("replace", "prepend", "append")

DEFAULT_MODE = "replace"
PREVIEW_BUDGET_SECONDS = 10.0

CaptionReplacer = Callable[[str], str | None]

#: Stops the job, since the next caption may time out too.
PATTERN_ERROR = "pattern_error"


class PatternTooSlowError(ValueError):
    """The pattern did not finish within ``CAPTION_REGEX_TIMEOUT_SECONDS``."""


# $$ first, so $$1 stays the characters $1.
_DOLLAR_REPL = re.compile(r"\$(\$|\d{1,2})")


def _python_replacement(template: str) -> str:
    def expand(match: re.Match[str]) -> str:
        token = match.group(1)
        if token == "$":
            return "$"
        return rf"\g<{int(token)}>"

    return _DOLLAR_REPL.sub(expand, template)


def build_caption_replacer(
    *,
    mode: str = DEFAULT_MODE,
    search: str = "",
    replacement: str = "",
    use_regex: bool = False,
    case_sensitive: bool = False,
) -> CaptionReplacer:
    """Raises ``ValueError`` if unusable."""
    if mode not in REPLACE_MODES:
        raise ValueError(f"Unknown replace mode: {mode}")

    if mode == "replace":
        replacer = _build_replacer(
            search=search,
            replacement=replacement,
            use_regex=use_regex,
            case_sensitive=case_sensitive,
        )
    else:
        replacer = _build_affixer(mode=mode, addition=replacement, case_sensitive=case_sensitive)
    return _keeping_ideogram_json(replacer, every_field=mode == "replace")


def _keeping_ideogram_json(replacer: CaptionReplacer, *, every_field: bool) -> CaptionReplacer:
    """An Ideogram caption's prose is edited in place, never its keys, boxes or palettes.

    A replacement reaches every text field; added text goes on the description.
    """

    def edit(text: str) -> str | None:
        if not is_ideogram_caption(text):
            return replacer(text)
        if every_field:
            return _changed(
                text,
                map_ideogram_prose(
                    text, lambda value: value if (replaced := replacer(value)) is None else replaced
                ),
            )
        description = next(
            (s.value for s in ideogram_prose_strings(text) if s.path == (DESCRIPTION_KEY,)), None
        )
        edited = None if description is None else replacer(description)
        return None if edited is None else with_ideogram_prose(text, {(DESCRIPTION_KEY,): edited})

    return edit


def _build_replacer(
    *,
    search: str,
    replacement: str,
    use_regex: bool,
    case_sensitive: bool,
) -> CaptionReplacer:
    if not search:
        raise ValueError("Enter the text to search for")

    # Per-line anchors, as in an editor; ``regex`` reads ``re`` syntax but can time out.
    flags = regex.MULTILINE if case_sensitive else regex.MULTILINE | regex.IGNORECASE
    try:
        pattern = regex.compile(search if use_regex else regex.escape(search), flags)
    except regex.error as exc:
        raise ValueError(f"Invalid regular expression: {exc}") from exc

    # As a template, ``\n`` or ``\1`` would be expanded.
    template: str | Callable[[object], str] = (
        _python_replacement(replacement) if use_regex else lambda _match: replacement
    )

    def replace(text: str) -> str | None:
        try:
            edited = pattern.sub(template, text, timeout=CAPTION_REGEX_TIMEOUT_SECONDS)
        except TimeoutError as exc:
            raise PatternTooSlowError(
                "The search pattern took too long to evaluate. Simplify it and try again."
            ) from exc
        except regex.error as exc:
            # Group refs like ``\9`` are only resolved against a real match.
            raise ValueError(f"Invalid replacement text: {exc}") from exc
        return _changed(text, edited)

    return replace


def _build_affixer(*, mode: str, addition: str, case_sensitive: bool) -> CaptionReplacer:
    # ``save_caption`` strips, so whitespace alone is a no-op.
    trimmed = addition.strip()
    if not trimmed:
        raise ValueError("Enter the text to add")

    needle = trimmed if case_sensitive else trimmed.lower()

    def affix(text: str) -> str | None:
        haystack = text if case_sensitive else text.lower()
        if mode == "prepend":
            if haystack.startswith(needle):
                return None
            return _changed(text, f"{addition}{text}")

        if haystack.endswith(needle):
            return None
        return _changed(text, f"{text}{addition}")

    return affix


def _changed(original: str, edited: str) -> str | None:
    """None when saving would not change the sidecar."""
    return edited if edited.strip() != original.strip() else None


def list_replace_captions_media(folder: Path) -> list[Path]:
    return list_folder_media(folder, MEDIA_EXTENSIONS, order="name")


def validate_replace_captions_folder(
    folder: Path,
    *,
    mode: str = DEFAULT_MODE,
    search: str = "",
    replacement: str = "",
    use_regex: bool = False,
    case_sensitive: bool = False,
) -> CaptionReplacer:
    require_folder(folder)

    if not list_replace_captions_media(folder):
        raise ValueError("No supported images or videos found in folder")

    return build_caption_replacer(
        mode=mode,
        search=search,
        replacement=replacement,
        use_regex=use_regex,
        case_sensitive=case_sensitive,
    )


def preview_caption_replacements(
    folder: Path,
    *,
    mode: str = DEFAULT_MODE,
    search: str = "",
    replacement: str = "",
    use_regex: bool = False,
    case_sensitive: bool = False,
    selected_paths: list[Path] | None = None,
    sample_limit: int = 3,
) -> dict[str, object]:
    replacer = build_caption_replacer(
        mode=mode,
        search=search,
        replacement=replacement,
        use_regex=use_regex,
        case_sensitive=case_sensitive,
    )

    media_files = filter_media_list(list_replace_captions_media(folder), selected_paths)
    # A shared caption is one match.
    targets = caption_targets(media_files)
    matched = 0
    matched_paths: list[str] = []
    samples: list[dict[str, str]] = []
    deadline = monotonic() + PREVIEW_BUDGET_SECONDS

    for target in targets:
        if monotonic() > deadline:
            raise PatternTooSlowError(
                "The preview took too long to evaluate. Simplify the pattern and try again."
            )
        text = load_reference_caption(target.primary).text
        if text is None:
            continue

        edited = replacer(text)
        if edited is None:
            continue

        matched += 1
        matched_paths.extend(str(media_path) for media_path in target.media)
        if len(samples) < sample_limit:
            samples.append({"name": target.primary.name, "before": text, "after": edited.strip()})

    return {
        "folder": str(folder),
        "total": len(targets),
        "matched": matched,
        "matched_paths": matched_paths,
        "samples": samples,
    }


def run_replace_captions_job(
    folder: Path,
    *,
    mode: str = DEFAULT_MODE,
    search: str = "",
    replacement: str = "",
    use_regex: bool = False,
    case_sensitive: bool = False,
    backup: bool = True,
    on_progress: ProgressCallback | None = None,
    should_cancel: ShouldCancel | None = None,
    selected_paths: list[Path] | None = None,
    journal: CaptionJournal | None = None,
    changes: Changes,
) -> dict[str, object]:
    replacer = validate_replace_captions_folder(
        folder,
        mode=mode,
        search=search,
        replacement=replacement,
        use_regex=use_regex,
        case_sensitive=case_sensitive,
    )
    media_files = filter_media_list(list_replace_captions_media(folder), selected_paths)

    backup_dir = ensure_backup_dir(folder) if backup else None

    def backup_before_write(caption_path: Path) -> None:
        assert backup_dir is not None
        try:
            back_up_caption(caption_path, backup_dir, changes=changes)
        except OSError as exc:
            raise OSError(f"Could not back up the caption: {exc}") from exc

    def process(target: CaptionTarget) -> FileOutcome:
        reference = load_reference_caption(target.primary)
        text = reference.text
        if text is None:
            if reference.status == CAPTION_READ_ERROR:
                return FileOutcome.counted(CAPTION_READ_ERROR, "Could not read the caption")
            return FileOutcome.counted("no_caption", "No caption to edit")

        try:
            edited = replacer(text)
        except PatternTooSlowError as exc:
            return FileOutcome(
                status=PATTERN_ERROR,
                stats={PATTERN_ERROR: 1},
                fields={"message": str(exc)},
                stop=True,
            )
        except ValueError as exc:
            return FileOutcome.counted("write_error", exc)

        if edited is None:
            return FileOutcome.counted("skipped", "No match")

        try:
            save_caption_undoably(
                target.primary,
                edited,
                base_revision=reference.revision,
                before_write=backup_before_write if backup_dir is not None else None,
                journal=journal,
                changes=changes,
            )
        except MediaBusyError as exc:
            return FileOutcome.counted("busy", exc)
        except CaptionConflictError as exc:
            return FileOutcome.counted(CAPTION_CHANGED_STATUS, exc)
        except Exception as exc:
            return FileOutcome.counted("write_error", exc)

        return FileOutcome.counted("success", description=edited.strip())

    return run_caption_job(
        folder,
        media_files,
        stats={
            "total": len(media_files),
            "success": 0,
            "skipped": 0,
            "no_caption": 0,
            "busy": 0,
            "read_error": 0,
            "write_error": 0,
            PATTERN_ERROR: 0,
            CAPTION_CHANGED_STATUS: 0,
            "cancelled": 0,
        },
        process=process,
        on_progress=on_progress,
        should_cancel=should_cancel,
        processed_stat_keys=(
            "success",
            "skipped",
            "no_caption",
            "busy",
            "read_error",
            "write_error",
            PATTERN_ERROR,
            CAPTION_CHANGED_STATUS,
        ),
    )


def replace_captions_error_message(stats: dict[str, int]) -> str | None:
    if count_stats(stats, "pattern_error"):
        return (
            "Stopped: the search pattern took too long to evaluate. "
            "Simplify it and run the job again."
        )
    read_errors = count_stats(stats, "read_error")
    error_count = count_stats(stats, "read_error", "write_error", "busy")
    if error_count == 0:
        return None

    if read_errors == error_count:
        return plural_message(
            read_errors,
            "Could not read the caption for 1 file. It was left unchanged.",
            "Could not read captions for {n} files. They were left unchanged.",
        )
    return plural_message(
        error_count,
        "Failed to edit the caption for 1 file.",
        "Failed to edit captions for {n} files.",
    )


OUTCOME_RULES = DEFAULT_OUTCOME_RULES

_NON_MEDIA_TYPES = frozenset({"audio", "model"})

_REPLACE_OUTCOMES: tuple[PlanOutcome, ...] = (
    PlanOutcome(key="write", tone="run", label="Caption changes", active=True),
    PlanOutcome(key="keep", tone="dim", label="No match"),
)


def _plan_replacer(
    settings: ReplaceCaptionsRunSettings,
) -> tuple[CaptionReplacer | None, str | None]:
    if settings.mode == "replace" and not settings.search:
        return None, "Enter something to search for."
    if settings.mode != "replace" and not settings.replacement.strip():
        return None, "Enter the text to add."
    try:
        replacer = build_caption_replacer(
            mode=settings.mode,
            search=settings.search,
            replacement=settings.replacement,
            use_regex=settings.use_regex,
            case_sensitive=settings.case_sensitive,
        )
    except ValueError as exc:
        return None, str(exc)
    return replacer, None


def plan_replace_captions(
    ctx: PlanContext, scope: Scope, settings: ReplaceCaptionsRunSettings
) -> OperationPlan:
    """Evaluate caption replacements once per unique stem under the preview time budget."""
    replacer, problem = _plan_replacer(settings)
    items = ctx.folder_view.files(scope)
    matched_stems: set[str] = set()

    if replacer is not None:
        stems = {
            stem_key_for_name(item.name)
            for item in items
            if item.media_type not in _NON_MEDIA_TYPES
        }
        captions = read_folder_captions(scope.folder, stems, normalized=True)
        deadline = monotonic() + PREVIEW_BUDGET_SECONDS
        for stem_key, read in captions.items():
            if monotonic() > deadline:
                problem = (
                    "The preview took too long to evaluate. Simplify the pattern and try again."
                )
                matched_stems.clear()
                break
            if read.status != "text" or read.text is None:
                continue
            try:
                edited = replacer(read.text)
            except (PatternTooSlowError, ValueError) as exc:
                problem = str(exc)
                matched_stems.clear()
                break
            if edited is not None:
                matched_stems.add(stem_key)

    def classify(item: FolderFile) -> str:
        return "write" if stem_key_for_name(item.name) in matched_stems else "keep"

    return build_plan(items, _REPLACE_OUTCOMES, classify, problem=problem, shared_stem=True)


def sample_replace_captions(
    _ctx: RunContext, scope: Scope, settings: ReplaceCaptionsRunSettings
) -> ReplaceCaptionsPreviewResponse:
    try:
        preview = preview_caption_replacements(
            scope.folder,
            mode=settings.mode,
            search=settings.search,
            replacement=settings.replacement,
            use_regex=settings.use_regex,
            case_sensitive=settings.case_sensitive,
            selected_paths=scope.files,
        )
    except ValueError as exc:
        return ReplaceCaptionsPreviewResponse(folder=str(scope.folder), error=str(exc))
    return ReplaceCaptionsPreviewResponse.model_validate(preview)


def _prepare_replace_captions(
    _ctx: RunContext, scope: Scope, settings: ReplaceCaptionsRunSettings
) -> CaptionReplacer:
    return validate_replace_captions_folder(
        scope.folder,
        mode=settings.mode,
        search=settings.search,
        replacement=settings.replacement,
        use_regex=settings.use_regex,
        case_sensitive=settings.case_sensitive,
    )


def _run_replace_captions(
    ctx: RunContext,
    scope: Scope,
    settings: ReplaceCaptionsRunSettings,
    _prepared: object,
) -> RunResult:
    assert ctx.changes is not None
    raw = run_replace_captions_job(
        scope.folder,
        mode=settings.mode,
        search=settings.search,
        replacement=settings.replacement,
        use_regex=settings.use_regex,
        case_sensitive=settings.case_sensitive,
        backup=settings.backup,
        on_progress=ctx.on_progress,
        should_cancel=ctx.should_cancel,
        selected_paths=scope.files,
        journal=caption_undo_journal(ctx),
        changes=ctx.changes,
    )
    return caption_result(raw)


REPLACE_CAPTIONS_OPERATION: Operation[ReplaceCaptionsRunSettings] = Operation(
    id="replace_captions",
    label="Find & replace",
    settings=ReplaceCaptionsRunSettings,
    plan=plan_replace_captions,
    prepare=_prepare_replace_captions,
    run=_run_replace_captions,
    verdict=caption_verdict("replace_captions", replace_captions_error_message, OUTCOME_RULES),
    sample=sample_replace_captions,
    sample_response=ReplaceCaptionsPreviewResponse,
    sample_mode="preview",
    memory=caption_memory("replace_captions", ReplaceCaptionsJobSettings),
    step_settings=ReplaceCaptionsRunSettings,
    undo=undo_caption_writes,
    undo_kind="undo",
    outcome_rules=OUTCOME_RULES,
    thread_prefix="replace-captions",
)
