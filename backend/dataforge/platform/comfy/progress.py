"""ComfyUI's step counts while it runs a prompt."""

from __future__ import annotations

import json
import logging
import math
import threading
import time
from collections.abc import Callable, Generator, Iterable
from contextlib import contextmanager, suppress
from dataclasses import dataclass
from datetime import UTC, datetime
from urllib.parse import quote

from websockets.exceptions import WebSocketException
from websockets.sync.client import ClientConnection, connect

from dataforge.platform.comfy.sampling_plan import SamplingPlan
from dataforge.platform.comfy.settings import get_comfy_base_url
from dataforge.platform.settings import EffectiveSettings

logger = logging.getLogger(__name__)

_OPEN_TIMEOUT_SECONDS = 5.0
#: Wait briefly so ComfyUI registers the socket before submit_prompt starts sampling.
_READY_TIMEOUT_SECONDS = 1.0
#: How long a silent connection takes to notice that the prompt is done.
_POLL_SECONDS = 0.5
#: ComfyUI sends its preview images over the same connection.
_MAX_MESSAGE_BYTES = 32 * 1024 * 1024
#: Sampling steps arrive faster than anyone reads them.
DEFAULT_STEP_INTERVAL_SECONDS = 0.25


@dataclass(frozen=True, slots=True)
class StepProgress:
    """One throttled snapshot of ComfyUI's progress across a prompt's sampling passes."""

    #: Cumulative completed steps across all passes of the active item.
    step: int
    #: Total expected/observed steps across all passes of the active item.
    steps: int
    #: Measured seconds per step for the active pass (for smoothing inter-step countdowns).
    seconds_per_step: float | None
    #: UTC ISO timestamp of this snapshot.
    updated_at: str
    #: Estimated remaining sampling seconds across the active and upcoming passes.
    remaining_seconds: float | None = None
    #: Estimated total sampling seconds for one full item across all passes.
    item_seconds: float | None = None


@dataclass(slots=True)
class _PlannedPass:
    node_id: str
    expected_steps: int | None
    planned_steps: int | None
    remaining_runs: int = 1
    split_group: tuple[str, int] | None = None


