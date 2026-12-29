from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

from dataforge.assets.claims import ClaimActivity, ClaimRegistry, MediaBusyError

ProgressCallback = Callable[[str, str, int, int, dict[str, int]], None]


@dataclass(frozen=True, slots=True)
class StepSnapshot:
    """Live step progress for the active item of a running job."""

    step: int | None
    steps: int | None
    seconds_per_step: float | None
    updated_at: str | None
    remaining_seconds: float | None = None
    item_seconds: float | None = None


StepCallback = Callable[[StepSnapshot], None]
ShouldCancel = Callable[[], bool]

CANCELLED = "cancelled"

#: Counted as a failure so "Retry failed" picks it up.
BUSY = "busy"


@dataclass(frozen=True)
class FileOutcome:
    status: str
    stats: dict[str, int] = field(default_factory=dict)
    fields: dict[str, object] = field(default_factory=dict)
    stop: bool = False

    @classmethod
    def counted(cls, status: str, message: object = None, **fields: object) -> FileOutcome:
        """``message`` is kept only when non-empty."""
        if message:
            fields["message"] = str(message)
        return cls(status=status, stats={status: 1}, fields=fields)

    @classmethod
    def cancelled(cls) -> FileOutcome:
        return cls(status=CANCELLED, stats={CANCELLED: 1}, stop=True)


ProcessFile = Callable[[Path], FileOutcome]


def run_media_job(
    folder: Path,
    media_files: list[Path],
    *,
    stats: dict[str, int],
    process: ProcessFile,
    on_progress: ProgressCallback | None = None,
    should_cancel: ShouldCancel | None = None,
    processed_stat_keys: tuple[str, ...] | None = None,
    claim_activity: ClaimActivity | None = None,
    claims: ClaimRegistry,
) -> dict[str, object]:
    """Run ``process`` over ``media_files``; a file another operation holds is reported ``busy``."""
    file_results: list[dict[str, object]] = []
    total = len(media_files)

    for index, media_path in enumerate(media_files, start=1):
        if should_cancel and should_cancel():
            stats[CANCELLED] = total - index + 1
            break

        if on_progress:
            on_progress(str(media_path), media_path.name, index - 1, total, dict(stats))

        outcome = _process_claimed(media_path, process, claim_activity, claims)

        for key, delta in outcome.stats.items():
            stats[key] = stats.get(key, 0) + delta

        file_results.append(
            {
                "path": str(media_path),
                "name": media_path.name,
                "status": outcome.status,
                **outcome.fields,
            }
        )

        if on_progress:
            on_progress(str(media_path), media_path.name, index, total, dict(stats))

        if outcome.stop:
            if outcome.status == CANCELLED:
                stats[CANCELLED] = stats.get(CANCELLED, 0) + total - index
            break

    if processed_stat_keys is None:
        processed = len(file_results)
    else:
        processed = sum(stats.get(key, 0) for key in processed_stat_keys)

    return {
        "folder": str(folder),
        "total": stats["total"],
        "processed": processed,
        "stats": stats,
        "results": file_results,
    }


def _process_claimed(
    media_path: Path,
    process: ProcessFile,
    activity: ClaimActivity | None,
    claims: ClaimRegistry,
) -> FileOutcome:
    try:
        if activity is None:
            return process(media_path)
        with claims.claim([media_path], activity):
            return process(media_path)
    except MediaBusyError as exc:
        return FileOutcome.counted(BUSY, exc)
