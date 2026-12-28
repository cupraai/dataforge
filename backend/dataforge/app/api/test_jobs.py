from __future__ import annotations

import unittest
import uuid
from contextlib import suppress
from dataclasses import replace
from functools import partial
from unittest.mock import patch
from urllib.parse import quote

from dataforge.app.api._test_client import client, context
from dataforge.app.catalog import OperationCatalog
from dataforge.engine.manager import Job
from dataforge.engine.store import get_job as _get_job_from_store
from dataforge.engine.store import save_job as _save_job
from dataforge.modules.captions.files import restore_caption
from dataforge.modules.captions.operations.set_captions import (
    run_set_captions_job as _run_set_captions_job,
)
from dataforge.platform.files.write import write_bytes_atomic
from testing_fixtures import (
    ProcessKilled,
    TempMediaFolder,
    reset_job_manager,
    stub_served_model,
    wait_for_job,
    write_media,
    write_sysprompt,
    write_txt_caption,
)

job_manager = context.engine
get_job_from_store = partial(_get_job_from_store, context.db)
save_job = partial(_save_job, context.db)
run_set_captions_job = partial(_run_set_captions_job, changes=context.changes)


def get_default_catalog():
    return context.catalog


# Longer than ``DRAFT_CAPTION_THRESHOLD``.
CAPTION = (
    "A red car is parked on a gravel driveway beside a low stone wall, with a row of "
    "birch trees behind it and a wooden gate standing open at the far end. Late "
    "afternoon light rakes across the gravel and throws long shadows toward the "
    "camera, and a bicycle leans against the wall on the left."
)


def setUpModule() -> None:
    stub_served_model()


