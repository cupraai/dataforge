"""Spawned process pool for CPU-heavy Pillow, NumPy and OpenCV work.

Workers read files and return small picklable results (or write staged files). They never open
SQLite, acquire file claims, or publish events.
"""

from __future__ import annotations

import logging
import multiprocessing
import os
import pickle
import signal
import sys
import threading
import time
import weakref
from collections.abc import Callable, Generator
from contextlib import contextmanager, suppress
from multiprocessing.context import SpawnProcess
from typing import TYPE_CHECKING, Any, Protocol, Self

from dataforge.platform.context import (
    current_service,
    scoped_service_override,
    set_current_context,
    use_service,
)
from dataforge.platform.errors import DomainError, DomainErrorKind

if TYPE_CHECKING:
    if sys.platform == "win32":
        from multiprocessing.connection import PipeConnection as WorkerConnection
    else:
        from multiprocessing.connection import Connection as WorkerConnection

logger = logging.getLogger(__name__)

COMPUTE_MODE_ENV = "DATAFORGE_COMPUTE_MODE"
COMPUTE_WORKER_ENV = "DATAFORGE_COMPUTE_WORKER"

_TEST_RUNNERS = frozenset({"unittest", "pytest"})
_STARTUP_TIMEOUT_SECONDS = 30.0
_DEFAULT_SHUTDOWN_TIMEOUT_SECONDS = 5.0


class ComputeWorkerError(DomainError, RuntimeError):
    """A spawned compute worker died unexpectedly while handling one task."""

    kind: DomainErrorKind = "internal"


class ComputePoolClosedError(RuntimeError):
    """A task was submitted to a compute pool that is shutting down or closed."""


class ComputeExecutor(Protocol):
    """Minimal contract shared by :class:`ComputePool` and :class:`InlineComputePool`."""

    def run[**P, R](self, fn: Callable[P, R], /, *args: P.args, **kwargs: P.kwargs) -> R: ...

    def warm(self, count: int = 1, *, wait: bool = False) -> None: ...

    def shutdown(self, *, timeout: float = _DEFAULT_SHUTDOWN_TIMEOUT_SECONDS) -> None: ...

    def worker_pids(self) -> tuple[int, ...]: ...


class InlineComputePool:
    """In-process compute executor for unit tests and nested calls inside workers."""

    def run[**P, R](self, fn: Callable[P, R], /, *args: P.args, **kwargs: P.kwargs) -> R:
        return fn(*args, **kwargs)

    def warm(self, count: int = 1, *, wait: bool = False) -> None:
        del count, wait

    def shutdown(self, *, timeout: float = _DEFAULT_SHUTDOWN_TIMEOUT_SECONDS) -> None:
        del timeout

    def worker_pids(self) -> tuple[int, ...]:
        return ()

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *_exc: object) -> None:
        self.shutdown()


class _BlockedService:
    """Guard installed in compute workers so they cannot touch SQLite, claims, or events."""

    def __init__(self, name: str) -> None:
        self._name = name

    def __getattr__(self, attr: str) -> Any:
        raise RuntimeError(
            f"Compute workers must not access {self._name}.{attr}; "
            "read files and return small results instead"
        )


class _WorkerContext:
    """Minimal service context inside a spawned worker process."""

    db = _BlockedService("db")
    claims = _BlockedService("claims")
    events = _BlockedService("events")
    settings = _BlockedService("settings")
    engine = _BlockedService("engine")
    compute = InlineComputePool()


def in_compute_worker() -> bool:
    """True when running inside a spawned compute worker process."""
    return os.environ.get(COMPUTE_WORKER_ENV) == "1"


def _started_by_test_runner() -> bool:
    spec = getattr(sys.modules.get("__main__"), "__spec__", None)
    return spec is not None and spec.name.split(".")[0] in _TEST_RUNNERS


