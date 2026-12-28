"""Isolated direct runs executed outside the folder queue and SQLite job history."""

from __future__ import annotations

import os
import threading
import uuid
from collections import OrderedDict
from collections.abc import Callable
from contextlib import nullcontext
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from pydantic import BaseModel

from dataforge.assets.changes import Changes
from dataforge.assets.claims import ClaimRegistry
from dataforge.assets.media_cache import MediaCache
from dataforge.engine.folder_view import ScanFolderView
from dataforge.engine.model import ACTIVE_STATUSES, DirectLimitError, copy_run, utc_now
from dataforge.engine.operation import (
    DirectLimits,
    Operation,
    Run,
    RunContext,
    RunResult,
    Scope,
)
from dataforge.engine.resources import ResourcePool
from dataforge.engine.runner import ProgressCallback
from dataforge.platform.comfy.execution import ComfyGate
from dataforge.platform.compute import ComputeExecutor
from dataforge.platform.db import Database
from dataforge.platform.events import EventHub
from dataforge.platform.files.paths import resolve_path
from dataforge.platform.files.trash import TrashService
from dataforge.platform.revisions import RevisionCounter
from dataforge.platform.settings import SettingsStore

#: Caps finished runs kept solely so an in-flight ``wait(run_id)`` never misses a trimmed run.
_MAX_EVICTED_AWAITABLE = 512


def _noop_undo(_record: dict[str, object]) -> None:
    return None


def _noop_thinking(_thinking: str) -> None:
    return None


def _no_active_runs() -> list[Run]:
    return []


def _noop_details(_details: BaseModel) -> None:
    return None


@dataclass(frozen=True)
class DirectPrepared:
    """Optional ``Operation.prepare`` wrapper that seeds initial ``Run.details``."""

    payload: object
    details: BaseModel


@dataclass
class DirectRunContext(RunContext):
    """``RunContext`` specialization used by :class:`DirectRunRegistry`."""

    active_runs: Callable[[], list[Run]] = field(default=_no_active_runs)
    update_details: Callable[[BaseModel], None] = field(default=_noop_details)


@dataclass
class _DirectRunState:
    run: Run
    operation: Operation[Any]
    limits: DirectLimits
    target_key: str
    cancel_event: threading.Event
    done_event: threading.Event
    result: RunResult | None = None
    exception: BaseException | None = None
    awaited: bool = False