class JobsEndpointTests(unittest.TestCase):
    def setUp(self) -> None:
        reset_job_manager()

    def test_lists_jobs_globally(self) -> None:
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Describe the scene.")
            media = write_media(root, "photo.png")
            write_txt_caption(media, "Draft.")

            with patch(
                "dataforge.modules.captions.operations.auto_caption.complete_caption",
                return_value=None,
            ):
                started = client.post(
                    f"/api/operations/auto_caption/start?path={quote(str(root))}", json={}
                )
                job_id = started.json()["id"]
                finished = wait_for_job(job_id)

            self.assertEqual(finished.status, "failed")

            listed = client.get("/api/jobs")
            self.assertEqual(listed.status_code, 200)
            payload = listed.json()
            matching = next(job for job in payload["jobs"] if job["id"] == job_id)
            self.assertEqual(matching["status"], "failed")
            # Must ignore this finished job and stale rows.
            self.assertEqual(payload["active_count"], 0)
            self.assertTrue(all(job["revision"] < payload["revision"] for job in payload["jobs"]))

    def test_job_list_omits_per_file_results(self) -> None:
        """Results never ride the polled list."""
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Describe the scene.")
            write_txt_caption(write_media(root, "photo.png"), "Draft.")

            with patch(
                "dataforge.modules.captions.operations.auto_caption.complete_caption",
                return_value=CAPTION,
            ):
                started = client.post(
                    f"/api/operations/auto_caption/start?path={quote(str(root))}", json={}
                )
                job_id = started.json()["id"]
                wait_for_job(job_id)

            for payload in (
                next(job for job in client.get("/api/jobs").json()["jobs"] if job["id"] == job_id),
                client.get(f"/api/jobs/{job_id}").json(),
                client.get(f"/api/jobs/folder-latest?path={quote(str(root))}").json(),
            ):
                self.assertNotIn("results", payload)

    def test_job_results_endpoint_serves_the_per_file_detail(self) -> None:
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Describe the scene.")
            write_txt_caption(write_media(root, "photo.png"), "Draft.")

            with patch(
                "dataforge.modules.captions.operations.auto_caption.complete_caption",
                return_value=CAPTION,
            ):
                started = client.post(
                    f"/api/operations/auto_caption/start?path={quote(str(root))}", json={}
                )
                job_id = started.json()["id"]
                wait_for_job(job_id)

            response = client.get(f"/api/jobs/{job_id}/results")
            self.assertEqual(response.status_code, 200)
            payload = response.json()
            self.assertEqual(payload["job_id"], job_id)
            self.assertEqual(
                [(result["name"], result["description"]) for result in payload["results"]],
                [("photo.png", CAPTION)],
            )

    def test_job_results_come_from_the_store_when_memory_has_no_such_job(self) -> None:
        """A stored-only job still answers."""
        save_job(
            {
                "id": "stored-only",
                "folder": r"C:\datasets\sample",
                "job_type": "auto_caption",
                "status": "completed",
                "total": 1,
                "processed": 1,
                "stats": {"success": 1},
                "results": [{"path": "a.png", "name": "a.png", "status": "success"}],
                "created_at": "2026-01-01T00:00:00+00:00",
            }
        )

        payload = client.get("/api/jobs/stored-only/results").json()
        self.assertEqual([result["name"] for result in payload["results"]], ["a.png"])

    def test_job_results_are_404_for_an_unknown_job(self) -> None:
        self.assertEqual(client.get("/api/jobs/does-not-exist/results").status_code, 404)

    def test_delete_single_job(self) -> None:
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Describe the scene.")
            media = write_media(root, "photo.png")
            write_txt_caption(media, "Draft.")

            # Finished under the patch, so no real server is reached.
            with patch(
                "dataforge.modules.captions.operations.auto_caption.complete_caption",
                return_value=CAPTION,
            ):
                started = client.post(
                    f"/api/operations/auto_caption/start?path={quote(str(root))}", json={}
                )
                job_id = started.json()["id"]
                wait_for_job(job_id)

            deleted = client.delete(f"/api/jobs/{job_id}")
            self.assertEqual(deleted.status_code, 200)
            self.assertEqual(deleted.json()["deleted_count"], 1)
            self.assertIsNone(get_job_from_store(job_id))

            missing = client.get(f"/api/jobs/{job_id}")
            self.assertEqual(missing.status_code, 404)

    def test_delete_all_jobs_removes_more_than_one_page(self) -> None:
        for index in range(120):
            _stored(
                f"bulk-{index:03}", created_at=f"2026-01-01T00:{index // 60:02}:{index % 60:02}"
            )

        self.assertEqual(client.delete("/api/jobs").json()["deleted_count"], 120)
        self.assertEqual(client.get("/api/jobs").json()["total"], 0)


def _stored(
    job_id: str,
    *,
    folder: str = r"C:\datasets\sample",
    job_type: str = "auto_caption",
    status: str = "completed",
    created_at: str = "2026-01-01T00:00:00+00:00",
) -> None:
    save_job(
        {
            "id": job_id,
            "folder": folder,
            "job_type": job_type,
            "status": status,
            "created_at": created_at,
        }
    )


def _ids(query: str = "") -> list[str]:
    return [job["id"] for job in client.get(f"/api/jobs{query}").json()["jobs"]]


class JobSettingsTests(unittest.TestCase):
    def setUp(self) -> None:
        reset_job_manager()

    def test_a_started_job_keeps_its_settings_without_the_paths(self) -> None:
        with TempMediaFolder() as root:
            chosen = write_media(root, "lake.png")
            started = client.post(
                f"/api/operations/set_captions/start?path={quote(str(root))}",
                json={
                    "settings": {"caption": "A lake.", "overwrite": True},
                    "paths": [str(chosen)],
                },
            )
            self.assertEqual(started.status_code, 200, started.text)
            job_id = started.json()["id"]
            wait_for_job(job_id)
            listed = client.get("/api/jobs").json()["jobs"]

        [job] = [job for job in listed if job["id"] == job_id]
        self.assertEqual(job["settings"]["caption"], "A lake.")
        self.assertIs(job["settings"]["overwrite"], True)
        self.assertNotIn("paths", job["settings"])


