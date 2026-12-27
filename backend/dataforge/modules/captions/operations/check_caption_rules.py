from __future__ import annotations

from pathlib import Path

from dataforge.assets.constants import MEDIA_EXTENSIONS
from dataforge.engine.messages import count_stats, plural_message
from dataforge.engine.outcome import DEFAULT_OUTCOME_RULES
from dataforge.engine.runner import FileOutcome, ProgressCallback, ShouldCancel, run_media_job
from dataforge.engine.scope import filter_media_list, list_folder_media, require_folder
from dataforge.modules.captions.files import (
    CAPTION_READ_ERROR,
    NO_CAPTION_STATUS,
    load_reference_caption,
    save_issue_findings,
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
            save_issue_findings(media_path, "rules", findings, revision=revision)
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