class StepSession:
    """Remembers observed per-pass pace and step counts across items in one job run."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._pace: dict[str, float] = {}
        self._steps: dict[tuple[str, int | None], int] = {}
        self._observed_order: list[str] = []

    def record_pass(
        self,
        node_id: str | None,
        *,
        expected_steps: int | None,
        actual_steps: int,
        pace: float | None,
    ) -> None:
        if node_id is None:
            return
        with self._lock:
            if actual_steps > 0:
                self._steps[(node_id, expected_steps)] = actual_steps
                if node_id not in self._observed_order:
                    self._observed_order.append(node_id)
            if pace is not None and pace > 0:
                self._pace[node_id] = pace

    def pace_for(self, node_id: str | None) -> float | None:
        if node_id is None:
            return None
        with self._lock:
            return self._pace.get(node_id)

    def steps_for(self, node_id: str, expected_steps: int | None) -> int | None:
        with self._lock:
            observed = self._steps.get((node_id, expected_steps))
            return observed if observed is not None else expected_steps

    def fallback_passes(self) -> tuple[tuple[str, int], ...]:
        """Previously observed passes for workflows without a static sampling plan."""
        with self._lock:
            passes: list[tuple[str, int]] = []
            for node_id in self._observed_order:
                steps = self._steps.get((node_id, None))
                if steps is not None and steps > 0:
                    passes.append((node_id, steps))
            return tuple(passes)


def _finite_number(value: object) -> bool:
    return isinstance(value, int | float) and not isinstance(value, bool) and math.isfinite(value)


def _node_id_of(value: object) -> str | None:
    if isinstance(value, str | int) and not isinstance(value, bool) and str(value):
        return str(value)
    return None


def _parse_message(
    message: str | bytes,
) -> (
    tuple[str, str | None] | tuple[str, list[str]] | tuple[str, tuple[int, int, str | None]] | None
):
    if isinstance(message, bytes):
        return None
    try:
        payload = json.loads(message)
    except ValueError, RecursionError:
        return None
    if not isinstance(payload, dict):
        return None
    kind = payload.get("type")
    data = payload.get("data")
    if not isinstance(data, dict):
        return None

    if kind == "executing":
        return "executing", _node_id_of(data.get("node"))

    if kind == "execution_cached":
        raw_nodes = data.get("nodes")
        if not isinstance(raw_nodes, list):
            return None
        cached = [node_id for item in raw_nodes if (node_id := _node_id_of(item)) is not None]
        return ("cached", cached) if cached else None

    if kind == "progress":
        step, steps = data.get("value"), data.get("max")
        if not (_finite_number(step) and _finite_number(steps) and steps > 0):
            return None
        total = int(steps)
        current = max(0, min(int(step), total))
        return "progress", (current, total, _node_id_of(data.get("node")))

    return None


class StepMeter:
    """Tracks cumulative steps and per-pass pace across one ComfyUI prompt's passes."""

    def __init__(
        self,
        *,
        min_interval: float = DEFAULT_STEP_INTERVAL_SECONDS,
        plan: SamplingPlan | None = None,
        session: StepSession | None = None,
    ) -> None:
        self.min_interval = min_interval
        self._plan = plan
        self._session = session
        self._cached_nodes: set[str] = set()
        self._remaining_passes: list[_PlannedPass] = self._initial_passes(plan, session)

        self._completed_steps = 0
        self._completed_seconds = 0.0
        self._completed_unmeasured_steps = 0
        self._last_pass_pace: float | None = None

        self._active_node: str | None = None
        self._active_canonical: str | None = None
        self._active_expected: int | None = None
        self._active_max: int | None = None
        self._active_first_step: int | None = None
        self._active_first_at = 0.0
        self._active_last_step: int | None = None
        self._active_pace: float | None = None
        self._active_had_live_pace = False
        self._last_emitted_at = 0.0
        self._finished = False

    @staticmethod
    def _initial_passes(
        plan: SamplingPlan | None, session: StepSession | None
    ) -> list[_PlannedPass]:
        if plan is not None and plan.passes:
            return [
                _PlannedPass(
                    node_id=entry.node_id,
                    expected_steps=entry.expected_steps,
                    planned_steps=(
                        session.steps_for(entry.node_id, entry.expected_steps)
                        if session is not None
                        else entry.expected_steps
                    ),
                    remaining_runs=entry.runs,
                    split_group=entry.split_group,
                )
                for entry in plan.passes
            ]
        if session is not None:
            return [
                _PlannedPass(node_id=node_id, expected_steps=None, planned_steps=steps)
                for node_id, steps in session.fallback_passes()
            ]
        return []

    def mark_cached(self, node_ids: Iterable[str]) -> None:
        """Drop passes ComfyUI reported in ``execution_cached`` from the remaining plan."""
        cached = {str(node_id) for node_id in node_ids if node_id}
        if not cached:
            return
        self._cached_nodes.update(cached)
        self._remaining_passes = [
            entry for entry in self._remaining_passes if entry.node_id not in self._cached_nodes
        ]

    def _canonical_node(self, node: str | None) -> str | None:
        if node is None or self._plan is None:
            return node
        if node in self._plan.sampler_ids or node in self._plan.prompt_nodes:
            return node
        for sep in (":", "."):
            head = node
            while sep in head:
                head = head.rsplit(sep, 1)[0]
                if head in self._plan.sampler_ids:
                    return head
        return node

    def _session_pace(self, node_id: str | None) -> float | None:
        return self._session.pace_for(node_id) if self._session is not None else None

    def _effective_active_pace(self) -> float | None:
        if self._active_pace is not None:
            return self._active_pace
        prior = self._session_pace(self._active_canonical)
        if prior is not None:
            return prior
        return self._last_pass_pace

    def _claim_planned_pass(self, canonical_node: str | None, actual_steps: int) -> int | None:
        matched: _PlannedPass | None = None
        if canonical_node is not None:
            matched = next(
                (entry for entry in self._remaining_passes if entry.node_id == canonical_node),
                None,
            )
        elif self._remaining_passes:
            matched = self._remaining_passes[0]
        if matched is None:
            return None

        matched.remaining_runs -= 1
        if matched.remaining_runs <= 0:
            self._remaining_passes.remove(matched)

        if matched.split_group is not None:
            group_id, group_total = matched.split_group
            reconciled = max(0, group_total - actual_steps)
            updated: list[_PlannedPass] = []
            for entry in self._remaining_passes:
                if entry.split_group is not None and entry.split_group[0] == group_id:
                    entry.planned_steps = reconciled
                    if reconciled == 0:
                        continue
                updated.append(entry)
            self._remaining_passes = updated

        return matched.expected_steps

    def _commit_active(self) -> None:
        if self._active_max is None:
            return
        pace = self._effective_active_pace()
        self._completed_steps += self._active_max
        if pace is not None:
            self._completed_seconds += self._active_max * pace
            self._last_pass_pace = pace
        else:
            self._completed_unmeasured_steps += self._active_max

        if self._session is not None:
            self._session.record_pass(
                self._active_canonical,
                expected_steps=self._active_expected,
                actual_steps=self._active_max,
                pace=self._active_pace,
            )

        self._active_node = None
        self._active_canonical = None
        self._active_expected = None
        self._active_max = None
        self._active_first_step = None
        self._active_first_at = 0.0
        self._active_last_step = None
        self._active_pace = None
        self._active_had_live_pace = False

    def finish(self) -> None:
        """Flush the final pass into ``StepSession`` when the prompt ends."""
        if self._finished:
            return
        self._finished = True
        self._commit_active()

    def record(
        self,
        step: int,
        steps: int,
        *,
        node: str | None = None,
        now: float | None = None,
        now_utc: str | None = None,
    ) -> StepProgress | None:
        if self._finished or steps <= 0:
            return None
        if self._plan is not None and not self._plan.accepts_node(node):
            return None

        current = max(0, min(step, steps))
        timestamp = time.monotonic() if now is None else now
        canonical = self._canonical_node(node)
        new_pass = (
            self._active_first_step is None
            or steps != self._active_max
            or (self._active_last_step is not None and current < self._active_last_step)
            or (node is not None and self._active_node is not None and node != self._active_node)
        )
        if not new_pass and self._active_last_step == current:
            return None

        if new_pass:
            self._commit_active()
            self._active_expected = self._claim_planned_pass(canonical, steps)
            self._active_node = node
            self._active_canonical = canonical
            self._active_max = steps
            self._active_first_step = current
            self._active_first_at = timestamp
            self._active_last_step = current
        else:
            if node is not None and self._active_node is None:
                self._active_node = node
                self._active_canonical = canonical
                if self._active_expected is None:
                    self._active_expected = self._claim_planned_pass(canonical, steps)
            self._active_last_step = current
            # ComfyUI emits step 1 after model load/warmup, so live pace starts from first step.
            if (
                self._active_first_step is not None
                and current > self._active_first_step
                and timestamp > self._active_first_at
            ):
                pace = round(
                    (timestamp - self._active_first_at) / (current - self._active_first_step),
                    4,
                )
                if pace > 0:
                    self._active_pace = pace

        total_step = self._completed_steps + current
        remaining_known_steps = 0
        unknown_remaining_runs = 0
        for entry in self._remaining_passes:
            if entry.planned_steps is not None:
                remaining_known_steps += entry.planned_steps * entry.remaining_runs
            else:
                unknown_remaining_runs += entry.remaining_runs

        # Reserve active pass steps per unknown upcoming pass so progress never hits 100% early.
        total_steps = (
            self._completed_steps + steps + remaining_known_steps + unknown_remaining_runs * steps
        )

        active_pace = self._effective_active_pace()
        seconds_per_step: float | None = None
        remaining_seconds: float | None = None
        item_seconds: float | None = None
        if unknown_remaining_runs == 0 and active_pace is not None:
            seconds_per_step = active_pace
            rem = (steps - current) * active_pace
            future_total = 0.0
            for entry in self._remaining_passes:
                assert entry.planned_steps is not None
                entry_pace = self._session_pace(entry.node_id) or active_pace
                future_total += entry.planned_steps * entry.remaining_runs * entry_pace
            remaining_seconds = max(0.0, round(rem + future_total, 4))
            completed_est = self._completed_seconds + self._completed_unmeasured_steps * active_pace
            projected_item = round(completed_est + steps * active_pace + future_total, 4)
            item_seconds = projected_item if projected_item > 0 else None

        first_live_pace = self._active_pace is not None and not self._active_had_live_pace
        pass_finished = current >= steps
        if (
            not new_pass
            and not first_live_pace
            and not pass_finished
            and timestamp - self._last_emitted_at < self.min_interval
        ):
            return None

        self._last_emitted_at = timestamp
        if self._active_pace is not None:
            self._active_had_live_pace = True
        updated_at = datetime.now(tz=UTC).isoformat() if now_utc is None else now_utc
        return StepProgress(
            step=total_step,
            steps=total_steps,
            seconds_per_step=seconds_per_step,
            updated_at=updated_at,
            remaining_seconds=remaining_seconds,
            item_seconds=item_seconds,
        )


