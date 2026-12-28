from __future__ import annotations

import sqlite3
import threading
import time
import unittest
import uuid
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

from testing_fixtures import isolate_test_database

isolate_test_database()

from dataforge.app.catalog import OperationCatalog, create_catalog, get_default_catalog
from dataforge.assets.changes import Changes
from dataforge.engine import outcome as job_outcome
from dataforge.engine import store as jobs_store
from dataforge.engine.manager import (
    Job,
    JobManager,
    JobStep,
    WorkflowResumeError,
    _QueuedRun,
    job_manager,
)
from dataforge.engine.notifications_store import (
    clear_notifications_for_tests,
    init_notifications_table,
    list_notifications,
)
from dataforge.engine.operation import Operation, RunContext, RunResult, Scope, Verdict
from dataforge.engine.store import get_job as get_job_from_store
from dataforge.engine.wire import OperationPlan
from dataforge.library.wire import BatchRenameJobSettings
from dataforge.modules.generation.wire import (
    ComfyEditJobSettings,
    ComfyRunRunSettings,
    ComfyShowcaseJobSettings,
)
from dataforge.platform.compute import InlineComputePool
from dataforge.platform.files.paths import normalize_user_path
from dataforge.platform.model_server.served_model import ServedModel
from dataforge.workflows.wire import EmptyJobSettings
from testing_fixtures import (
    TempMediaFolder,
    reset_job_manager,
    stub_served_model,
    wait_for_job,
    write_media,
    write_sysprompt,
    write_txt_caption,
)


def setUpModule() -> None:
    stub_served_model()


class JobManagerQueueTests(unittest.TestCase):
    def setUp(self) -> None:
        reset_job_manager()

    def test_queue_auto_caption_persists_queued_job(self) -> None:
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Describe the scene.")
            media = write_media(root, "photo.png")
            write_txt_caption(media, "Draft.")

            # The patch outlives the job so its worker never reaches a real server.
            with patch(
                "dataforge.modules.captions.operations.auto_caption.complete_caption",
                return_value=None,
            ):
                job = job_manager.queue_job("auto_caption", root, thinking="off")
                status = job.status
                wait_for_job(job.id)

            self.assertIn(status, {"queued", "running"})
            self.assertEqual(job.job_type, "auto_caption")

            stored = get_job_from_store(job.id)
            self.assertIsNotNone(stored)
            assert stored is not None
            self.assertEqual(stored["folder"], str(root.resolve()))

    def test_get_active_job_for_folder_prefers_memory(self) -> None:
        with TempMediaFolder() as root:
            folder = str(root.resolve())
            active = Job(id="active-1", folder=folder, status="running", job_type="strip_metadata")

            with job_manager._lock:
                job_manager._jobs[active.id] = active

            found = job_manager.get_active_job_for_folder(folder)
            self.assertIsNotNone(found)
            assert found is not None
            self.assertEqual(found.id, "active-1")

    def test_the_latest_job_for_a_folder_is_the_newer_of_memory_and_store(self) -> None:
        with TempMediaFolder() as root:
            folder = str(root.resolve())
            older = Job(
                id="older", folder=folder, job_type="resize", created_at="2026-01-01T00:00:00+00:00"
            )
            newer = Job(
                id="newer", folder=folder, job_type="resize", created_at="2026-01-02T00:00:00+00:00"
            )
            jobs_store.save_job(older.to_dict())

            stored_only = job_manager.get_latest_job_for_folder(folder)
            jobs_store.save_job(newer.to_dict())
            with job_manager._lock:
                job_manager._jobs[older.id] = older
            store_is_newer = job_manager.get_latest_job_for_folder(folder)

        self.assertEqual(getattr(stored_only, "id", None), "older")
        self.assertEqual(getattr(store_is_newer, "id", None), "newer")


def _with_runner(job_type: str, run):
    catalog = get_default_catalog()
    op = replace(catalog.get(job_type), run=_op_run_adapter(run))
    return _patch_catalog_ops({job_type: op})


def _op_run_adapter(legacy_fn):
    def _run(ctx: RunContext, scope: Scope, _settings, _prepared) -> RunResult:
        params = dict(ctx.legacy_params or {})
        raw = legacy_fn(
            scope.folder,
            should_cancel=ctx.should_cancel,
            on_progress=ctx.on_progress,
            **params,
        )
        return RunResult(
            total=int(raw.get("total", 0)),
            processed=int(raw.get("processed", 0)),
            stats=dict(raw.get("stats", {})),
            results=list(raw.get("results", [])),
        )

    return _run


def _patch_catalog_ops(overrides: dict[str, Operation]):
    catalog = get_default_catalog()
    assert isinstance(catalog, OperationCatalog)
    return patch.dict(catalog._operations, overrides)