class JobHistoryTests(unittest.TestCase):
    def setUp(self) -> None:
        reset_job_manager()

    def tearDown(self) -> None:
        reset_job_manager()

    def test_a_second_run_for_the_same_folder_and_type_keeps_the_first(self) -> None:
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Describe the scene.")
            write_txt_caption(write_media(root, "photo.png"), "Draft.")

            job_ids = []
            with patch(
                "dataforge.modules.captions.operations.auto_caption.complete_caption",
                return_value=None,
            ):
                for _ in range(2):
                    started = client.post(
                        f"/api/operations/auto_caption/start?path={quote(str(root))}", json={}
                    )
                    job_ids.append(started.json()["id"])
                    wait_for_job(job_ids[-1])

            self.assertEqual(set(_ids()), set(job_ids))
            self.assertIsNotNone(get_job_from_store(job_ids[0]))

    def test_restarting_the_manager_keeps_earlier_runs(self) -> None:
        _stored("older", created_at="2026-01-01T00:00:00+00:00")
        _stored("newer", created_at="2026-01-02T00:00:00+00:00")

        job_manager.initialize()

        self.assertEqual(_ids(), ["newer", "older"])

    def test_filters_by_type_status_and_folder(self) -> None:
        _stored("caption", job_type="auto_caption", status="completed")
        _stored("mark", job_type="watermark", status="failed", folder=r"C:\datasets\other")
        _stored("halted", job_type="watermark", status="interrupted")
        _stored("cancelled", job_type="auto_caption", status="cancelled")

        self.assertEqual(set(_ids("?job_type=watermark")), {"mark", "halted"})
        self.assertEqual(set(_ids("?status=stopped")), {"halted", "cancelled"})
        self.assertEqual(_ids("?status=failed"), ["mark"])
        self.assertEqual(
            set(_ids(f"?folder={quote(r'C:\datasets\sample')}")), {"caption", "halted", "cancelled"}
        )
        self.assertEqual(_ids("?job_type=watermark&status=stopped"), ["halted"])

    def test_filters_by_several_types(self) -> None:
        _stored("caption", job_type="auto_caption")
        _stored("mark", job_type="watermark")
        _stored("strip", job_type="strip_metadata")

        payload = client.get("/api/jobs?job_type=watermark&job_type=strip_metadata").json()

        self.assertEqual({job["id"] for job in payload["jobs"]}, {"mark", "strip"})
        self.assertEqual(payload["total"], 2)

    def test_pages_through_matching_jobs_with_a_total(self) -> None:
        for index in range(5):
            _stored(f"job-{index}", created_at=f"2026-01-0{index + 1}T00:00:00+00:00")

        first = client.get("/api/jobs?limit=2").json()
        second = client.get("/api/jobs?limit=2&offset=2").json()

        self.assertEqual([job["id"] for job in first["jobs"]], ["job-4", "job-3"])
        self.assertEqual([job["id"] for job in second["jobs"]], ["job-2", "job-1"])
        self.assertEqual(first["total"], 5)

    def test_the_active_count_ignores_the_filter(self) -> None:
        _stored("running", job_type="watermark", status="running")
        _stored("done", job_type="auto_caption", status="completed")

        payload = client.get("/api/jobs?job_type=auto_caption").json()

        self.assertEqual(payload["active_count"], 1)
        self.assertEqual(payload["total"], 1)

    def test_an_unknown_status_filter_is_rejected(self) -> None:
        self.assertEqual(client.get("/api/jobs?status=cancelled").status_code, 422)


#: Only a byte-exact undo gives these back.
LEGACY_CAPTION_BYTES = b"A lake.\r\nAt dawn."