def _resolve_progress_node(
    progress_node: str | None,
    executing_node: str | None,
    plan: SamplingPlan | None,
) -> str | None:
    if plan is not None:
        if progress_node is not None and progress_node in plan.prompt_nodes:
            return progress_node
        if executing_node is not None and executing_node in plan.prompt_nodes:
            return executing_node
    return progress_node or executing_node


@contextmanager
def _listen_progress(
    client_id: str,
    on_event: Callable[[int, int, str | None], None],
    *,
    settings: EffectiveSettings,
    plan: SamplingPlan | None = None,
    on_cached: Callable[[list[str]], None] | None = None,
    on_finish: Callable[[], None] | None = None,
) -> Generator[None]:
    base_url = get_comfy_base_url(settings).rstrip("/")
    url = f"ws{base_url.removeprefix('http')}/ws?clientId={quote(client_id, safe='')}"
    ready = threading.Event()
    ended = threading.Event()
    reporting = threading.Lock()
    active_socket: list[ClientConnection] = []

    def listen() -> None:
        executing_node: str | None = None
        try:
            with connect(
                url,
                open_timeout=_OPEN_TIMEOUT_SECONDS,
                close_timeout=1,
                max_size=_MAX_MESSAGE_BYTES,
                proxy=None,
            ) as socket:
                with reporting:
                    if ended.is_set():
                        return
                    active_socket.append(socket)
                ready.set()
                try:
                    while not ended.is_set():
                        try:
                            parsed = _parse_message(socket.recv(timeout=_POLL_SECONDS))
                        except TimeoutError:
                            continue
                        if parsed is None:
                            continue
                        kind, payload = parsed
                        if kind == "executing":
                            assert payload is None or isinstance(payload, str)
                            executing_node = payload
                            continue
                        if kind == "cached":
                            assert isinstance(payload, list)
                            with reporting:
                                if on_cached is not None and not ended.is_set():
                                    on_cached(payload)
                            continue
                        if kind == "progress":
                            assert isinstance(payload, tuple)
                            step, steps, progress_node = payload
                            node = _resolve_progress_node(progress_node, executing_node, plan)
                            with reporting:
                                if not ended.is_set():
                                    on_event(step, steps, node)
                finally:
                    with reporting:
                        active_socket.clear()
        except OSError, WebSocketException:
            logger.debug("No step counts from ComfyUI", exc_info=True)
        finally:
            ready.set()

    threading.Thread(target=listen, name="comfy-progress", daemon=True).start()
    ready.wait(timeout=_READY_TIMEOUT_SECONDS)
    try:
        yield
    finally:
        # Under the lock, so no step is reported once the block has ended.
        with reporting:
            ended.set()
            if on_finish is not None:
                on_finish()
            socket = active_socket[0] if active_socket else None
        if socket is not None:
            with suppress(OSError, WebSocketException):
                socket.close()