class JobManagerExecutionTests(unittest.TestCase):
    def setUp(self) -> None:
        reset_job_manager()

    def test_a_runner_that_raises_fails_the_job_with_its_message(self) -> None:
        def boom(_folder, **_params):
            raise RuntimeError("AI-Toolkit refused the job")

        with TempMediaFolder() as root, _with_runner("strip_metadata", boom):
            write_media(root, "photo.png")

            finished = wait_for_job(job_manager.queue_job("strip_metadata", root).id)

        self.assertEqual(finished.status, "failed")
        self.assertEqual(finished.error, "AI-Toolkit refused the job")

    def test_records_the_workflow_a_comfy_run_used(self) -> None:
        def finish(folder, **_params):
            return {"folder": str(folder), "total": 0, "processed": 0, "stats": {}, "results": []}

        def accept(_folder, **_params):
            return None

        cases = [
            ("comfy_run", {"preset": "upscale_2x"}, "upscale_2x"),
            ("strip_metadata", {}, None),
        ]
        for job_type, params, expected in cases:
            with self.subTest(job_type=job_type, params=params):
                reset_job_manager()
                catalog = get_default_catalog()
                op = replace(
                    catalog.get(job_type),
                    prepare=None,
                    run=_op_run_adapter(finish),
                )
                with TempMediaFolder() as root, _patch_catalog_ops({job_type: op}):
                    write_media(root, "photo.png")
                    finished = wait_for_job(job_manager.queue_job(job_type, root, **params).id)
                    stored = get_job_from_store(finished.id)

                self.assertEqual(finished.workflow, expected)
                assert stored is not None
                self.assertEqual(stored["workflow"], expected)

    def test_a_comfy_run_that_generates_is_recorded_and_reports_as_generations(self) -> None:
        def fail_one(folder, **_params):
            stats = {"total": 2, "success": 1, "comfy_error": 1}
            return {
                "folder": str(folder),
                "total": 2,
                "processed": 2,
                "stats": stats,
                "results": [],
            }

        for generates, wording in ((True, "generation"), (False, "process 1 file")):
            with self.subTest(generates=generates):
                reset_job_manager()
                catalog = get_default_catalog()
                op = replace(
                    catalog.get("comfy_run"),
                    prepare=None,
                    run=_op_run_adapter(fail_one),
                    generates=lambda _settings, made=generates: made,
                )
                with TempMediaFolder() as root, _patch_catalog_ops({"comfy_run": op}):
                    write_media(root, "photo.png")
                    queued = job_manager.queue_job("comfy_run", root, preset="txt2img")
                    finished = wait_for_job(queued.id)
                    stored = get_job_from_store(finished.id)

                self.assertIs(finished.generates, generates)
                assert stored is not None
                self.assertIs(stored["generates"], generates)
                self.assertEqual(finished.status, "failed")
                self.assertIn(wording, finished.error or "")

    def test_auto_caption_api_errors_mark_job_failed(self) -> None:
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Describe the scene.")
            media = write_media(root, "photo.png")
            write_txt_caption(media, "Draft.")

            with patch(
                "dataforge.modules.captions.operations.auto_caption.complete_caption",
                return_value=None,
            ):
                job = job_manager.queue_job("auto_caption", root, thinking="medium")
                finished = wait_for_job(job.id)

            self.assertEqual(finished.status, "failed")
            self.assertEqual(finished.stats.get("api_error"), 1)
            self.assertIn("Failed auto-caption", finished.error or "")

            stored = get_job_from_store(job.id)
            self.assertIsNotNone(stored)
            assert stored is not None
            self.assertEqual(stored["status"], "failed")

    def test_records_the_thinking_sent_beside_the_one_asked_for(self) -> None:
        served = ServedModel("switch-only", ("off", "on"))
        step = JobStep("auto_caption", {"thinking": "max"}, settings={"thinking": "max"})
        with (
            TempMediaFolder() as root,
            patch(
                "dataforge.platform.model_server.served_model.read_served_model",
                return_value=served,
            ),
            patch(
                "dataforge.modules.captions.operations.auto_caption.complete_caption",
                return_value=None,
            ),
        ):
            write_sysprompt(root, "# Describe the scene.")
            write_media(root, "photo.png")

            [job] = job_manager.queue_workflow(root, [step], "Captions")
            finished = wait_for_job(job.id)
            stored = get_job_from_store(job.id)

        self.assertEqual(finished.thinking, "on")
        assert stored is not None
        self.assertEqual(stored["thinking"], "on")
        # Resume and Run again start from what was asked for.
        self.assertEqual(stored["settings"], {"thinking": "max"})

    def test_strip_metadata_job_completes_for_png(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "photo.png", text_chunks={"comment": "secret"})

            job = job_manager.queue_job("strip_metadata", root)
            finished = wait_for_job(job.id)

            self.assertEqual(finished.job_type, "strip_metadata")
            self.assertEqual(finished.status, "completed")
            self.assertEqual(finished.stats.get("success"), 1)


def _finished(**stats: int) -> dict[str, object]:
    return {"total": 1, "processed": 1, "stats": stats, "results": []}


class _Gate:
    """Holds its job running until released, then returns ``result``."""

    def __init__(self, result: dict[str, object] | None = None) -> None:
        self.started = threading.Event()
        self.release = threading.Event()
        self.result = result or _finished(success=1)

    def __call__(self, _folder, *, should_cancel, **_params):
        self.started.set()
        while not self.release.wait(0.01):
            if should_cancel():
                break
        return self.result