class JobUndoTests(unittest.TestCase):
    def setUp(self) -> None:
        reset_job_manager()

    def _set_captions(self, root, caption: str) -> str:
        started = client.post(
            f"/api/operations/set_captions/start?path={quote(str(root))}",
            json={"settings": {"caption": caption, "overwrite": True}},
        )
        job_id = started.json()["id"]
        wait_for_job(job_id)
        return job_id

    def test_puts_back_the_exact_bytes_a_job_replaced_and_deletes_captions_it_created(self) -> None:
        with TempMediaFolder() as root:
            captioned = write_media(root, "lake.png")
            caption = captioned.with_suffix(".txt")

            caption.write_bytes(LEGACY_CAPTION_BYTES)
            bare = write_media(root, "field.png")
            job_id = self._set_captions(root, "Replaced.")
            self.assertTrue(client.get(f"/api/jobs/{job_id}").json()["undoable"])

            response = client.post(f"/api/jobs/{job_id}/undo")

            self.assertEqual(response.status_code, 200)
            self.assertCountEqual(response.json()["restored"], [str(captioned), str(bare)])
            self.assertEqual(caption.read_bytes(), LEGACY_CAPTION_BYTES)
            self.assertFalse(bare.with_suffix(".txt").exists())
            self.assertFalse(client.get(f"/api/jobs/{job_id}").json()["undoable"])

    def test_leaves_a_caption_edited_after_the_job(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "lake.png")
            write_txt_caption(media, "A lake.")
            job_id = self._set_captions(root, "Replaced.")
            write_txt_caption(media, "Edited by hand.")

            payload = client.post(f"/api/jobs/{job_id}/undo").json()

            self.assertEqual(payload["changed"], [str(media)])
            self.assertEqual(payload["restored"], [])
            self.assertEqual(
                media.with_suffix(".txt").read_text(encoding="utf-8").strip(), "Edited by hand."
            )

    def test_runs_once(self) -> None:
        with TempMediaFolder() as root:
            write_txt_caption(write_media(root, "lake.png"), "A lake.")
            job_id = self._set_captions(root, "Replaced.")
            client.post(f"/api/jobs/{job_id}/undo")

            again = client.post(f"/api/jobs/{job_id}/undo")

            self.assertEqual(again.status_code, 409)
            self.assertEqual(again.json()["code"], "job_undo_unavailable")

    def test_a_restore_that_failed_can_be_retried(self) -> None:
        with TempMediaFolder() as root:
            locked = write_media(root, "lake.png")
            write_txt_caption(locked, "A lake.")
            free = write_media(root, "field.png")
            write_txt_caption(free, "A field.")
            job_id = self._set_captions(root, "Replaced.")
            real_restore = restore_caption

            def restore_unless_locked(undo, *, change=None):
                if undo.media_path == locked:
                    raise PermissionError("The caption is in use")
                return real_restore(undo, change=change)

            with patch("dataforge.modules.captions.undo.restore_caption", restore_unless_locked):
                first = client.post(f"/api/jobs/{job_id}/undo").json()

            self.assertEqual(first["restored"], [str(free)])
            self.assertEqual([entry["path"] for entry in first["failed"]], [str(locked)])
            self.assertTrue(client.get(f"/api/jobs/{job_id}").json()["undoable"])

            # Edited after the first undo.
            write_txt_caption(free, "Edited by hand.")
            retry = client.post(f"/api/jobs/{job_id}/undo").json()

            self.assertEqual(retry, {"restored": [str(locked)], "changed": [], "failed": []})
            self.assertEqual(
                locked.with_suffix(".txt").read_text(encoding="utf-8").strip(), "A lake."
            )
            self.assertEqual(
                free.with_suffix(".txt").read_text(encoding="utf-8").strip(), "Edited by hand."
            )
            self.assertFalse(client.get(f"/api/jobs/{job_id}").json()["undoable"])

    def _undo(self, job_id: str) -> dict[str, object]:
        return client.post(f"/api/jobs/{job_id}/undo").json()

    def _caption(self, media) -> str:
        return media.with_suffix(".txt").read_text(encoding="utf-8").strip()

    def test_a_job_that_failed_partway_can_undo_what_it_wrote(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "lake.png")
            write_txt_caption(media, "A lake.")

            catalog = get_default_catalog()
            assert isinstance(catalog, OperationCatalog)
            base_op = catalog.get("set_captions")

            def write_then_fail(ctx, scope, settings, prepared):
                base_op.run(ctx, scope, settings, prepared)
                raise RuntimeError("The model server stopped answering")

            failing_op = replace(base_op, run=write_then_fail)
            with patch.dict(catalog._operations, {"set_captions": failing_op}):
                job_id = self._set_captions(root, "Replaced.")

            job = client.get(f"/api/jobs/{job_id}").json()
            self.assertEqual(job["status"], "failed")
            self.assertTrue(job["undoable"])
            self.assertEqual(self._undo(job_id)["restored"], [str(media)])
            self.assertEqual(self._caption(media), "A lake.")

    def test_a_job_the_server_died_in_can_undo_what_it_wrote(self) -> None:
        """Each write is on record before it lands, even the one the server died during."""
        with TempMediaFolder() as root:
            first = write_media(root, "a-field.png")
            write_txt_caption(first, "A field.")
            second = write_media(root, "b-lake.png")
            write_txt_caption(second, "A lake.")
            job = Job(
                id=uuid.uuid4().hex,
                folder=str(root),
                job_type="set_captions",
                status="running",
                started_at="2026-01-01T00:00:01.000Z",
            )
            save_job(job.to_dict())
            landed: list[object] = []

            def die_on_the_second_write(path, data) -> None:
                if landed:
                    raise ProcessKilled
                landed.append(path)
                write_bytes_atomic(path, data)

            from dataforge.modules.captions.undo import undo_record

            with (
                patch("dataforge.assets.changes.write_bytes_atomic", die_on_the_second_write),
                suppress(ProcessKilled),
            ):
                run_set_captions_job(
                    root,
                    caption="Replaced.",
                    overwrite=True,
                    journal=lambda undo: job_manager._journal_undo_record(
                        job.id, undo_record(undo)
                    ),
                )
            self.assertEqual(self._caption(first), "Replaced.")

            job_manager.initialize()

            self.assertTrue(client.get(f"/api/jobs/{job.id}").json()["undoable"])
            payload = self._undo(job.id)
            self.assertCountEqual(payload["restored"], [str(first), str(second)])
            self.assertEqual(self._caption(first), "A field.")
            self.assertEqual(self._caption(second), "A lake.")

    def test_an_auto_caption_run_can_be_undone(self) -> None:
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Describe the scene.")
            media = write_media(root, "photo.png")
            write_txt_caption(media, "Draft.")

            with patch(
                "dataforge.modules.captions.operations.auto_caption.complete_caption",
                return_value=CAPTION,
            ):
                started = client.post(
                    f"/api/operations/auto_caption/start?path={quote(str(root))}", json={}
                )
                job_id = started.json()["id"]
                wait_for_job(job_id)
            self.assertEqual(self._caption(media), CAPTION)

            self.assertEqual(self._undo(job_id)["restored"], [str(media)])
            self.assertEqual(self._caption(media), "Draft.")

    def test_a_restore_from_backup_can_be_undone(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "lake.png")
            write_txt_caption(media, "A lake.")
            backed_up = client.post(
                f"/api/operations/backup_captions/start?path={quote(str(root))}", json={}
            )
            wait_for_job(backed_up.json()["id"])
            write_txt_caption(media, "A lake at dawn.")

            started = client.post(
                f"/api/operations/restore_captions/start?path={quote(str(root))}", json={}
            )
            job_id = started.json()["id"]
            wait_for_job(job_id)
            self.assertEqual(self._caption(media), "A lake.")

            self.assertEqual(self._undo(job_id)["restored"], [str(media)])
            self.assertEqual(self._caption(media), "A lake at dawn.")

    def test_a_job_that_wrote_nothing_has_nothing_to_undo(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "photo.png")
            started = client.post(
                f"/api/operations/strip_metadata/start?path={quote(str(root))}", json={}
            )
            job_id = started.json()["id"]
            wait_for_job(job_id)

            self.assertFalse(client.get(f"/api/jobs/{job_id}").json()["undoable"])
            self.assertEqual(client.post(f"/api/jobs/{job_id}/undo").status_code, 409)


if __name__ == "__main__":
    unittest.main()
