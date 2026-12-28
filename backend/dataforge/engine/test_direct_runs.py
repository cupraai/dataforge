from __future__ import annotations

import threading
import time
import unittest

from pydantic import BaseModel

from testing_fixtures import create_test_changes, get_test_context, isolate_test_database

isolate_test_database()

from dataforge.app.catalog import OperationCatalog
from dataforge.engine.direct import DirectPrepared, DirectRunContext
from dataforge.engine.manager import JobManager
from dataforge.engine.model import DirectLimitError
from dataforge.engine.operation import (
    DirectLimits,
    Operation,
    PlanContext,
    RunContext,
    RunResult,
    RunStats,
    Scope,
    Verdict,
)
from dataforge.engine.store import get_job as get_job_from_store
from dataforge.engine.wire import OperationPlan
from dataforge.platform.compute import InlineComputePool
from testing_fixtures import TempMediaFolder, clear_direct_runs, write_media


def _new_engine(catalog: OperationCatalog, *, changes=None, compute=None) -> JobManager:
    ctx = get_test_context()
    return JobManager(
        catalog=catalog,
        changes=changes if changes is not None else ctx.changes,
        compute=compute if compute is not None else InlineComputePool(),
        db=ctx.db,
        events=ctx.events,
        settings=ctx.settings,
        revisions=ctx.revisions,
        notifications=ctx.notifications,
        media_cache=ctx.media_cache,
        claims=ctx.claims,
        trash=ctx.trash,
    )


class _DirectSettings(BaseModel):
    label: str = "demo"
    fail: bool = False


class _DirectDetails(BaseModel):
    output: str
    prepared_token: str


class _CustomFailure(RuntimeError):
    pass


def _ok_verdict(_stats: RunStats, _generates: bool) -> Verdict:
    return Verdict(status="completed", lets_next_start=True)


def _empty_plan(_ctx: PlanContext, _scope: Scope, _settings: _DirectSettings) -> OperationPlan:
    return OperationPlan()