class FolderQueueTests(unittest.TestCase):
    def setUp(self) -> None:
        reset_job_manager()
        init_notifications_table()
        clear_notifications_for_tests()

    def _queue(self, root, first: _Gate, second_run, third_run=None):
        catalog = get_default_catalog()
        return _patch_catalog_ops(
            {
                "strip_metadata": replace(
                    catalog.get("strip_metadata"), run=_op_run_adapter(first)
                ),
                "set_captions": replace(
                    catalog.get("set_captions"), run=_op_run_adapter(second_run)
                ),
                "find_duplicates": replace(
                    catalog.get("find_duplicates"),
                    run=_op_run_adapter(third_run or second_run),
                ),
            }
        )

    def test_a_job_started_while_another_runs_waits_and_then_runs(self) -> None:
        first = _Gate()
        ran: list[str] = []

        def second(_folder, **_params):
            ran.append("second")
            return _finished(success=1)

        with TempMediaFolder() as root, self._queue(root, first, second):
            write_media(root, "photo.png")
            running = job_manager.queue_job("strip_metadata", root)
            first.started.wait(5)
            waiting = job_manager.queue_job("set_captions", root, caption="x", overwrite=True)

            self.assertEqual(job_manager.get_job(waiting.id).status, "queued")
            self.assertEqual([job.id for job in job_manager.queued_jobs(str(root))], [waiting.id])
            self.assertEqual(ran, [])

            first.release.set()
            self.assertEqual(wait_for_job(running.id).status, "completed")
            self.assertEqual(wait_for_job(waiting.id).status, "completed")

        self.assertEqual(ran, ["second"])

    def test_a_job_that_could_not_be_saved_does_not_hold_the_folder(self) -> None:
        with TempMediaFolder() as root, self._queue(root, _Gate(), lambda *_a, **_k: _finished()):
            write_media(root, "photo.png")
            with (
                patch.object(jobs_store, "save_job", side_effect=sqlite3.OperationalError("x")),
                self.assertRaises(sqlite3.OperationalError),
            ):
                job_manager.queue_job("strip_metadata", root)

            self.assertIsNone(job_manager.get_active_job_for_folder(str(root.resolve())))
            job = job_manager.queue_job("set_captions", root, caption="x", overwrite=True)
            self.assertEqual(wait_for_job(job.id).status, "completed")

    def test_a_workflow_that_could_not_be_saved_leaves_no_steps_behind(self) -> None:
        save_job = jobs_store.save_job
        saves: list[str] = []

        def fail_second(job: dict[str, object]) -> None:
            saves.append(str(job["id"]))
            if len(saves) == 2:
                raise sqlite3.OperationalError("x")
            save_job(job)

        with TempMediaFolder() as root, self._queue(root, _Gate(), lambda *_a, **_k: _finished()):
            write_media(root, "photo.png")
            steps = [
                JobStep("set_captions", {"caption": "x", "overwrite": True}),
                JobStep("find_duplicates", {}),
            ]
            with (
                patch.object(jobs_store, "save_job", side_effect=fail_second),
                self.assertRaises(sqlite3.OperationalError),
            ):
                job_manager.queue_workflow(root, steps, "Flow")

            self.assertEqual(job_manager.queued_jobs(str(root)), [])
            self.assertIsNone(job_manager.get_active_job_for_folder(str(root.resolve())))
            self.assertIsNone(get_job_from_store(saves[0]))

    def test_the_folder_job_is_the_running_one_not_the_newer_queued_one(self) -> None:
        first = _Gate()
        with TempMediaFolder() as root, self._queue(root, first, lambda *_a, **_k: _finished()):
            write_media(root, "photo.png")
            running = job_manager.queue_job("strip_metadata", root)
            first.started.wait(5)
            job_manager.queue_job("set_captions", root, caption="x", overwrite=True)

            latest = job_manager.get_latest_job_for_folder(str(root.resolve()))
            active = job_manager.get_active_job_for_folder(str(root.resolve()))
            first.release.set()
            wait_for_job(running.id)

        self.assertEqual(getattr(latest, "id", None), running.id)
        self.assertEqual(getattr(active, "id", None), running.id)

    def test_a_failed_job_cancels_everything_queued_behind_it(self) -> None:
        first = _Gate(_finished(write_error=1))
        ran: list[str] = []

        def later(_folder, **_params):
            ran.append("later")
            return _finished(success=1)

        with TempMediaFolder() as root, self._queue(root, first, later):
            write_media(root, "photo.png")
            failing = job_manager.queue_job("strip_metadata", root)
            first.started.wait(5)
            second = job_manager.queue_job("set_captions", root, caption="x", overwrite=True)
            third = job_manager.queue_job("find_duplicates", root)
            first.release.set()

            self.assertEqual(wait_for_job(failing.id).status, "failed")
            skipped = [wait_for_job(second.id), wait_for_job(third.id)]

        self.assertEqual(ran, [])
        for job in skipped:
            self.assertEqual(job.status, "cancelled")
            self.assertEqual(job.error, "Not run: Strip metadata before it failed.")
        messages = [str(entry["message"]) for entry in list_notifications()]
        self.assertEqual(sum("queued jobs" in message for message in messages), 1)
        self.assertFalse(any("Set captions" in message for message in messages))

    def test_failed_files_in_a_completed_job_cancel_the_queue(self) -> None:
        first = _Gate(_finished(success=3, skipped=1, read_error=1))
        with TempMediaFolder() as root, self._queue(root, first, lambda *_a, **_k: _finished()):
            write_media(root, "photo.png")
            job_manager.queue_job("find_duplicates", root)
            first_job = job_manager.queue_job("strip_metadata", root)
            waiting = job_manager.queue_job("set_captions", root, caption="x", overwrite=True)
            first.release.set()

            wait_for_job(first_job.id)
            skipped = wait_for_job(waiting.id)

        self.assertEqual(skipped.status, "cancelled")

    def test_cancelling_the_running_job_cancels_the_queue(self) -> None:
        first = _Gate()
        with TempMediaFolder() as root, self._queue(root, first, lambda *_a, **_k: _finished()):
            write_media(root, "photo.png")
            running = job_manager.queue_job("strip_metadata", root)
            first.started.wait(5)
            waiting = job_manager.queue_job("set_captions", root, caption="x", overwrite=True)

            job_manager.cancel_job(running.id)

            self.assertEqual(wait_for_job(running.id).status, "cancelled")
            skipped = wait_for_job(waiting.id)

        self.assertEqual(skipped.status, "cancelled")
        self.assertEqual(skipped.error, "Not run: Strip metadata before it was cancelled.")

    def test_cancelling_a_queued_job_leaves_the_rest_of_the_queue(self) -> None:
        first = _Gate()
        ran: list[str] = []

        def later(_folder, **_params):
            ran.append("later")
            return _finished(success=1)

        with TempMediaFolder() as root, self._queue(root, first, later):
            write_media(root, "photo.png")
            running = job_manager.queue_job("strip_metadata", root)
            first.started.wait(5)
            dropped = job_manager.queue_job("set_captions", root, caption="x", overwrite=True)
            kept = job_manager.queue_job("find_duplicates", root)

            job_manager.cancel_job(dropped.id)
            self.assertEqual(wait_for_job(dropped.id).status, "cancelled")
            first.release.set()
            wait_for_job(running.id)
            self.assertEqual(wait_for_job(kept.id).status, "completed")

        self.assertEqual(ran, ["later"])
        self.assertIsNone(job_manager.get_job(dropped.id).error)

    def test_a_queued_job_is_validated_again_when_it_starts(self) -> None:
        first = _Gate()
        with TempMediaFolder() as root, self._queue(root, first, lambda *_a, **_k: _finished()):
            media = write_media(root, "photo.png")
            running = job_manager.queue_job("strip_metadata", root)
            first.started.wait(5)
            waiting = job_manager.queue_job("set_captions", root, caption="x", overwrite=True)
            media.unlink()
            first.release.set()

            wait_for_job(running.id)
            failed = wait_for_job(waiting.id)

        self.assertEqual(failed.status, "failed")
        self.assertTrue(failed.error)

    def test_other_folders_do_not_wait(self) -> None:
        first = _Gate()
        with (
            TempMediaFolder() as root,
            TempMediaFolder() as other,
            self._queue(root, first, lambda *_a, **_k: _finished(success=1)),
        ):
            write_media(root, "photo.png")
            write_media(other, "photo.png")
            running = job_manager.queue_job("strip_metadata", root)
            first.started.wait(5)

            elsewhere = job_manager.queue_job("set_captions", other, caption="x", overwrite=True)
            self.assertEqual(wait_for_job(elsewhere.id).status, "completed")
            first.release.set()
            wait_for_job(running.id)


def _no_validation(*_args: object, **_params: object) -> None:
    return None


