"""Shared batch execution, planning, verdict, and settings helpers for caption operations."""

from __future__ import annotations

from collections.abc import Callable, Generator
from contextlib import ExitStack, contextmanager
from dataclasses import replace
from pathlib import Path

from pydantic import BaseModel

from dataforge.engine.operation import (
    PlanContext,
    RunContext,
    RunResult,
    RunStats,
    Scope,
    SettingsMemory,
    Verdict,
)
from dataforge.engine.outcome import OutcomeRules, finished_cleanly, warning_message
from dataforge.engine.runner import FileOutcome, ProgressCallback, ShouldCancel, run_media_job
from dataforge.modules.captions.files import (
    CaptionJournal,
    CaptionTarget,
    CaptionUndo,
    caption_targets,
)
from dataforge.modules.captions.operation_settings import SETTINGS_STORES
from dataforge.modules.captions.undo import undo_record
from dataforge.platform.model_server.served_model import observe_thinking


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


def vision_plan_problem(ctx: PlanContext, scope: Scope) -> str | None:
    """Return the vision server blocker for planning, unless running as a workflow step."""
    if scope.as_step:
        return None
    if ctx.services.vision == "ready":
        return None
    if ctx.services.vision == "checking":
        return "Checking the vision server..."
    return "Vision server is not reachable."


def caption_result(raw: dict[str, object]) -> RunResult:
    """Convert a ``run_media_job`` / ``run_caption_job`` dict into a :class:`RunResult`."""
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


def caption_verdict(
    op_id: str,
    error_message: Callable[[RunStats], str | None],
    rules: OutcomeRules,
) -> Callable[[RunStats, bool], Verdict]:
    """Build ``Operation.verdict`` from a caption job's error message helper and outcome rules."""
    rule_map: dict[str, OutcomeRules] = {op_id: rules}

    def verdict(stats: RunStats, _generates: bool) -> Verdict:
        error = error_message(stats)
        if error is not None:
            return Verdict(status="failed", error=error, lets_next_start=False)
        clean = finished_cleanly(op_id, "completed", stats, rules=rule_map)
        warning = warning_message(op_id, "completed", stats, rules=rule_map)
        return Verdict(status="completed", warning=warning, lets_next_start=clean)

    return verdict


def caption_memory[S: BaseModel, M: BaseModel](
    op_id: str, response_model: type[M]
) -> SettingsMemory[S]:
    """Build ``SettingsMemory`` backed by ``SETTINGS_STORES[op_id]``, keeping remembered fields."""
    fields = set(response_model.model_fields)

    def load(folder_key: str) -> BaseModel:
        return SETTINGS_STORES[op_id].get(folder_key)

    def save(folder_key: str, settings: S) -> None:
        remembered = response_model.model_validate(settings.model_dump(include=fields))
        SETTINGS_STORES[op_id].save(folder_key, remembered)

    return SettingsMemory(
        response=response_model,
        load=load,
        save=save,
        folder_keys=lambda: SETTINGS_STORES[op_id].folder_keys(),
        forget_folders=lambda: SETTINGS_STORES[op_id].forget_folders(),
    )


def caption_undo_journal(ctx: RunContext) -> CaptionJournal:
    """Adapt ``ctx.undo_journal`` into a :data:`CaptionJournal` callback."""

    def record_undo(item: CaptionUndo) -> None:
        ctx.undo_journal(undo_record(item))

    return record_undo


@contextmanager
def caption_run_context(ctx: RunContext, *, thinking: bool = False) -> Generator[None]:
    """Wire ``ctx.thinking_recorder`` for one native caption run."""
    with ExitStack() as stack:
        if thinking:
            stack.enter_context(observe_thinking(ctx.thinking_recorder))
        yield