def default_worker_count() -> int:
    """Small default pool size: keeps memory modest while parallelising batch work."""
    return min(4, max(2, (os.cpu_count() or 2) // 2))


def _serialize_error(exc: BaseException, *, startup: bool = False) -> tuple[Any, ...]:
    """Verify round-trip pickling so custom exceptions with bad __reduce__ never break recv."""
    try:
        pickle.loads(pickle.dumps(exc))
    except Exception:
        tag = "startup_err_text" if startup else "err_text"
        return (tag, type(exc).__name__, str(exc))
    return ("startup_err" if startup else "err", exc)


def _worker_main(conn: WorkerConnection, warmup: Callable[[], None] | None) -> None:
    """Entry point for each spawned compute worker process."""
    os.environ[COMPUTE_WORKER_ENV] = "1"
    with suppress(ValueError, OSError):
        signal.signal(signal.SIGINT, signal.SIG_IGN)
    set_current_context(_WorkerContext())

    try:
        if warmup is not None:
            warmup()
    except BaseException as exc:
        with suppress(EOFError, BrokenPipeError, OSError):
            conn.send(_serialize_error(exc, startup=True))
        with suppress(OSError):
            conn.close()
        return

    try:
        conn.send(("ready", os.getpid()))
    except EOFError, BrokenPipeError, OSError:
        with suppress(OSError):
            conn.close()
        return

    try:
        while True:
            try:
                message = conn.recv()
            except EOFError, BrokenPipeError, OSError, KeyboardInterrupt:
                break
            if message is None:
                break

            fn, args, kwargs = message
            try:
                result = fn(*args, **kwargs)
            except BaseException as exc:
                try:
                    conn.send(_serialize_error(exc))
                except EOFError, BrokenPipeError, OSError:
                    break
                continue

            try:
                conn.send(("ok", result))
            except (pickle.PicklingError, TypeError) as exc:
                with suppress(EOFError, BrokenPipeError, OSError):
                    conn.send(("err_text", "PicklingError", f"Result is not picklable: {exc}"))
            except EOFError, BrokenPipeError, OSError:
                break
    finally:
        with suppress(OSError):
            conn.close()


class _WorkerSlot:
    """One live worker process and its exclusive parent pipe connection.

    All calls on ``process`` (``is_alive``, ``join``, ``terminate``, ``kill``, ``close``) are
    serialized by ``proc_lock`` so concurrent shutdown and worker cleanup can never race on
    Windows process handles. ``conn`` is owned solely by the thread holding the slot.
    """

    def __init__(self, slot_id: int) -> None:
        self.slot_id = slot_id
        self.proc_lock = threading.Lock()
        self.process: SpawnProcess | None = None
        self.conn: WorkerConnection | None = None
        self.exit_code: int | None = None


def _reap_process_locked(
    slot: _WorkerSlot,
    *,
    grace_seconds: float = 0.5,
    force_terminate: bool = False,
) -> int | None:
    """Stop and close ``slot.process``; caller must hold ``slot.proc_lock``."""
    process = slot.process
    if process is None:
        return slot.exit_code
    with suppress(ValueError, OSError):
        if force_terminate and process.is_alive():
            process.terminate()
        if process.is_alive() and grace_seconds > 0:
            process.join(timeout=grace_seconds)
        if process.is_alive():
            process.terminate()
            process.join(timeout=1.0)
        if process.is_alive():
            process.kill()
            process.join(timeout=2.0)
        slot.exit_code = process.exitcode
        process.close()
    slot.process = None
    return slot.exit_code


def _terminate_unregistered(process: SpawnProcess | None, conn: WorkerConnection | None) -> None:
    """Clean up a process and pipe that were never published onto a slot."""
    if conn is not None:
        with suppress(OSError):
            conn.close()
    if process is None:
        return
    with suppress(ValueError, OSError):
        if process.is_alive():
            process.terminate()
            process.join(timeout=1.0)
        if process.is_alive():
            process.kill()
            process.join(timeout=2.0)
        process.close()


def _finalize_pool(
    lock: threading.Lock,
    idle: list[_WorkerSlot],
    busy: set[_WorkerSlot],
) -> None:
    """Best-effort cleanup if a :class:`ComputePool` is collected or exited without shutdown."""
    with lock:
        idle_slots = list(idle)
        busy_slots = list(busy)
        idle.clear()
    for slot in idle_slots:
        conn = slot.conn
        if conn is not None:
            with suppress(EOFError, BrokenPipeError, OSError):
                conn.send(None)
            with suppress(OSError):
                conn.close()
            slot.conn = None
        with slot.proc_lock:
            _reap_process_locked(slot, grace_seconds=0.2, force_terminate=True)
    # Match shutdown(): do not race a daemon thread using a busy slot's pipe.
    for slot in busy_slots:
        with slot.proc_lock:
            _reap_process_locked(slot, grace_seconds=0.2, force_terminate=True)


class ComputePool:
    """Small pool of spawned worker processes with per-task crash isolation and clean shutdown."""

    def __init__(
        self,
        *,
        max_workers: int | None = None,
        warmup: Callable[[], None] | None = None,
    ) -> None:
        resolved_workers = default_worker_count() if max_workers is None else max_workers
        if resolved_workers < 1:
            raise ValueError("max_workers must be at least 1")
        self._max_workers = resolved_workers
        self._warmup = warmup
        self._ctx = multiprocessing.get_context("spawn")
        self._lock = threading.Lock()
        self._available = threading.Condition(self._lock)
        self._idle: list[_WorkerSlot] = []
        self._busy: set[_WorkerSlot] = set()
        self._warm_threads: set[threading.Thread] = set()
        self._spawning = 0
        self._next_slot_id = 0
        self._closed = False
        self._finalizer = weakref.finalize(self, _finalize_pool, self._lock, self._idle, self._busy)

    @property
    def max_workers(self) -> int:
        return self._max_workers

    def worker_pids(self) -> tuple[int, ...]:
        """PIDs of currently live worker processes."""
        with self._lock:
            slots = [*self._idle, *self._busy]
        pids: list[int] = []
        for slot in slots:
            with slot.proc_lock:
                proc = slot.process
                if proc is None:
                    continue
                with suppress(ValueError, OSError):
                    if proc.pid is not None and proc.is_alive():
                        pids.append(proc.pid)
        return tuple(sorted(pids))

    def _acquire_slot(self) -> _WorkerSlot:
        with self._lock:
            while not self._closed:
                if self._idle:
                    slot = self._idle.pop()
                    self._busy.add(slot)
                    return slot
                if len(self._busy) < self._max_workers:
                    self._next_slot_id += 1
                    slot = _WorkerSlot(self._next_slot_id)
                    self._busy.add(slot)
                    return slot
                self._available.wait()
            raise ComputePoolClosedError("Compute pool has been shut down")

    def _try_reserve_warm_slot(self, target: int) -> _WorkerSlot | None:
        with self._lock:
            if self._closed:
                return None
            if len(self._idle) + len(self._busy) >= target:
                return None
            self._next_slot_id += 1
            slot = _WorkerSlot(self._next_slot_id)
            self._busy.add(slot)
            return slot

    def _release_healthy_slot(self, slot: _WorkerSlot) -> None:
        stop_after = False
        with self._lock:
            self._busy.discard(slot)
            if self._closed:
                stop_after = True
            else:
                self._idle.append(slot)
            self._available.notify_all()
        if stop_after:
            if slot.conn is not None:
                with suppress(EOFError, BrokenPipeError, OSError):
                    slot.conn.send(None)
                with suppress(OSError):
                    slot.conn.close()
                slot.conn = None
            with slot.proc_lock:
                _reap_process_locked(slot, grace_seconds=0.5)

    def _discard_slot(self, slot: _WorkerSlot, *, grace_seconds: float = 0.5) -> int | None:
        if slot.conn is not None:
            with suppress(OSError):
                slot.conn.close()
            slot.conn = None
        with slot.proc_lock:
            exit_code = _reap_process_locked(slot, grace_seconds=grace_seconds)
        with self._lock:
            self._busy.discard(slot)
            self._available.notify_all()
        return exit_code

    def _start_worker(self, slot: _WorkerSlot) -> None:
        parent_conn, child_conn = self._ctx.Pipe(duplex=True)
        with self._lock:
            if self._closed:
                with suppress(OSError):
                    parent_conn.close()
                    child_conn.close()
                raise ComputePoolClosedError("Compute pool has been shut down")
            self._spawning += 1

        process: SpawnProcess | None = None
        aborted = False
        try:
            process = self._ctx.Process(
                target=_worker_main,
                args=(child_conn, self._warmup),
                name=f"dataforge-compute-{slot.slot_id}",
                daemon=True,
            )
            process.start()
        except BaseException:
            with suppress(OSError):
                parent_conn.close()
                child_conn.close()
            raise
        finally:
            with suppress(OSError):
                child_conn.close()
            if process is not None:
                with slot.proc_lock:
                    slot.exit_code = None
                    slot.process = process
                slot.conn = parent_conn
            with self._lock:
                self._spawning -= 1
                aborted = self._closed
                self._available.notify_all()
            if aborted:
                if process is not None:
                    if slot.conn is not None:
                        with suppress(OSError):
                            slot.conn.close()
                        slot.conn = None
                    with slot.proc_lock:
                        _reap_process_locked(slot, grace_seconds=0.1, force_terminate=True)
                else:
                    _terminate_unregistered(None, parent_conn)

        if self._closed:
            raise ComputePoolClosedError("Compute pool has been shut down")

        startup_deadline = time.monotonic() + _STARTUP_TIMEOUT_SECONDS
        ready = False
        while not self._closed:
            remaining = startup_deadline - time.monotonic()
            if remaining <= 0:
                break
            if parent_conn.poll(min(0.05, remaining)):
                ready = True
                break

        if not ready:
            exit_code = self._discard_slot(slot, grace_seconds=0.1)
            if self._closed:
                raise ComputePoolClosedError("Compute pool has been shut down")
            raise ComputeWorkerError(
                f"Compute worker timed out while starting (exit code {exit_code})"
            )

        try:
            reply = parent_conn.recv()
        except (EOFError, BrokenPipeError, OSError) as exc:
            exit_code = self._discard_slot(slot, grace_seconds=0.2)
            if self._closed:
                raise ComputePoolClosedError("Compute pool has been shut down") from exc
            raise ComputeWorkerError(
                f"Compute worker exited during startup (exit code {exit_code})"
            ) from exc

        tag = reply[0]
        if tag == "ready":
            return
        self._discard_slot(slot, grace_seconds=0.2)
        if tag == "startup_err":
            raise reply[1]
        if tag == "startup_err_text":
            raise ComputeWorkerError(f"Compute worker startup failed ({reply[1]}: {reply[2]})")
        raise ComputeWorkerError(f"Unexpected compute worker startup reply: {tag!r}")

    def _ensure_alive(self, slot: _WorkerSlot) -> WorkerConnection:
        alive = False
        with slot.proc_lock:
            if slot.process is not None and slot.conn is not None:
                with suppress(ValueError, OSError):
                    alive = slot.process.is_alive()
            if not alive and slot.process is not None:
                _reap_process_locked(slot, grace_seconds=0.1)
        if not alive:
            if slot.conn is not None:
                with suppress(OSError):
                    slot.conn.close()
                slot.conn = None
            self._start_worker(slot)
        assert slot.conn is not None
        return slot.conn

    def _warm_one(self, target: int) -> None:
        slot = self._try_reserve_warm_slot(target)
        if slot is None:
            return
        try:
            self._ensure_alive(slot)
        except ComputePoolClosedError:
            with self._lock:
                self._busy.discard(slot)
                self._available.notify_all()
        except Exception:
            logger.exception("Compute pool warm-up failed")
            self._discard_slot(slot, grace_seconds=0.1)
        else:
            self._release_healthy_slot(slot)

    def warm(self, count: int = 1, *, wait: bool = False) -> None:
        """Start up to ``count`` idle workers eagerly.

        With ``wait=False`` (default), warming happens on a background daemon thread so app
        startup returns immediately while the worker is ready by the first interactive click.
        """
        target = min(max(1, count), self._max_workers)
        with self._lock:
            if self._closed:
                return
            needed = max(0, target - (len(self._idle) + len(self._busy)))
        if needed == 0:
            return

        threads: list[threading.Thread] = []

        def run_warm() -> None:
            try:
                self._warm_one(target)
            finally:
                with self._lock:
                    self._warm_threads.discard(threading.current_thread())

        for index in range(needed):
            thread = threading.Thread(
                target=run_warm,
                name=f"dataforge-compute-warm-{index}",
                daemon=True,
            )
            with self._lock:
                if self._closed:
                    break
                self._warm_threads.add(thread)
            thread.start()
            threads.append(thread)

        if wait:
            for thread in threads:
                thread.join()

    def run[**P, R](self, fn: Callable[P, R], /, *args: P.args, **kwargs: P.kwargs) -> R:
        """Execute ``fn(*args, **kwargs)`` in a spawned worker process and return its result."""
        slot = self._acquire_slot()
        healthy = False
        try:
            conn = self._ensure_alive(slot)
            try:
                conn.send((fn, args, kwargs))
            except pickle.PicklingError, TypeError:
                # Pickling fails before writing to the pipe, so the worker stays healthy.
                healthy = True
                raise
            except (EOFError, BrokenPipeError, OSError) as exc:
                exit_code = self._discard_slot(slot, grace_seconds=0.2)
                if self._closed:
                    raise ComputePoolClosedError("Compute pool has been shut down") from exc
                raise ComputeWorkerError(
                    f"Compute worker exited unexpectedly (exit code {exit_code})"
                ) from exc

            try:
                reply = conn.recv()
            except (EOFError, BrokenPipeError, OSError) as exc:
                exit_code = self._discard_slot(slot, grace_seconds=0.2)
                if self._closed:
                    raise ComputePoolClosedError("Compute pool has been shut down") from exc
                raise ComputeWorkerError(
                    f"Compute worker exited unexpectedly (exit code {exit_code})"
                ) from exc

            healthy = True
            tag = reply[0]
            if tag == "ok":
                return reply[1]
            if tag == "err":
                raise reply[1]
            if tag == "err_text":
                raise RuntimeError(f"{reply[1]}: {reply[2]}")
            healthy = False
            raise ComputeWorkerError(f"Unexpected compute worker reply: {tag!r}")
        finally:
            if healthy:
                self._release_healthy_slot(slot)
            else:
                self._discard_slot(slot, grace_seconds=0.2)

    def shutdown(self, *, timeout: float = _DEFAULT_SHUTDOWN_TIMEOUT_SECONDS) -> None:
        """Stop all worker processes cleanly, leaving no surviving worker PIDs."""
        deadline = time.monotonic() + max(0.1, timeout)
        with self._lock:
            self._closed = True
            self._available.notify_all()
            while self._spawning > 0:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    break
                self._available.wait(timeout=remaining)

            idle_slots = list(self._idle)
            self._idle.clear()
            busy_slots = list(self._busy)
            warm_threads = list(self._warm_threads)

        # Idle slots belong exclusively to shutdown; send sentinel and close their pipes.
        for slot in idle_slots:
            if slot.conn is not None:
                with suppress(EOFError, BrokenPipeError, OSError):
                    slot.conn.send(None)
                with suppress(OSError):
                    slot.conn.close()
                slot.conn = None

        # Terminate busy workers without touching their pipes (owned by the calling thread).
        for slot in busy_slots:
            with slot.proc_lock:
                if slot.process is not None:
                    with suppress(ValueError, OSError):
                        if slot.process.is_alive():
                            slot.process.terminate()

        grace_deadline = min(deadline, time.monotonic() + min(1.5, max(0.2, timeout / 2)))
        for slot in idle_slots:
            with slot.proc_lock:
                _reap_process_locked(
                    slot, grace_seconds=max(0.0, grace_deadline - time.monotonic())
                )

        for slot in busy_slots:
            with slot.proc_lock:
                _reap_process_locked(
                    slot,
                    grace_seconds=max(0.0, deadline - time.monotonic()),
                    force_terminate=True,
                )

        with self._lock:
            while self._busy:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    break
                self._available.wait(timeout=remaining)

        current = threading.current_thread()
        for thread in warm_threads:
            if thread is current:
                continue
            thread.join(timeout=max(0.1, deadline - time.monotonic()))

        self._finalizer.detach()

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *_exc: object) -> None:
        self.shutdown()


def default_compute_pool(
    *,
    max_workers: int | None = None,
    warmup: Callable[[], None] | None = None,
) -> ComputeExecutor:
    """Create the default compute pool: inline in tests/workers, spawned processes in the app."""
    if (
        os.environ.get(COMPUTE_MODE_ENV) == "inline"
        or in_compute_worker()
        or _started_by_test_runner()
    ):
        return InlineComputePool()
    return ComputePool(max_workers=max_workers, warmup=warmup)


class _FallbackComputeSlot:
    """Wrapper stored in ``platform.context`` fallbacks so ``set_compute_pool`` stays live."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._configured: ComputeExecutor | None = None
        self._lazy_default: ComputeExecutor | None = None

    def configured(self) -> ComputeExecutor | None:
        with self._lock:
            return self._configured

    def set(self, pool: ComputeExecutor | None) -> None:
        with self._lock:
            self._configured = pool

    def resolve(self) -> ComputeExecutor:
        with self._lock:
            if self._configured is not None:
                return self._configured
            if self._lazy_default is None:
                self._lazy_default = default_compute_pool()
            return self._lazy_default


_FALLBACK_SLOT = _FallbackComputeSlot()


def get_compute_pool() -> ComputeExecutor:
    """Return the active compute pool (scoped override -> configured -> AppContext -> default)."""
    scoped: Any = scoped_service_override("compute")
    if scoped is not None:
        return scoped
    configured = _FALLBACK_SLOT.configured()
    if configured is not None:
        return configured
    service: Any = current_service("compute", lambda: _FALLBACK_SLOT)
    if isinstance(service, _FallbackComputeSlot):
        return service.resolve()
    return service


def set_compute_pool(pool: ComputeExecutor | None) -> None:
    """Install or clear the process-wide fallback compute pool."""
    _FALLBACK_SLOT.set(pool)


@contextmanager
def use_compute_pool(pool: ComputeExecutor) -> Generator[None]:
    """Temporarily bind ``pool`` for the current thread or task."""
    with use_service("compute", pool):
        yield