class ComputeSlotTests(unittest.TestCase):
    """CPU-heavy jobs share a few slots across folders; the rest never wait for one."""

    def setUp(self) -> None:
        reset_job_manager()

    def _specs(self, first, later):
        catalog = get_default_catalog()
        return _patch_catalog_ops(
            {
                "set_captions": replace(
                    catalog.get("set_captions"), prepare=None, run=_op_run_adapter(later)
                ),
                "find_duplicates": replace(
                    catalog.get("find_duplicates"), prepare=None, run=_op_run_adapter(first)
                ),
                "check_quality": replace(
                    catalog.get("check_quality"), prepare=None, run=_op_run_adapter(later)
                ),
            }
        )

    def _later(self, ran: list[str]):
        def later(_folder, **_params):
            ran.append("later")
            return _finished(success=1)

        return later

    def test_a_compute_job_waits_for_a_free_slot_even_in_another_folder(self) -> None:
        first = _Gate()
        ran: list[str] = []
        with (
            TempMediaFolder() as root,
            TempMediaFolder() as other,
            self._specs(first, self._later(ran)),
            patch.object(job_manager._resources.compute_slots, "slots", 1),
        ):
            running = job_manager.queue_job("find_duplicates", root)
            first.started.wait(5)
            waiting = job_manager.queue_job("check_quality", other)

            time.sleep(0.3)
            self.assertEqual(job_manager.get_job(waiting.id).status, "queued")
            self.assertEqual(ran, [])

            first.release.set()
            wait_for_job(running.id)
            self.assertEqual(wait_for_job(waiting.id).status, "completed")

        self.assertEqual(ran, ["later"])

    def test_other_jobs_do_not_wait_for_a_compute_slot(self) -> None:
        first = _Gate()
        ran: list[str] = []
        with (
            TempMediaFolder() as root,
            TempMediaFolder() as other,
            self._specs(first, self._later(ran)),
            patch.object(job_manager._resources.compute_slots, "slots", 1),
        ):
            running = job_manager.queue_job("find_duplicates", root)
            first.started.wait(5)

            elsewhere = job_manager.queue_job("set_captions", other, caption="x", overwrite=True)
            self.assertEqual(wait_for_job(elsewhere.id).status, "completed")
            first.release.set()
            wait_for_job(running.id)

        self.assertEqual(ran, ["later"])

    def test_a_job_cancelled_while_waiting_for_a_slot_never_runs(self) -> None:
        first = _Gate()
        ran: list[str] = []
        with (
            TempMediaFolder() as root,
            TempMediaFolder() as other,
            self._specs(first, self._later(ran)),
            patch.object(job_manager._resources.compute_slots, "slots", 1),
        ):
            running = job_manager.queue_job("find_duplicates", root)
            first.started.wait(5)
            waiting = job_manager.queue_job("check_quality", other)

            job_manager.cancel_job(waiting.id)
            self.assertEqual(wait_for_job(waiting.id).status, "cancelled")
            first.release.set()
            wait_for_job(running.id)

        self.assertEqual(ran, [])


class JobManagerLifecycleTests(unittest.TestCase):
    def setUp(self) -> None:
        reset_job_manager()

    def test_delete_job_removes_memory_and_store(self) -> None:
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Describe the scene.")
            media = write_media(root, "photo.png")
            write_txt_caption(media, "Draft.")

            with patch(
                "dataforge.modules.captions.operations.auto_caption.complete_caption",
                return_value=None,
            ):
                job = job_manager.queue_job("auto_caption", root, thinking="medium")
                wait_for_job(job.id)

            self.assertTrue(job_manager.delete_job(job.id))
            self.assertIsNone(job_manager.get_job(job.id))
            self.assertIsNone(get_job_from_store(job.id))

    def test_delete_all_jobs_clears_persisted_jobs(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "photo.png", text_chunks={"comment": "secret"})

            job = job_manager.queue_job("strip_metadata", root)
            wait_for_job(job.id)

            deleted_count = job_manager.delete_all_jobs()
            self.assertGreaterEqual(deleted_count, 1)
            self.assertEqual(job_manager.list_jobs(), [])


def _revision(record: dict[str, object]) -> int:
    revision = record["revision"]
    assert isinstance(revision, int)
    return revision