@contextmanager
def step_progress(
    client_id: str,
    on_step: Callable[[int, int], None],
    *,
    settings: EffectiveSettings,
    plan: SamplingPlan | None = None,
    session: StepSession | None = None,
) -> Generator[None]:
    """Reports cumulative steps of ``client_id``'s prompt while the block runs, from a thread.

    Only ComfyUI's WebSocket has them. Without a connection the block runs all the same.
    """
    meter = StepMeter(min_interval=0.0, plan=plan, session=session)

    def handle(step: int, steps: int, node: str | None) -> None:
        update = meter.record(step, steps, node=node)
        if update is not None:
            on_step(update.step, update.steps)

    with _listen_progress(
        client_id,
        handle,
        settings=settings,
        plan=plan,
        on_cached=meter.mark_cached,
        on_finish=meter.finish,
    ):
        yield


@contextmanager
def watch_step_progress(
    client_id: str,
    on_progress: Callable[[StepProgress], None],
    *,
    settings: EffectiveSettings,
    min_interval: float = DEFAULT_STEP_INTERVAL_SECONDS,
    plan: SamplingPlan | None = None,
    session: StepSession | None = None,
) -> Generator[None]:
    """Reports throttled cumulative step counts and pass-aware pace for ``client_id``'s prompts."""
    meter = StepMeter(min_interval=min_interval, plan=plan, session=session)

    def handle(step: int, steps: int, node: str | None) -> None:
        update = meter.record(step, steps, node=node)
        if update is not None:
            on_progress(update)

    with _listen_progress(
        client_id,
        handle,
        settings=settings,
        plan=plan,
        on_cached=meter.mark_cached,
        on_finish=meter.finish,
    ):
        yield