class DirectRunRegistry:
    """Tracks direct runs (exports, generative fills, etc.) with per-op/per-target limits."""

    def __init__(
        self,
        resources: ResourcePool,
        *,
        changes: Changes,
        compute: ComputeExecutor,
        settings: SettingsStore,
        revisions: RevisionCounter,
        events: EventHub | None = None,
        claims: ClaimRegistry | None = None,
        db: Database | None = None,
        comfy_gate: ComfyGate | None = None,
        trash: TrashService | None = None,
        media_cache: MediaCache | None = None,
    ) -> None:
        self._resources = resources
        self._changes = changes
        self._compute = compute
        self._settings = settings
        self._revisions = revisions
        self._events = events
        self._claims = claims
        self._db = db
        self._comfy_gate = comfy_gate
        self._trash = trash
        self._media_cache = media_cache
        #: Serializes ``start()`` prepare-and-register so filename/limit checks are atomic;
        #: lock order is strictly ``_start_lock`` -> ``_lock``.
        self._start_lock = threading.Lock()
        self._lock = threading.Lock()
        self._runs: OrderedDict[str, _DirectRunState] = OrderedDict()
        #: Finished unawaited runs trimmed from ``_runs`` so ``wait(run_id)`` never raises KeyError.
        self._evicted_for_wait: OrderedDict[str, _DirectRunState] = OrderedDict()

    def _active_runs(self, operation_id: str) -> list[Run]:
        with self._lock:
            return [
                copy_run(state.run)
                for state in self._runs.values()
                if state.run.operation == operation_id and state.run.status in ACTIVE_STATUSES
            ]

    def _make_context(
        self,
        *,
        run_id: str,
        cancel_event: threading.Event,
        on_progress: ProgressCallback | None,
        folder: Path,
        tab: str | None,
        operation_id: str,
        update_details: Callable[[BaseModel], None] = _noop_details,
    ) -> DirectRunContext:
        return DirectRunContext(
            run_id=run_id,
            changes=self._changes,
            compute=self._compute,
            settings=self._settings.effective(),
            should_cancel=cancel_event.is_set,
            on_progress=on_progress,
            slot=lambda resource: self._resources.acquire(resource, cancel_event),
            undo_journal=_noop_undo,
            thinking_recorder=_noop_thinking,
            tab=tab,
            folder_view=ScanFolderView(folder),
            events=self._events,
            claims=self._claims,
            db=self._db,
            revisions=self._revisions,
            comfy_gate=self._comfy_gate,
            trash=self._trash,
            media_cache=self._media_cache,
            active_runs=lambda: self._active_runs(operation_id),
            update_details=update_details,
        )

    def _start_state(
        self,
        op: Operation[Any],
        target: Path,
        settings: BaseModel,
        *,
        tab: str | None = None,
    ) -> tuple[Run, _DirectRunState]:
        limits = op.direct or DirectLimits()
        resolved_target = resolve_path(target.expanduser())
        target_key = os.path.normcase(str(resolved_target))
        folder = resolved_target if resolved_target.is_dir() else resolved_target.parent
        scope = Scope(
            folder=folder,
            files=None if resolved_target.is_dir() else [resolved_target],
        )
        validated = op.settings.model_validate(settings.model_dump())

        with self._start_lock:
            with self._lock:
                self._enforce_limits_unlocked(op.id, target_key, limits)

            run_id = uuid.uuid4().hex
            cancel_event = threading.Event()
            done_event = threading.Event()
            prep_ctx = self._make_context(
                run_id=run_id,
                cancel_event=cancel_event,
                on_progress=None,
                folder=folder,
                tab=tab,
                operation_id=op.id,
            )
            raw_prepared = (
                op.prepare(prep_ctx, scope, validated) if op.prepare is not None else None
            )
            if isinstance(raw_prepared, DirectPrepared):
                prepared: object = raw_prepared.payload
                initial_details: BaseModel | None = raw_prepared.details
            else:
                prepared = raw_prepared
                initial_details = None

            run = Run(
                id=run_id,
                operation=op.id,
                folder=str(folder),
                target=str(resolved_target),
                status="queued",
                revision=self._revisions.next(),
                details=initial_details,
                tab=tab,
                direct=True,
            )
            state = _DirectRunState(
                run=run,
                operation=op,
                limits=limits,
                target_key=target_key,
                cancel_event=cancel_event,
                done_event=done_event,
            )

            with self._lock:
                self._enforce_limits_unlocked(op.id, target_key, limits)
                self._runs[run_id] = state
                snapshot = copy_run(run)

        prefix = op.thread_prefix or op.id.replace("_", "-")
        thread = threading.Thread(
            target=lambda: self._execute(state, scope, validated, prepared, limits),
            name=f"direct-{prefix}-{run_id[:8]}",
            daemon=True,
        )
        thread.start()
        return snapshot, state

    def start(
        self,
        op: Operation[Any],
        target: Path,
        settings: BaseModel,
        *,
        tab: str | None = None,
    ) -> Run:
        """Start an isolated direct run after synchronous ``prepare`` and limit checks."""
        snapshot, _state = self._start_state(op, target, settings, tab=tab)
        return snapshot

    def _wait_state(
        self, state: _DirectRunState, run_id: str, *, timeout: float | None = None
    ) -> RunResult:
        if not state.done_event.wait(timeout):
            raise TimeoutError(f"Direct run {run_id} did not finish in time")
        with self._lock:
            state.awaited = True
            self._evicted_for_wait.pop(run_id, None)
        if state.exception is not None:
            raise state.exception
        return state.result if state.result is not None else RunResult()

    def run_and_wait(
        self,
        op: Operation[Any],
        target: Path,
        settings: BaseModel,
        *,
        tab: str | None = None,
        timeout: float | None = None,
    ) -> RunResult:
        """Start a direct run and wait atomically, immune to remembered-limit eviction."""
        snapshot, state = self._start_state(op, target, settings, tab=tab)
        return self._wait_state(state, snapshot.id, timeout=timeout)

    def wait(self, run_id: str, *, timeout: float | None = None) -> RunResult:
        """Block until ``run_id`` completes; re-raises its original exception on failure."""
        with self._lock:
            state = self._runs.get(run_id) or self._evicted_for_wait.get(run_id)
        if state is None:
            raise KeyError(f"Unknown direct run: {run_id}")
        return self._wait_state(state, run_id, timeout=timeout)

    def list_runs(self, operation_id: str, folder: Path | str | None = None) -> list[Run]:
        """List active and remembered direct runs for ``operation_id``, newest first."""
        normalized_folder = (
            os.path.normcase(str(resolve_path(Path(folder).expanduser())))
            if folder is not None
            else None
        )
        with self._lock:
            return [
                copy_run(state.run)
                for state in reversed(self._runs.values())
                if state.run.operation == operation_id
                and (
                    normalized_folder is None
                    or os.path.normcase(state.run.folder) == normalized_folder
                )
            ]

    def get(self, run_id: str) -> Run | None:
        with self._lock:
            state = self._runs.get(run_id)
            return copy_run(state.run) if state is not None else None

    def cancel(self, run_id: str) -> Run | None:
        with self._lock:
            state = self._runs.get(run_id)
            if state is None:
                return None
            self._cancel_state_unlocked(state)
            return copy_run(state.run)

    def cancel_target(
        self,
        target: str | Path,
        *,
        operation_id: str | None = None,
    ) -> int:
        """Cancel all active or slot-waiting direct runs targeting ``target``."""
        target_key = os.path.normcase(str(resolve_path(Path(target).expanduser())))
        with self._lock:
            matches = [
                state
                for state in list(self._runs.values())
                if state.target_key == target_key
                and state.run.status in ACTIVE_STATUSES
                and (operation_id is None or state.run.operation == operation_id)
            ]
            for state in matches:
                self._cancel_state_unlocked(state)
            return len(matches)

    def _cancel_state_unlocked(self, state: _DirectRunState) -> None:
        state.cancel_event.set()
        if state.run.status == "queued":
            state.run.status = "cancelled"
            state.run.finished_at = state.run.finished_at or utc_now()
            state.run.revision = self._revisions.next()
            self._trim_remembered_unlocked(state.run.operation, state.limits.remembered)

    def clear(self) -> None:
        """Cancel any active direct runs and drop remembered entries (used by tests)."""
        with self._lock:
            for state in self._runs.values():
                if state.run.status in ACTIVE_STATUSES:
                    state.cancel_event.set()
            self._runs.clear()
            self._evicted_for_wait.clear()

    def _enforce_limits_unlocked(
        self, operation_id: str, target_key: str, limits: DirectLimits
    ) -> None:
        active_same_op = [
            state
            for state in self._runs.values()
            if state.run.operation == operation_id and state.run.status in ACTIVE_STATUSES
        ]
        if limits.per_target is not None:
            on_target = sum(1 for state in active_same_op if state.target_key == target_key)
            if on_target >= limits.per_target:
                raise DirectLimitError("An operation is already in progress for this file")
        if limits.active is not None and len(active_same_op) >= limits.active:
            raise DirectLimitError(
                f"At most {limits.active} {operation_id} runs may be active at once"
            )

    def _trim_remembered_unlocked(self, operation_id: str, limit: int) -> None:
        finished_ids = [
            run_id
            for run_id, state in self._runs.items()
            if state.run.operation == operation_id and state.run.status not in ACTIVE_STATUSES
        ]
        excess = len(finished_ids) - max(0, limit)
        if excess <= 0:
            return
        for run_id in finished_ids[:excess]:
            state = self._runs.pop(run_id, None)
            if state is not None and not state.awaited:
                self._evicted_for_wait[run_id] = state
                self._evicted_for_wait.move_to_end(run_id)
                while len(self._evicted_for_wait) > _MAX_EVICTED_AWAITABLE:
                    self._evicted_for_wait.popitem(last=False)

    def _execute(
        self,
        state: _DirectRunState,
        scope: Scope,
        settings: BaseModel,
        prepared: object,
        limits: DirectLimits,
    ) -> None:
        op = state.operation
        cancel_event = state.cancel_event
        slot = (
            self._resources.acquire(op.slot, cancel_event) if op.slot is not None else nullcontext()
        )
        try:
            with slot:
                with self._lock:
                    if cancel_event.is_set():
                        if state.run.status != "cancelled":
                            state.run.status = "cancelled"
                            state.run.finished_at = state.run.finished_at or utc_now()
                            state.run.revision = self._revisions.next()
                            self._trim_remembered_unlocked(op.id, limits.remembered)
                        return
                    state.run.status = "running"
                    state.run.started_at = state.run.started_at or utc_now()
                    state.run.revision = self._revisions.next()

                def on_progress(
                    current_file: str,
                    current_name: str,
                    processed: int,
                    total: int,
                    stats: dict[str, int],
                ) -> None:
                    with self._lock:
                        state.run.current_file = current_file
                        state.run.current_name = current_name
                        state.run.processed = processed
                        state.run.total = total
                        state.run.stats = dict(stats)
                        state.run.revision = self._revisions.next()

                def update_details(details: BaseModel) -> None:
                    with self._lock:
                        state.run.details = details
                        state.run.revision = self._revisions.next()

                ctx = self._make_context(
                    run_id=state.run.id,
                    cancel_event=cancel_event,
                    on_progress=on_progress,
                    folder=scope.folder,
                    tab=state.run.tab,
                    operation_id=op.id,
                    update_details=update_details,
                )
                try:
                    result = op.run(ctx, scope, settings, prepared)
                except BaseException as exc:
                    state.exception = exc
                    with self._lock:
                        state.run.status = "cancelled" if cancel_event.is_set() else "failed"
                        state.run.error = (
                            None if cancel_event.is_set() else (str(exc) or exc.__class__.__name__)
                        )
                        state.run.finished_at = utc_now()
                        state.run.revision = self._revisions.next()
                        self._trim_remembered_unlocked(op.id, limits.remembered)
                    return

                state.result = result
                with self._lock:
                    state.run.total = result.total
                    state.run.processed = result.processed
                    state.run.stats = dict(result.stats)
                    state.run.results = list(result.results)
                    state.run.details = result.details
                    state.run.current_file = None
                    state.run.current_name = None
                    state.run.finished_at = utc_now()
                    if cancel_event.is_set():
                        state.run.status = "cancelled"
                        state.run.error = None
                    else:
                        verdict = op.verdict(result.stats, False)
                        state.run.status = verdict.status
                        state.run.error = verdict.error
                        state.run.warning = verdict.warning
                    state.run.revision = self._revisions.next()
                    self._trim_remembered_unlocked(op.id, limits.remembered)
        finally:
            state.done_event.set()