class JobRevisionTests(unittest.TestCase):
    def setUp(self) -> None:
        reset_job_manager()
        self.job = Job(id=uuid.uuid4().hex, folder=r"C:\Photos", job_type="resize")
        with job_manager._lock:
            job_manager._jobs[self.job.id] = self.job
        publish = patch("dataforge.engine.announcing.events.publish")
        self.published = publish.start()
        self.addCleanup(publish.stop)

    def _save(self, **changes: object) -> None:
        for name, value in changes.items():
            setattr(self.job, name, value)
        with job_manager._lock:
            job_manager._save_snapshot(self.job.id, self.job.to_dict())

    def _pushed(self, event_type: str) -> list[dict[str, object]]:
        return [
            call.args[0]
            for call in self.published.call_args_list
            if call.args[0]["type"] == event_type
        ]

    def test_every_save_stamps_a_higher_revision_and_stores_it(self) -> None:
        self._save(status="queued")
        first = self.job.revision
        self._save(status="running")

        self.assertGreater(self.job.revision, first)
        stored = get_job_from_store(self.job.id)
        assert stored is not None
        self.assertEqual(stored["revision"], self.job.revision)
        self.assertEqual(self._pushed("job")[-1]["job"]["revision"], self.job.revision)

    def test_the_list_snapshot_revision_is_above_every_saved_job(self) -> None:
        self._save(status="running")

        self.assertGreater(job_manager.snapshot_revision(), self.job.revision)

    def test_thinned_progress_is_neither_stored_nor_pushed_but_listed_from_memory(self) -> None:
        self._save(status="running", processed=0)
        pushed_before = len(self._pushed("job"))

        with patch("dataforge.engine.announcing.JOB_EVENT_MIN_INTERVAL_SECONDS", 60):
            self._save(processed=5)

        stored = get_job_from_store(self.job.id)
        assert stored is not None
        self.assertEqual(stored["processed"], 0)
        self.assertEqual(len(self._pushed("job")), pushed_before)
        listed = next(job for job in job_manager.list_jobs() if job.id == self.job.id)
        self.assertEqual(listed.processed, 5)
        self.assertGreater(listed.revision, _revision(stored))

    def test_a_status_change_is_stored_inside_the_thinning_interval(self) -> None:
        self._save(status="running")

        with patch("dataforge.engine.announcing.JOB_EVENT_MIN_INTERVAL_SECONDS", 60):
            self._save(status="completed")

        stored = get_job_from_store(self.job.id)
        assert stored is not None
        self.assertEqual(stored["status"], "completed")
        self.assertEqual(self._pushed("job")[-1]["job"]["status"], "completed")

    def test_deleting_a_job_pushes_its_id_with_a_newer_revision(self) -> None:
        self._save(status="completed")

        self.assertTrue(job_manager.delete_job(self.job.id))

        [removed] = self._pushed("jobs_removed")
        self.assertEqual(removed["ids"], [self.job.id])
        self.assertGreater(_revision(removed), self.job.revision)

    def test_deleting_every_job_pushes_every_id(self) -> None:
        self._save(status="completed")
        save_job_row = {**self.job.to_dict(), "id": "stored-only", "status": "completed"}
        jobs_store.save_job(save_job_row)

        job_manager.delete_all_jobs()

        [removed] = self._pushed("jobs_removed")
        self.assertCountEqual(removed["ids"], [self.job.id, "stored-only"])

    def test_pruning_pushes_the_pruned_ids(self) -> None:
        self._save(status="completed", finished_at="2000-01-01T00:00:00+00:00")

        self.assertEqual(job_manager.prune_finished(1), 1)

        [removed] = self._pushed("jobs_removed")
        self.assertEqual(removed["ids"], [self.job.id])

    def test_deleting_nothing_pushes_nothing(self) -> None:
        with job_manager._lock:
            job_manager._jobs.clear()

        job_manager.delete_all_jobs()
        job_manager.prune_finished(1)

        self.assertEqual(self._pushed("jobs_removed"), [])

    def test_recovering_stale_jobs_stamps_a_newer_revision(self) -> None:
        """A pre-restart "running" frame must not outrank the recovered row."""
        self._save(status="running")

        jobs_store.recover_stale_jobs()

        stored = get_job_from_store(self.job.id)
        assert stored is not None
        self.assertEqual(stored["status"], "interrupted")
        self.assertGreater(_revision(stored), self.job.revision)


class JobOutcomeNotificationTests(unittest.TestCase):
    def setUp(self) -> None:
        reset_job_manager()
        init_notifications_table()
        clear_notifications_for_tests()
        # Deleted ids are never written again.
        self.job_id = uuid.uuid4().hex

    def _snapshot(self, status: str) -> dict[str, object]:
        return {
            "id": self.job_id,
            "folder": r"C:\Photos",
            "folder_name": "Photos",
            "job_type": "auto_caption",
            "status": status,
            "total": 3,
            "processed": 3,
            "stats": {"success": 3},
            "created_at": "2026-01-01T00:00:00.000Z",
        }

    def _publish(self, status: str) -> None:
        with job_manager._lock:
            job_manager._jobs.setdefault(
                self.job_id, Job(id=self.job_id, folder=r"C:\Photos", job_type="auto_caption")
            )
            job_manager._save_snapshot(self.job_id, self._snapshot(status))

    def test_reaching_a_terminal_status_records_one_notification(self) -> None:
        self._publish("running")
        self._publish("completed")

        stored = list_notifications()
        self.assertEqual(len(stored), 1)
        self.assertEqual(stored[0]["message"], 'Auto-caption completed in "Photos".')
        self.assertEqual(stored[0]["source"], "job")
        self.assertEqual(stored[0]["job_id"], self.job_id)

    def test_republishing_the_same_terminal_status_records_nothing_further(self) -> None:
        self._publish("running")
        self._publish("completed")

        with patch("dataforge.engine.announcing.JOB_EVENT_MIN_INTERVAL_SECONDS", 0):
            self._publish("completed")
            self._publish("completed")

        self.assertEqual(len(list_notifications()), 1)

    def test_a_job_whose_first_snapshot_is_terminal_announces_nothing(self) -> None:
        self._publish("completed")

        self.assertEqual(list_notifications(), [])

    def test_progress_transitions_announce_nothing(self) -> None:
        self._publish("queued")
        self._publish("running")

        self.assertEqual(list_notifications(), [])

    def test_a_finished_job_survives_the_feed_being_unwritable(self) -> None:
        self._publish("running")

        with patch(
            "dataforge.engine.notifications.record_notification",
            side_effect=RuntimeError("database is locked"),
        ):
            self._publish("completed")

        self.assertEqual(list_notifications(), [])

    def test_a_job_cut_off_by_a_restart_is_announced_once(self) -> None:
        job = Job(id=self.job_id, folder=r"C:\Photos", job_type="auto_caption", status="running")
        jobs_store.save_job(job.to_dict())

        job_manager.initialize()
        job_manager.initialize()

        [stored] = list_notifications()
        self.assertEqual(stored["variant"], "danger")
        self.assertEqual(
            stored["message"],
            'Auto-caption failed in "Photos": Job interrupted when the server restarted.',
        )
        self.assertEqual(stored["job_id"], self.job_id)

    def test_a_restart_repairs_the_folder_of_a_job_it_cut_off(self) -> None:
        repaired: list[Path] = []
        started = Job(
            id=self.job_id,
            folder=r"C:\Photos",
            job_type="batch_rename",
            status="running",
            started_at="2026-01-01T00:00:01.000Z",
        )
        never_started = Job(
            id=uuid.uuid4().hex, folder=r"C:\Videos", job_type="batch_rename", status="queued"
        )
        jobs_store.save_job(started.to_dict())
        jobs_store.save_job(never_started.to_dict())
        rename_op = replace(get_default_catalog().get("batch_rename"), recover=repaired.append)

        with _patch_catalog_ops({"batch_rename": rename_op}):
            job_manager.initialize()

        # The store normalizes folders; on POSIX this Windows path resolves under the cwd.
        self.assertEqual(repaired, [normalize_user_path(r"C:\Photos")])

    def test_a_failed_repair_does_not_stop_the_start(self) -> None:
        cut_off = Job(
            id=self.job_id,
            folder=r"C:\Photos",
            job_type="batch_rename",
            status="running",
            started_at="2026-01-01T00:00:01.000Z",
        )
        jobs_store.save_job(cut_off.to_dict())

        def fail(_folder: Path) -> None:
            raise OSError("The drive is gone")

        rename_op = replace(get_default_catalog().get("batch_rename"), recover=fail)
        with (
            _patch_catalog_ops({"batch_rename": rename_op}),
            self.assertLogs("dataforge.engine.manager", "ERROR"),
        ):
            job_manager.initialize()

        self.assertEqual(len(list_notifications()), 1)


