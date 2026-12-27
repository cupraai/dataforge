from __future__ import annotations

from collections.abc import Callable
from dataclasses import replace
from pathlib import Path

from dataforge.engine.runner import FileOutcome, ProgressCallback, ShouldCancel, run_media_job
from dataforge.modules.captions.files import CaptionTarget, caption_targets


def run_caption_job(
    folder: Path,
    media_files: list[Path],
    *,
    stats: dict[str, int],
    process: Callable[[CaptionTarget], FileOutcome],
    on_progress: ProgressCallback | None = None,
    should_cancel: ShouldCancel | None = None,
    processed_stat_keys: tuple[str, ...] | None = None,
) -> dict[str, object]:
    """:func:`run_media_job` once per caption, since same-stem media share one."""
    targets = {target.primary: target for target in caption_targets(media_files)}
    stats["total"] = len(targets)

    def process_primary(primary: Path) -> FileOutcome:
        target = targets[primary]
        outcome = process(target)
        if not target.shared_with:
            return outcome
        return replace(outcome, fields={**outcome.fields, "shared_with": target.shared_with})

    return run_media_job(
        folder,
        list(targets),
        stats=stats,
        process=process_primary,
        on_progress=on_progress,
        should_cancel=should_cancel,
        processed_stat_keys=processed_stat_keys,
    )