class DirectRunEngineTests(unittest.TestCase):
    def test_start_direct_returns_immediately_and_wait_returns_details_without_history(
        self,
    ) -> None:
        catalog = OperationCatalog()
        started = threading.Event()
        release = threading.Event()

        def prepare(_ctx: RunContext, scope: Scope, settings: _DirectSettings) -> str:
            if not settings.label:
                raise ValueError("Label is required")
            return f"tok:{settings.label}:{scope.folder.name}"

        def run(
            _ctx: RunContext, _scope: Scope, settings: _DirectSettings, prepared: object
        ) -> RunResult:
            started.set()
            release.wait(timeout=5.0)
            if settings.fail:
                raise _CustomFailure("boom inside direct run")
            return RunResult(
                total=1,
                processed=1,
                stats={"success": 1},
                details=_DirectDetails(output=settings.label, prepared_token=str(prepared)),
            )

        catalog.register(
            Operation(
                id="demo_direct",
                label="Demo direct",
                settings=_DirectSettings,
                plan=_empty_plan,
                prepare=prepare,
                run=run,
                verdict=_ok_verdict,
                direct=DirectLimits(active=4, per_target=1, remembered=20),
            )
        )
        engine = _new_engine(catalog)

        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            # Bad input fails synchronously in prepare before any run is created.
            with self.assertRaisesRegex(ValueError, "Label is required"):
                engine.start_direct("demo_direct", media, _DirectSettings(label=""))
            self.assertEqual(engine.list_direct("demo_direct"), [])

            run_handle = engine.start_direct(
                "demo_direct", media, _DirectSettings(label="ok"), tab="t1"
            )
            self.assertTrue(run_handle.direct)
            self.assertEqual(run_handle.tab, "t1")
            self.assertTrue(started.wait(timeout=5.0))
            # Direct runs stay out of SQLite job history.
            self.assertIsNone(get_job_from_store(get_test_context().db, run_handle.id))

            release.set()
            result = engine.wait(run_handle.id, timeout=5.0)
            self.assertIsInstance(result.details, _DirectDetails)
            assert isinstance(result.details, _DirectDetails)
            self.assertEqual(result.details.output, "ok")
            self.assertTrue(result.details.prepared_token.startswith("tok:ok:"))

            fetched = engine.get(run_handle.id)
            self.assertIsNotNone(fetched)
            assert fetched is not None
            self.assertEqual(fetched.status, "completed")
            self.assertEqual(fetched.details, result.details)

            # Failure re-raises the original exception type in wait().
            failed_run = engine.start_direct("demo_direct", media, _DirectSettings(fail=True))
            with self.assertRaisesRegex(_CustomFailure, "boom inside direct run"):
                engine.wait(failed_run.id, timeout=5.0)
            failed_state = engine.get(failed_run.id)
            assert failed_state is not None
            self.assertEqual(failed_state.status, "failed")
            self.assertEqual(failed_state.error, "boom inside direct run")

    def test_enforces_per_target_active_and_remembered_limits(self) -> None:
        catalog = OperationCatalog()
        entered = threading.Event()
        release = threading.Event()

        def hold(_ctx: RunContext, _scope: Scope, _s: _DirectSettings, _p: object) -> RunResult:
            entered.set()
            release.wait(timeout=5.0)
            return RunResult(total=1, processed=1, stats={"success": 1})

        catalog.register(
            Operation(
                id="limited_fill",
                label="Fill",
                settings=_DirectSettings,
                plan=_empty_plan,
                run=hold,
                verdict=_ok_verdict,
                direct=DirectLimits(active=2, per_target=1, remembered=2),
            )
        )
        engine = _new_engine(catalog)

        with TempMediaFolder() as root:
            a = write_media(root, "a.png")
            b = write_media(root, "b.png")
            c = write_media(root, "c.png")

            r1 = engine.start_direct("limited_fill", a, _DirectSettings())
            self.assertTrue(entered.wait(timeout=5.0))

            # Same target is refused by per_target=1.
            with self.assertRaises(DirectLimitError):
                engine.start_direct("limited_fill", a, _DirectSettings())

            # Different target succeeds up to active=2.
            r2 = engine.start_direct("limited_fill", b, _DirectSettings())
            with self.assertRaises(DirectLimitError):
                engine.start_direct("limited_fill", c, _DirectSettings())

            release.set()
            engine.wait(r1.id, timeout=5.0)
            engine.wait(r2.id, timeout=5.0)

            # Third finished run trims remembered finished runs down to 2.
            r3 = engine.start_direct("limited_fill", c, _DirectSettings())
            engine.wait(r3.id, timeout=5.0)
            listed = engine.list_direct("limited_fill", folder=root)
            self.assertEqual(len(listed), 2)
            self.assertEqual([r.id for r in listed], [r3.id, r2.id])

    def test_cancel_direct_run_sets_cancel_flag_and_marks_cancelled(self) -> None:
        catalog = OperationCatalog()
        started = threading.Event()

        def wait_cancel(
            ctx: RunContext, _scope: Scope, _s: _DirectSettings, _p: object
        ) -> RunResult:
            started.set()
            while not ctx.should_cancel():
                time.sleep(0.01)
            return RunResult(total=1, processed=0, stats={"cancelled": 1})

        catalog.register(
            Operation(
                id="cancellable_export",
                label="Export",
                settings=_DirectSettings,
                plan=_empty_plan,
                run=wait_cancel,
                verdict=_ok_verdict,
                direct=DirectLimits(active=None, per_target=None, remembered=5),
            )
        )
        engine = _new_engine(catalog)

        with TempMediaFolder() as root:
            run_handle = engine.start_direct("cancellable_export", root, _DirectSettings())
            self.assertTrue(started.wait(timeout=5.0))
            engine.cancel(run_handle.id)
            engine.wait(run_handle.id, timeout=5.0)
            done = engine.get(run_handle.id)
            assert done is not None
            self.assertEqual(done.status, "cancelled")

    def test_comfy_slot_serializes_inner_sections_fifo(self) -> None:
        catalog = OperationCatalog()
        in_slot = 0
        max_in_slot = 0
        slot_lock = threading.Lock()

        def use_slot(ctx: RunContext, _scope: Scope, _s: _DirectSettings, _p: object) -> RunResult:
            nonlocal in_slot, max_in_slot
            with ctx.slot("comfy"):
                with slot_lock:
                    in_slot += 1
                    max_in_slot = max(max_in_slot, in_slot)
                time.sleep(0.04)
                with slot_lock:
                    in_slot -= 1
            return RunResult(total=1, processed=1, stats={"success": 1})

        catalog.register(
            Operation(
                id="slot_probe",
                label="Slot probe",
                settings=_DirectSettings,
                plan=_empty_plan,
                run=use_slot,
                verdict=_ok_verdict,
                direct=DirectLimits(active=4, per_target=None, remembered=10),
            )
        )
        engine = _new_engine(catalog)

        with TempMediaFolder() as root:
            runs = [engine.start_direct("slot_probe", root, _DirectSettings()) for _ in range(3)]
            for run in runs:
                engine.wait(run.id, timeout=5.0)

        self.assertEqual(max_in_slot, 1)

    def test_direct_prepared_seeds_details_active_runs_and_clear(self) -> None:
        catalog = OperationCatalog()
        started = threading.Event()
        release = threading.Event()

        def prepare(ctx: RunContext, _scope: Scope, settings: _DirectSettings) -> DirectPrepared:
            assert isinstance(ctx, DirectRunContext)
            taken = {
                run.details.output
                for run in ctx.active_runs()
                if isinstance(run.details, _DirectDetails)
            }
            name = settings.label if settings.label not in taken else f"{settings.label}-2"
            return DirectPrepared(
                payload=name,
                details=_DirectDetails(output=name, prepared_token="seed"),
            )

        def run(ctx: RunContext, _scope: Scope, _s: _DirectSettings, prepared: object) -> RunResult:
            started.set()
            release.wait(timeout=5.0)
            updated = _DirectDetails(output=str(prepared), prepared_token="done")
            if isinstance(ctx, DirectRunContext):
                ctx.update_details(updated)
            return RunResult(total=1, processed=1, stats={"success": 1}, details=updated)

        catalog.register(
            Operation(
                id="seeded_direct",
                label="Seeded",
                settings=_DirectSettings,
                plan=_empty_plan,
                prepare=prepare,
                run=run,
                verdict=_ok_verdict,
                direct=DirectLimits(active=None, per_target=None, remembered=20),
            )
        )
        engine = _new_engine(catalog)

        with TempMediaFolder() as root:
            r1 = engine.start_direct("seeded_direct", root, _DirectSettings(label="clip"))
            self.assertEqual(r1.details, _DirectDetails(output="clip", prepared_token="seed"))
            self.assertTrue(started.wait(timeout=5.0))

            # Second concurrent run sees r1 via active_runs() and allocates a distinct name.
            r2 = engine.start_direct("seeded_direct", root, _DirectSettings(label="clip"))
            self.assertEqual(r2.details, _DirectDetails(output="clip-2", prepared_token="seed"))

            release.set()
            engine.wait(r1.id, timeout=5.0)
            engine.wait(r2.id, timeout=5.0)
            self.assertEqual(len(engine.list_direct("seeded_direct", folder=root)), 2)

            clear_direct_runs(engine)
            self.assertEqual(engine.list_direct("seeded_direct"), [])

    def test_trim_remembered_keeps_all_runs_below_limit_and_trims_oldest_above(self) -> None:
        catalog = OperationCatalog()

        def instant(_ctx: RunContext, _scope: Scope, _s: _DirectSettings, _p: object) -> RunResult:
            return RunResult(total=1, processed=1, stats={"success": 1})

        catalog.register(
            Operation(
                id="remember_five",
                label="Remember five",
                settings=_DirectSettings,
                plan=_empty_plan,
                run=instant,
                verdict=_ok_verdict,
                direct=DirectLimits(active=None, per_target=None, remembered=5),
            )
        )
        engine = _new_engine(catalog)

        with TempMediaFolder() as root:
            ids: list[str] = []
            for count in range(1, 8):
                run = engine.start_direct("remember_five", root, _DirectSettings())
                engine.wait(run.id, timeout=5.0)
                ids.append(run.id)
                listed = engine.list_direct("remember_five", folder=root)
                expected_count = min(count, 5)
                self.assertEqual(len(listed), expected_count)
                self.assertEqual(
                    [item.id for item in listed], list(reversed(ids[-expected_count:]))
                )

    def test_wait_with_zero_remembered_and_run_and_wait_never_raise_key_error(self) -> None:
        catalog = OperationCatalog()

        def instant(
            _ctx: RunContext, _scope: Scope, settings: _DirectSettings, _p: object
        ) -> RunResult:
            if settings.fail:
                raise _CustomFailure(f"boom:{settings.label}")
            return RunResult(
                total=1,
                processed=1,
                stats={"success": 1},
                details=_DirectDetails(output=settings.label, prepared_token="ok"),
            )

        catalog.register(
            Operation(
                id="ephemeral_direct",
                label="Ephemeral",
                settings=_DirectSettings,
                plan=_empty_plan,
                run=instant,
                verdict=_ok_verdict,
                direct=DirectLimits(active=None, per_target=None, remembered=0),
            )
        )
        engine = _new_engine(catalog)

        with TempMediaFolder() as root:
            # Start a burst and wait only after threads have already finished and trimmed.
            runs = [
                (i, engine.start_direct("ephemeral_direct", root, _DirectSettings(label=f"r-{i}")))
                for i in range(20)
            ]
            time.sleep(0.05)
            for i, run in runs:
                result = engine.wait(run.id, timeout=5.0)
                assert isinstance(result.details, _DirectDetails)
                self.assertEqual(result.details.output, f"r-{i}")
            self.assertEqual(engine.list_direct("ephemeral_direct"), [])

            # Atomic run_and_wait also works with remembered=0 and re-raises failures.
            atomic = engine.run_and_wait(
                "ephemeral_direct", root, _DirectSettings(label="atomic"), timeout=5.0
            )
            assert isinstance(atomic.details, _DirectDetails)
            self.assertEqual(atomic.details.output, "atomic")
            with self.assertRaisesRegex(_CustomFailure, "boom:bad"):
                engine.run_and_wait(
                    "ephemeral_direct", root, _DirectSettings(label="bad", fail=True), timeout=5.0
                )
            self.assertEqual(engine.list_direct("ephemeral_direct"), [])

    def test_cancel_target_cancels_active_and_slot_waiting_direct_runs(self) -> None:
        catalog = OperationCatalog()
        first_entered = threading.Event()
        ran_targets: list[str] = []

        def run(ctx: RunContext, scope: Scope, _s: _DirectSettings, _p: object) -> RunResult:
            name = scope.files[0].name if scope.files else scope.folder.name
            ran_targets.append(name)
            first_entered.set()
            while not ctx.should_cancel():
                time.sleep(0.01)
            return RunResult(total=1, processed=0, stats={"cancelled": 1})

        catalog.register(
            Operation(
                id="slotted_edit",
                label="Slotted edit",
                settings=_DirectSettings,
                plan=_empty_plan,
                run=run,
                verdict=_ok_verdict,
                slot="comfy",
                direct=DirectLimits(active=4, per_target=1, remembered=5),
            )
        )
        engine = _new_engine(catalog)

        with TempMediaFolder() as root:
            a = write_media(root, "a.png")
            b = write_media(root, "b.png")

            r1 = engine.start_direct("slotted_edit", a, _DirectSettings())
            self.assertTrue(first_entered.wait(timeout=5.0))
            # Second run waits queued on the single comfy slot.
            r2 = engine.start_direct("slotted_edit", b, _DirectSettings())
            self.assertEqual(engine.get(r2.id).status, "queued")  # type: ignore[union-attr]

            # Filtering by another operation id does not cancel r2.
            self.assertEqual(engine.cancel_target(b, operation_id="other_op"), 0)
            self.assertEqual(engine.cancel_target(b), 1)
            self.assertEqual(engine.get(r2.id).status, "cancelled")  # type: ignore[union-attr]
            engine.wait(r2.id, timeout=5.0)
            self.assertNotIn("b.png", ran_targets)

            # Active running target cancels cleanly and reports 0 once finished.
            self.assertEqual(engine.cancel_target(a, operation_id="slotted_edit"), 1)
            engine.wait(r1.id, timeout=5.0)
            self.assertEqual(engine.get(r1.id).status, "cancelled")  # type: ignore[union-attr]
            self.assertEqual(engine.cancel_target(a), 0)

    def test_direct_run_context_receives_live_changes_and_compute(self) -> None:
        catalog = OperationCatalog()
        seen: dict[str, tuple[object, object]] = {}

        def prepare(ctx: RunContext, _scope: Scope, _s: _DirectSettings) -> None:
            seen["prepare"] = (ctx.changes, ctx.compute)

        def run(ctx: RunContext, _scope: Scope, _s: _DirectSettings, _p: object) -> RunResult:
            seen["run"] = (ctx.changes, ctx.compute)
            return RunResult(total=1, processed=1, stats={"success": 1})

        catalog.register(
            Operation(
                id="service_probe",
                label="Service probe",
                settings=_DirectSettings,
                plan=_empty_plan,
                prepare=prepare,
                run=run,
                verdict=_ok_verdict,
                direct=DirectLimits(active=2, per_target=1, remembered=5),
            )
        )
        changes = create_test_changes()
        compute = InlineComputePool()
        engine = _new_engine(catalog, changes=changes, compute=compute)

        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            engine.run_and_wait("service_probe", media, _DirectSettings(), timeout=5.0)

        self.assertIs(seen["prepare"][0], changes)
        self.assertIs(seen["prepare"][1], compute)
        self.assertIs(seen["run"][0], changes)
        self.assertIs(seen["run"][1], compute)


if __name__ == "__main__":
    unittest.main()