class JobQueueMutualExclusionAndResumeTests(unittest.TestCase):
    def _wait_for_terminal(self, manager: JobManager, job_id: str, timeout: float = 5.0) -> str:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            job = manager.get_job(job_id)
            if job is not None and job.status not in {"queued", "running"}:
                return job.status
            time.sleep(0.01)
        self.fail(f"Job {job_id} did not finish within {timeout}s")

    def test_cancelling_queued_workflow_step_cancels_following_steps(self) -> None:
        manager = JobManager()
        with TempMediaFolder() as root:
            write_media(root, "photo.png")
            folder_key = str(root.resolve())
            running = Job(id="r1", folder=folder_key, job_type="set_captions", status="running")
            step1 = Job(
                id="s1",
                folder=folder_key,
                job_type="set_captions",
                status="queued",
                workflow_run={"id": "wf1", "name": "WF", "step": 1, "steps": 2},
            )
            step2 = Job(
                id="s2",
                folder=folder_key,
                job_type="set_captions",
                status="queued",
                workflow_run={"id": "wf1", "name": "WF", "step": 2, "steps": 2},
            )
            e1, e2 = threading.Event(), threading.Event()
            manager._jobs = {"r1": running, "s1": step1, "s2": step2}
            manager._cancel_flags = {"r1": threading.Event(), "s1": e1, "s2": e2}
            manager._queue.active_worker[folder_key] = "r1"
            set_op = get_default_catalog().get("set_captions")
            manager._queue.queues[folder_key] = [
                _QueuedRun(
                    set_op,
                    "s1",
                    root.resolve(),
                    e1,
                    Scope(folder=root.resolve()),
                    set_op.settings(),
                ),
                _QueuedRun(
                    set_op,
                    "s2",
                    root.resolve(),
                    e2,
                    Scope(folder=root.resolve()),
                    set_op.settings(),
                ),
            ]

            manager.cancel_job("s1")

            self.assertEqual(manager.get_job("s1").status, "cancelled")  # type: ignore[union-attr]
            self.assertEqual(manager.get_job("s2").status, "cancelled")  # type: ignore[union-attr]
            self.assertTrue(e2.is_set())

    def test_delete_running_job_blocks_parallel_run_and_lets_later_job_execute(self) -> None:
        manager = JobManager()
        started_first = threading.Event()
        release_first = threading.Event()
        active_now = 0
        max_concurrent = 0
        lock = threading.Lock()
        ran: list[str] = []

        def run_stub(folder: Path, *, tag: str, should_cancel=None, on_progress=None):
            nonlocal active_now, max_concurrent
            with lock:
                active_now += 1
                max_concurrent = max(max_concurrent, active_now)
                ran.append(tag)
            try:
                if tag == "first":
                    started_first.set()
                    release_first.wait(timeout=5.0)
                return {"total": 1, "processed": 1, "stats": {"success": 1}, "results": []}
            finally:
                with lock:
                    active_now -= 1

        op = replace(
            get_default_catalog().get("set_captions"),
            prepare=None,
            run=_op_run_adapter(run_stub),
        )

        with TempMediaFolder() as root, _patch_catalog_ops({"set_captions": op}):
            first = manager.queue_job("set_captions", root, tag="first")
            self.assertTrue(started_first.wait(timeout=3.0))

            before = manager.queue_job("set_captions", root, tag="before")
            self.assertEqual(before.status, "queued")

            self.assertTrue(manager.delete_job(first.id))
            before_after = manager.get_job(before.id)
            assert before_after is not None
            self.assertEqual(before_after.status, "cancelled")

            after = manager.queue_job("set_captions", root, tag="after")
            self.assertEqual(after.status, "queued")
            time.sleep(0.05)
            self.assertEqual(ran, ["first"])

            release_first.set()
            status = self._wait_for_terminal(manager, after.id)

            self.assertEqual(status, "completed")
            self.assertEqual(max_concurrent, 1)
            self.assertEqual(ran, ["first", "after"])

    def test_delete_all_jobs_while_running_keeps_mutual_exclusion_for_next_job(self) -> None:
        manager = JobManager()
        started_first = threading.Event()
        release_first = threading.Event()
        active_now = 0
        max_concurrent = 0
        lock = threading.Lock()
        ran: list[str] = []

        def run_stub(folder: Path, *, tag: str, should_cancel=None, on_progress=None):
            nonlocal active_now, max_concurrent
            with lock:
                active_now += 1
                max_concurrent = max(max_concurrent, active_now)
                ran.append(tag)
            try:
                if tag == "first":
                    started_first.set()
                    release_first.wait(timeout=5.0)
                return {"total": 1, "processed": 1, "stats": {"success": 1}, "results": []}
            finally:
                with lock:
                    active_now -= 1

        op = replace(
            get_default_catalog().get("set_captions"),
            prepare=None,
            run=_op_run_adapter(run_stub),
        )

        with TempMediaFolder() as root, _patch_catalog_ops({"set_captions": op}):
            manager.queue_job("set_captions", root, tag="first")
            self.assertTrue(started_first.wait(timeout=3.0))

            manager.delete_all_jobs()

            nxt = manager.queue_job("set_captions", root, tag="next")
            self.assertEqual(nxt.status, "queued")
            time.sleep(0.05)
            self.assertEqual(ran, ["first"])

            release_first.set()
            status = self._wait_for_terminal(manager, nxt.id)

            self.assertEqual(status, "completed")
            self.assertEqual(max_concurrent, 1)
            self.assertEqual(ran, ["first", "next"])

    def test_resume_workflow_concurrent_calls_only_resume_once_and_register_error_keeps_history(
        self,
    ) -> None:
        manager = JobManager()
        with TempMediaFolder() as root:
            write_media(root, "photo.png")

            def fail_first(_folder: Path, **_params: object) -> dict[str, object]:
                raise RuntimeError("step 1 boom")

            base_strip = get_default_catalog().get("strip_metadata")
            fail_op = replace(base_strip, prepare=None, run=_op_run_adapter(fail_first))
            ok_op = replace(
                base_strip,
                prepare=None,
                run=_op_run_adapter(
                    lambda _f, **_p: {
                        "total": 1,
                        "processed": 1,
                        "stats": {"success": 1},
                        "results": [],
                    }
                ),
            )
            steps = [
                JobStep("strip_metadata", {}, settings={}),
                JobStep("strip_metadata", {}, settings={}),
            ]

            with _patch_catalog_ops({"strip_metadata": fail_op}):
                initial = manager.queue_workflow(root, steps, name="DemoWF")
                deadline = time.monotonic() + 5.0
                while time.monotonic() < deadline:
                    j1 = manager.get_job(initial[0].id)
                    j2 = manager.get_job(initial[1].id)
                    if j1 and j2 and j1.status == "failed" and j2.status == "cancelled":
                        break
                    time.sleep(0.01)
                self.assertEqual(manager.get_job(initial[0].id).status, "failed")  # type: ignore[union-attr]
                self.assertEqual(manager.get_job(initial[1].id).status, "cancelled")  # type: ignore[union-attr]

            with (
                _patch_catalog_ops({"strip_metadata": ok_op}),
                patch.object(manager, "_register_jobs", side_effect=RuntimeError("db full")),
            ):
                with self.assertRaisesRegex(RuntimeError, "db full"):
                    manager.resume_workflow(initial[0].id)
            self.assertIsNotNone(manager.get_job(initial[1].id))

            barrier = threading.Barrier(2)
            outcomes: list[object] = []
            out_lock = threading.Lock()

            def try_resume() -> None:
                barrier.wait(timeout=3.0)
                try:
                    resumed = manager.resume_workflow(initial[0].id)
                    with out_lock:
                        outcomes.append(resumed)
                except WorkflowResumeError as exc:
                    with out_lock:
                        outcomes.append(exc)

            with _patch_catalog_ops({"strip_metadata": ok_op}):
                t1 = threading.Thread(target=try_resume)
                t2 = threading.Thread(target=try_resume)
                t1.start()
                t2.start()
                t1.join(timeout=5.0)
                t2.join(timeout=5.0)

                lists = [o for o in outcomes if isinstance(o, list)]
                errors = [o for o in outcomes if isinstance(o, WorkflowResumeError)]
                self.assertEqual(len(lists), 1)
                self.assertEqual(len(errors), 1)
                self.assertEqual(len(lists[0]), 2)
                for job in lists[0]:
                    self._wait_for_terminal(manager, job.id)

    def test_queued_run_context_receives_live_changes_and_compute(self) -> None:
        seen: dict[str, tuple[object, object]] = {}

        def prepare(ctx: RunContext, _scope: Scope, _s: EmptyJobSettings) -> None:
            seen["prepare"] = (ctx.changes, ctx.compute)

        def run(ctx: RunContext, _scope: Scope, _s: EmptyJobSettings, _p: object) -> RunResult:
            seen["run"] = (ctx.changes, ctx.compute)
            return RunResult(total=1, processed=1, stats={"success": 1})

        catalog = OperationCatalog(
            [
                Operation(
                    id="strip_metadata",
                    label="Strip metadata",
                    settings=EmptyJobSettings,
                    plan=lambda _c, _sc, _s: OperationPlan(),
                    prepare=prepare,
                    run=run,
                    verdict=lambda _stats, _gen: Verdict(status="completed"),
                )
            ]
        )
        changes = Changes()
        compute = InlineComputePool()
        manager = JobManager(catalog=catalog, changes=changes, compute=compute)

        with TempMediaFolder() as root:
            write_media(root, "photo.png")
            run_handle = manager.start("strip_metadata", Scope(folder=root), EmptyJobSettings())
            self._wait_for_terminal(manager, run_handle.id)

        self.assertIs(seen["prepare"][0], changes)
        self.assertIs(seen["prepare"][1], compute)
        self.assertIs(seen["run"][0], changes)
        self.assertIs(seen["run"][1], compute)

    def test_verdict_warning_and_lets_next_start_drive_response_and_queue(self) -> None:
        second_started = threading.Event()
        hold_first = threading.Event()
        first_entered = threading.Event()

        def run(ctx: RunContext, _scope: Scope, _s: EmptyJobSettings, _p: object) -> RunResult:
            if ctx.legacy_params and ctx.legacy_params.get("block"):
                first_entered.set()
                hold_first.wait(timeout=5.0)
                return RunResult(total=2, processed=2, stats={"warn_stop": 1})
            if ctx.legacy_params and ctx.legacy_params.get("warn_continue"):
                first_entered.set()
                hold_first.wait(timeout=5.0)
                return RunResult(total=2, processed=2, stats={"warn_ok": 1})
            second_started.set()
            return RunResult(total=1, processed=1, stats={"success": 1})

        def verdict(stats: dict[str, int], _generates: bool) -> Verdict:
            if stats.get("warn_stop"):
                return Verdict(
                    status="completed",
                    warning="2 files had unreadable metadata.",
                    lets_next_start=False,
                )
            if stats.get("warn_ok"):
                return Verdict(
                    status="completed",
                    warning="1 file had a minor warning.",
                    lets_next_start=True,
                )
            return Verdict(status="completed", lets_next_start=True)

        catalog = OperationCatalog(
            [
                Operation(
                    id="strip_metadata",
                    label="Strip metadata",
                    settings=EmptyJobSettings,
                    plan=lambda _c, _sc, _s: OperationPlan(),
                    run=run,
                    verdict=verdict,
                )
            ]
        )
        manager = JobManager(catalog=catalog)

        with TempMediaFolder() as root:
            # lets_next_start=False stops the folder queue and surfaces Verdict.warning.
            j1 = manager.queue_job("strip_metadata", root, block=True)
            self.assertTrue(first_entered.wait(timeout=5.0))
            j2 = manager.queue_job("strip_metadata", root)
            hold_first.set()

            self.assertEqual(self._wait_for_terminal(manager, j1.id), "completed")
            self.assertEqual(self._wait_for_terminal(manager, j2.id), "cancelled")
            self.assertFalse(second_started.is_set())

            done1 = manager.get_job(j1.id)
            assert done1 is not None
            self.assertEqual(done1.warning, "2 files had unreadable metadata.")
            self.assertIs(done1.lets_next_start, False)
            self.assertEqual(
                done1.to_run(catalog=catalog).warning, "2 files had unreadable metadata."
            )
            resp1 = job_outcome.job_response(
                done1.to_summary_dict(catalog=catalog), rules=catalog.outcome_rules()
            )
            self.assertEqual(resp1.warning, "2 files had unreadable metadata.")
            self.assertFalse(resp1.finished_cleanly)

            # lets_next_start=True with a warning lets the next queued job run.
            first_entered.clear()
            hold_first.clear()
            j3 = manager.queue_job("strip_metadata", root, warn_continue=True)
            self.assertTrue(first_entered.wait(timeout=5.0))
            j4 = manager.queue_job("strip_metadata", root)
            hold_first.set()

            self.assertEqual(self._wait_for_terminal(manager, j3.id), "completed")
            self.assertEqual(self._wait_for_terminal(manager, j4.id), "completed")
            self.assertTrue(second_started.is_set())
            done3 = manager.get_job(j3.id)
            assert done3 is not None
            resp3 = job_outcome.job_response(
                done3.to_summary_dict(catalog=catalog), rules=catalog.outcome_rules()
            )
            self.assertEqual(resp3.warning, "1 file had a minor warning.")
            self.assertTrue(resp3.finished_cleanly)

    def test_start_chain_validates_step_settings_step_last_and_sets_as_step(self) -> None:
        manager = JobManager(catalog=get_default_catalog())

        with TempMediaFolder() as root:
            write_media(root, "photo.png")

            # step_settings=None (comfy_showcase) is rejected.
            with self.assertRaisesRegex(ValueError, "cannot be used as a workflow step"):
                manager.start_chain(
                    root,
                    [("comfy_showcase", ComfyShowcaseJobSettings(), "stop")],
                    "Bad showcase",
                )

            # step_last=True (batch_rename) is rejected when not the last step.
            with self.assertRaisesRegex(ValueError, "must be the last step"):
                manager.start_chain(
                    root,
                    [
                        ("batch_rename", BatchRenameJobSettings(stem="item"), "stop"),
                        ("strip_metadata", EmptyJobSettings(), "stop"),
                    ],
                    "Bad order",
                )

            # Explicitly setting generate-only fields on comfy_run is rejected against step_settings.
            with self.assertRaisesRegex(ValueError, "step settings do not accept"):
                manager.start_chain(
                    root,
                    [
                        (
                            "comfy_run",
                            ComfyRunRunSettings(preset="edit", mode="generate", count=2),
                            "stop",
                        )
                    ],
                    "Bad comfy step",
                )

            # Valid ComfyEditJobSettings passes Scope(as_step=True) without hardcoding.
            seen_scopes: list[Scope] = []

            def run_comfy(_ctx: RunContext, scope: Scope, _settings, _prepared) -> RunResult:
                seen_scopes.append(scope)
                return RunResult(total=1, processed=1, stats={"success": 1})

            comfy_op = replace(
                get_default_catalog().get("comfy_run"),
                prepare=None,
                run=run_comfy,
            )
            rename_op = replace(
                get_default_catalog().get("batch_rename"),
                prepare=None,
                run=lambda *_a: RunResult(total=1, processed=1, stats={"success": 1}),
            )
            with _patch_catalog_ops({"comfy_run": comfy_op, "batch_rename": rename_op}):
                runs = manager.start_chain(
                    root,
                    [
                        ("comfy_run", ComfyEditJobSettings(preset="upscale"), "stop"),
                        ("batch_rename", BatchRenameJobSettings(stem="item"), "stop"),
                    ],
                    "Upscale and rename",
                )
                for run_handle in runs:
                    self.assertEqual(self._wait_for_terminal(manager, run_handle.id), "completed")

            self.assertEqual(len(seen_scopes), 1)
            self.assertIs(seen_scopes[0].as_step, True)

    def test_persists_verdict_warning_and_lets_next_start_in_sqlite(self) -> None:
        catalog = create_catalog()
        custom_op = replace(
            catalog.get("strip_metadata"),
            prepare=None,
            run=lambda _ctx, _scope, _s, _p: RunResult(
                total=2, processed=2, stats={"total": 2, "success": 1, "busy": 1}
            ),
            verdict=lambda _stats, _gen: Verdict(
                status="completed",
                warning="1 file was busy and skipped.",
                lets_next_start=False,
            ),
        )
        manager = JobManager(catalog=catalog)
        with (
            TempMediaFolder() as root,
            patch.object(catalog, "get", return_value=custom_op),
            patch.object(catalog, "maybe_get", return_value=custom_op),
        ):
            write_media(root, "photo.png")
            run_handle = manager.start("strip_metadata", Scope(folder=root), EmptyJobSettings())
            self.assertEqual(self._wait_for_terminal(manager, run_handle.id), "completed")

            # Simulate a restart by dropping in-memory jobs and reloading directly from SQLite.
            with manager._lock:
                manager._jobs.clear()

            reloaded = manager.get_job(run_handle.id)
            assert reloaded is not None
            self.assertEqual(reloaded.warning, "1 file was busy and skipped.")
            self.assertIs(reloaded.lets_next_start, False)
            summary = reloaded.to_summary_dict()
            self.assertEqual(summary["warning"], "1 file was busy and skipped.")
            self.assertIs(summary["finished_cleanly"], False)

    def test_start_chain_rejects_generating_step_and_clear_memory_resets_queues(self) -> None:
        catalog = create_catalog()
        gen_op = replace(catalog.get("strip_metadata"), generates=lambda _s: True)
        manager = JobManager(catalog=catalog)
        with (
            TempMediaFolder() as root,
            patch.object(catalog, "get", return_value=gen_op),
        ):
            with self.assertRaisesRegex(ValueError, "generates new files"):
                manager.start_chain(root, [("strip_metadata", EmptyJobSettings(), "stop")], "Gen")

        manager._jobs["j1"] = Job(id="j1", folder="/tmp", job_type="strip_metadata")
        manager._queue.active_worker["/tmp"] = "j1"
        manager._cancel_flags["j1"] = threading.Event()
        manager.clear_memory_for_tests()
        self.assertEqual(manager._jobs, {})
        self.assertEqual(manager._queue.queues, {})
        self.assertEqual(manager._queue.active_worker, {})
        self.assertEqual(manager._cancel_flags, {})


if __name__ == "__main__":
    unittest.main()
