from __future__ import annotations

import unittest
from dataclasses import replace
from functools import partial
from unittest.mock import patch
from urllib.parse import quote

from dataforge.app.api._test_client import client, context
from dataforge.app.catalog import OperationCatalog
from dataforge.app.operation_settings import get_automation_settings as _get_automation_settings
from dataforge.engine.operation import Operation, RunContext, RunResult, Scope, Verdict
from dataforge.engine.store import get_job as _get_job_from_store
from dataforge.engine.wire import OperationPlan
from dataforge.modules.captions.wire import SetCaptionsJobSettings
from dataforge.modules.editing.wire import StripMetadataJobSettings
from dataforge.modules.review.wire import FindDuplicatesJobSettings
from dataforge.workflows import saved as job_workflows
from dataforge.workflows.saved import (
    WORKFLOWS_KEY,
    TooManyWorkflowsError,
    WorkflowNameTakenError,
    WorkflowValidationError,
    validate_workflow_steps,
)
from dataforge.workflows.saved import (
    delete_workflow as _delete_workflow,
)
from dataforge.workflows.saved import (
    list_workflows as _list_workflows,
)
from dataforge.workflows.saved import (
    save_workflow as _save_workflow,
)
from dataforge.workflows.wire import EmptyJobSettings, Workflow
from testing_fixtures import TempMediaFolder, reset_job_manager, wait_for_job, write_media

job_manager = context.engine
get_automation_settings = partial(_get_automation_settings, context.db)
get_job_from_store = partial(_get_job_from_store, context.db)
list_workflows = partial(_list_workflows, context.db)
save_workflow = partial(_save_workflow, context.db)
delete_workflow = partial(_delete_workflow, context.db)


def get_default_catalog():
    return context.catalog


def _patch_catalog_ops(overrides: dict[str, Operation]):
    catalog = get_default_catalog()
    assert isinstance(catalog, OperationCatalog)
    return patch.dict(catalog._operations, overrides)


def _op_run(fn):
    def _run(ctx: RunContext, scope: Scope, _settings, _prepared) -> RunResult:
        raw = fn(
            scope.folder,
            selected_paths=scope.files,
            should_cancel=ctx.should_cancel,
            on_progress=ctx.on_progress,
            as_step=scope.as_step,
        )
        return RunResult(
            total=int(raw.get("total", 0)),
            processed=int(raw.get("processed", 0)),
            stats=dict(raw.get("stats", {})),
            results=list(raw.get("results", [])),
        )

    return _run


def _workflow(name: str, *job_types: str) -> Workflow:
    return Workflow.model_validate(
        {"name": name, "steps": [{"job_type": job_type} for job_type in job_types or ("resize",)]}
    )


def _names() -> list[str]:
    return [workflow.name for workflow in list_workflows().workflows]


def _clear() -> None:
    with context.db.get_connection() as conn:
        conn.execute("DELETE FROM preferences WHERE key = ?", (WORKFLOWS_KEY,))
        conn.commit()


class WorkflowStoreTests(unittest.TestCase):
    def tearDown(self) -> None:
        _clear()

    def test_saved_workflows_are_sorted_ignoring_case(self) -> None:
        save_workflow(_workflow("prep"))
        save_workflow(_workflow("Captions"))

        self.assertEqual(_names(), ["Captions", "prep"])

    def test_same_name_ignoring_case_replaces(self) -> None:
        save_workflow(_workflow("Prep", "resize"))
        save_workflow(_workflow("prep", "strip_metadata"))

        [saved] = list_workflows().workflows
        self.assertEqual((saved.name, saved.steps[0].job_type), ("prep", "strip_metadata"))

    def test_a_rename_replaces_the_old_name(self) -> None:
        save_workflow(_workflow("Prep"))
        save_workflow(_workflow("Dataset prep"), previous_name="prep")

        self.assertEqual(_names(), ["Dataset prep"])

    def test_a_rename_onto_another_workflow_is_refused(self) -> None:
        save_workflow(_workflow("Prep"))
        save_workflow(_workflow("Captions"))

        with self.assertRaises(WorkflowNameTakenError):
            save_workflow(_workflow("captions"), previous_name="Prep")
        self.assertEqual(_names(), ["Captions", "Prep"])

    def test_limit_refuses_a_new_name_but_allows_replacing(self) -> None:
        with patch.object(job_workflows, "MAX_WORKFLOWS", 1):
            save_workflow(_workflow("one"))
            save_workflow(_workflow("ONE"))
            with self.assertRaises(TooManyWorkflowsError):
                save_workflow(_workflow("two"))

        self.assertEqual(_names(), ["ONE"])

    def test_delete_matches_ignoring_case_and_tolerates_missing(self) -> None:
        save_workflow(_workflow("Prep"))

        delete_workflow(" prep ")
        delete_workflow("missing")

        self.assertEqual(_names(), [])

    def test_retired_preserve_thinking_is_stripped_from_stored_workflows(self) -> None:
        legacy = Workflow.model_validate(
            {
                "name": "Legacy",
                "steps": [
                    {
                        "job_type": "auto_caption",
                        "settings": {"thinking": "low", "preserve_thinking": False},
                    },
                    {
                        "job_type": "verify_captions",
                        "settings": {"thinking": "high", "preserve_thinking": True},
                    },
                    {
                        "job_type": "edit_captions",
                        "settings": {
                            "thinking": "medium",
                            "preserve_thinking": False,
                            "instruction": "Tighten prose.",
                        },
                    },
                ],
            }
        )
        # Seed raw legacy JSON without catalog validation to mimic pre-existing user DB state.
        save_workflow(legacy)

        [listed] = list_workflows().workflows
        for step in listed.steps:
            self.assertNotIn("preserve_thinking", step.settings)

        found = job_workflows.find_workflow(context.db, "legacy")
        assert found is not None
        validated = validate_workflow_steps(found.steps, get_default_catalog())
        self.assertEqual(
            [job_type for job_type, _, _ in validated], [s.job_type for s in legacy.steps]
        )


class WorkflowValidationTests(unittest.TestCase):
    def tearDown(self) -> None:
        _clear()

    def _put(self, steps: list[dict[str, object]]):
        return client.put("/api/workflows", json={"workflow": {"name": "x", "steps": steps}})

    def test_rename_must_be_the_last_step(self) -> None:
        refused = self._put([{"job_type": "batch_rename"}, {"job_type": "resize"}])
        accepted = self._put([{"job_type": "resize"}, {"job_type": "batch_rename"}])

        self.assertEqual(refused.status_code, 422)
        self.assertIn("Rename must be the last step", refused.text)
        self.assertEqual(accepted.status_code, 200)

    def test_a_workflow_needs_a_step(self) -> None:
        self.assertEqual(self._put([]).status_code, 422)

    def test_step_settings_are_checked_like_a_start(self) -> None:
        bad = self._put([{"job_type": "resize", "settings": {"megapixels": -1}}])
        self.assertEqual(bad.status_code, 422)

    def test_rename_onto_another_name_is_a_409(self) -> None:
        save_workflow(_workflow("Prep"))
        save_workflow(_workflow("Captions"))

        response = client.put(
            "/api/workflows",
            json={
                "workflow": {"name": "Captions", "steps": [{"job_type": "resize"}]},
                "previous_name": "Prep",
            },
        )
        self.assertEqual(response.status_code, 409)

    def test_validates_step_eligibility_order_and_generates_strictly_through_catalog(self) -> None:
        noop_plan = lambda _ctx, _scope, _s: OperationPlan()  # noqa: E731
        noop_run = lambda _ctx, _scope, _s, _p: RunResult()  # noqa: E731
        ok_verdict = lambda _stats, _gen: Verdict(status="completed")  # noqa: E731

        # Custom catalog: "resize" is step_last, "strip_metadata" has step_settings=None,
        # and "find_duplicates" generates new files.
        custom_catalog = OperationCatalog(
            [
                Operation(
                    id="resize",
                    label="Custom Resize",
                    settings=EmptyJobSettings,
                    step_settings=EmptyJobSettings,
                    step_last=True,
                    plan=noop_plan,
                    run=noop_run,
                    verdict=ok_verdict,
                ),
                Operation(
                    id="strip_metadata",
                    label="Strip",
                    settings=EmptyJobSettings,
                    step_settings=None,
                    plan=noop_plan,
                    run=noop_run,
                    verdict=ok_verdict,
                ),
                Operation(
                    id="find_duplicates",
                    label="Generator",
                    settings=EmptyJobSettings,
                    step_settings=EmptyJobSettings,
                    generates=lambda _s: True,
                    plan=noop_plan,
                    run=noop_run,
                    verdict=ok_verdict,
                ),
                Operation(
                    id="auto_adjust",
                    label="Adjust",
                    settings=EmptyJobSettings,
                    step_settings=EmptyJobSettings,
                    plan=noop_plan,
                    run=noop_run,
                    verdict=ok_verdict,
                ),
            ]
        )

        # step_last comes from catalog metadata (not a hardcoded batch_rename check).
        with self.assertRaisesRegex(WorkflowValidationError, "Custom Resize must be the last step"):
            save_workflow(_workflow("BadOrder", "resize", "auto_adjust"), catalog=custom_catalog)
        save_workflow(_workflow("GoodOrder", "auto_adjust", "resize"), catalog=custom_catalog)

        # step_settings=None is refused.
        with self.assertRaisesRegex(
            WorkflowValidationError, "Strip cannot be used as a workflow step"
        ):
            validate_workflow_steps(_workflow("NoStep", "strip_metadata").steps, custom_catalog)

        # generates=True is refused.
        with self.assertRaisesRegex(
            WorkflowValidationError, "Generator generates new files and cannot be used"
        ):
            validate_workflow_steps(_workflow("Gen", "find_duplicates").steps, custom_catalog)


def _finished() -> dict[str, object]:
    return {"total": 1, "processed": 1, "stats": {"success": 1}, "results": []}


class WorkflowRunTests(unittest.TestCase):
    def setUp(self) -> None:
        reset_job_manager()

    def tearDown(self) -> None:
        _clear()

    def _run(self, folder, name: str, paths: list[str] | None = None):
        return client.post(
            f"/api/workflows/run?path={quote(str(folder))}", json={"name": name, "paths": paths}
        )

    def test_a_run_queues_every_step_in_order_on_one_scope(self) -> None:
        received: list[tuple[str, object]] = []

        def recorder(job_type: str):
            def run(_folder, *, selected_paths=None, **_params):
                received.append((job_type, selected_paths))
                return _finished()

            return run

        save_workflow(
            Workflow.model_validate(
                {
                    "name": "Prep",
                    "steps": [
                        {"job_type": "strip_metadata"},
                        {"job_type": "find_duplicates", "settings": {"threshold": "exact"}},
                    ],
                }
            )
        )
        catalog = get_default_catalog()
        runners = {
            job_type: replace(catalog.get(job_type), run=_op_run(recorder(job_type)))
            for job_type in ("strip_metadata", "find_duplicates")
        }
        with TempMediaFolder() as root, _patch_catalog_ops(runners):
            chosen = write_media(root, "a.png")
            write_media(root, "b.png")

            response = self._run(root, "prep", [str(chosen)])
            self.assertEqual(response.status_code, 200, response.text)
            jobs = response.json()["jobs"]
            for job in jobs:
                wait_for_job(job["id"])
            stored_record = get_job_from_store(jobs[1]["id"])

        self.assertEqual([job["job_type"] for job in jobs], ["strip_metadata", "find_duplicates"])
        self.assertEqual([job["workflow_run"]["step"] for job in jobs], [1, 2])
        self.assertEqual({job["workflow_run"]["name"] for job in jobs}, {"Prep"})
        self.assertEqual(len({job["workflow_run"]["id"] for job in jobs}), 1)
        self.assertEqual(
            [job_type for job_type, _ in received], ["strip_metadata", "find_duplicates"]
        )
        self.assertTrue(all(paths == [chosen.resolve()] for _, paths in received))
        stored = job_manager.get_job(jobs[1]["id"])
        self.assertEqual(getattr(stored, "workflow_run", {}).get("steps"), 2)
        self.assertEqual(jobs[1]["settings"]["threshold"], "exact")
        assert stored_record is not None
        self.assertEqual(stored_record["paths"], [str(chosen)])

    def test_an_invalid_first_step_queues_nothing(self) -> None:
        save_workflow(_workflow("Prep", "strip_metadata", "find_duplicates"))
        with TempMediaFolder() as root:
            response = self._run(root, "Prep")
            listed = client.get("/api/jobs").json()["jobs"]

        self.assertEqual(response.status_code, 400)
        self.assertEqual(listed, [])

    def test_a_later_step_is_validated_when_it_starts_not_up_front(self) -> None:
        validated: list[str] = []

        def validate(job_type: str):
            def check(_ctx: RunContext, _scope: Scope, _settings) -> None:
                validated.append(job_type)

            return check

        save_workflow(_workflow("Prep", "strip_metadata", "find_duplicates"))
        catalog = get_default_catalog()
        hold = {
            "strip_metadata": replace(
                catalog.get("strip_metadata"),
                prepare=validate("strip_metadata"),
                run=_op_run(lambda *_a, **_k: _finished()),
            ),
            "find_duplicates": replace(
                catalog.get("find_duplicates"),
                prepare=validate("find_duplicates"),
                run=_op_run(lambda *_a, **_k: _finished()),
            ),
        }
        with TempMediaFolder() as root, _patch_catalog_ops(hold):
            jobs = self._run(root, "Prep").json()["jobs"]
            self.assertEqual(validated[:1], ["strip_metadata"])
            for job in jobs:
                wait_for_job(job["id"])

        self.assertEqual(validated, ["strip_metadata", "find_duplicates"])

    def test_a_comfy_step_runs_only_a_preset_that_edits_files(self) -> None:
        seen_scopes: list[Scope] = []

        def run(_ctx: RunContext, scope: Scope, _settings, _prepared) -> RunResult:
            seen_scopes.append(scope)
            return RunResult(total=1, processed=1, stats={"success": 1})

        save_workflow(
            Workflow.model_validate(
                {
                    "name": "Upscale",
                    "steps": [{"job_type": "comfy_run", "settings": {"preset": "upscale"}}],
                }
            )
        )
        op = replace(get_default_catalog().get("comfy_run"), prepare=None, run=run)
        with TempMediaFolder() as root, _patch_catalog_ops({"comfy_run": op}):
            write_media(root, "a.png")
            [job] = self._run(root, "Upscale").json()["jobs"]
            wait_for_job(job["id"])

        self.assertEqual(len(seen_scopes), 1)
        self.assertIs(seen_scopes[0].as_step, True)

    def test_a_run_leaves_remembered_settings_alone(self) -> None:
        save_workflow(
            Workflow.model_validate(
                {
                    "name": "Dupes",
                    "steps": [{"job_type": "find_duplicates", "settings": {"threshold": "loose"}}],
                }
            )
        )
        finished = replace(
            get_default_catalog().get("find_duplicates"),
            run=_op_run(lambda *_a, **_k: _finished()),
        )
        with TempMediaFolder() as root, _patch_catalog_ops({"find_duplicates": finished}):
            write_media(root, "a.png")
            before = get_automation_settings(folder_path=str(root)).find_duplicates
            [job] = self._run(root, "Dupes").json()["jobs"]
            wait_for_job(job["id"])
            after = get_automation_settings(folder_path=str(root)).find_duplicates

        self.assertEqual(before, after)

    def _two_step_flow(self, first: dict[str, object] | None = None) -> None:
        save_workflow(
            Workflow.model_validate(
                {
                    "name": "Prep",
                    "steps": [
                        {"job_type": "strip_metadata", **(first or {})},
                        {"job_type": "find_duplicates", "settings": {"threshold": "exact"}},
                    ],
                }
            )
        )

    def _specs(self, strip_run, received: list[tuple[str, object]] | None = None):
        def duplicates(_folder, *, selected_paths=None, **_params):
            if received is not None:
                received.append(("find_duplicates", selected_paths))
            return _finished()

        catalog = get_default_catalog()
        return _patch_catalog_ops(
            {
                "strip_metadata": replace(catalog.get("strip_metadata"), run=_op_run(strip_run)),
                "find_duplicates": replace(catalog.get("find_duplicates"), run=_op_run(duplicates)),
            }
        )

    def test_a_step_set_to_continue_lets_the_run_go_past_failed_files(self) -> None:
        def some_failed(*_a, **_k):
            return {
                "total": 2,
                "processed": 2,
                "stats": {"success": 1, "write_error": 1},
                "results": [],
            }

        self._two_step_flow({"on_failed_files": "continue"})
        with TempMediaFolder() as root, self._specs(some_failed):
            write_media(root, "a.png")
            jobs = [wait_for_job(job["id"]) for job in self._run(root, "Prep").json()["jobs"]]

        # Its failed file fails the step, yet the run goes on.
        self.assertEqual([job.status for job in jobs], ["failed", "completed"])

    def test_a_step_left_to_stop_cancels_the_rest_after_failed_files(self) -> None:
        def some_failed(*_a, **_k):
            return {
                "total": 2,
                "processed": 2,
                "stats": {"success": 1, "write_error": 1},
                "results": [],
            }

        self._two_step_flow()
        with TempMediaFolder() as root, self._specs(some_failed):
            write_media(root, "a.png")
            jobs = [wait_for_job(job["id"]) for job in self._run(root, "Prep").json()["jobs"]]

        self.assertEqual([job.status for job in jobs], ["failed", "cancelled"])

    def test_continue_still_stops_after_a_step_that_failed_outright(self) -> None:
        def broken(*_a, **_k):
            raise RuntimeError("Service unavailable")

        self._two_step_flow({"on_failed_files": "continue"})
        with TempMediaFolder() as root, self._specs(broken):
            write_media(root, "a.png")
            jobs = [wait_for_job(job["id"]) for job in self._run(root, "Prep").json()["jobs"]]

        self.assertEqual([job.status for job in jobs], ["failed", "cancelled"])

    def test_resume_runs_the_stopped_step_again_then_the_rest_on_the_same_scope(self) -> None:
        attempts: list[object] = []
        received: list[tuple[str, object]] = []

        def fails_once(_folder, *, selected_paths=None, **_params):
            attempts.append(selected_paths)
            if len(attempts) == 1:
                return {"total": 1, "processed": 1, "stats": {"write_error": 1}, "results": []}
            return _finished()

        self._two_step_flow()
        with TempMediaFolder() as root, self._specs(fails_once, received):
            chosen = write_media(root, "a.png")
            write_media(root, "b.png")
            first, skipped = self._run(root, "Prep", [str(chosen)]).json()["jobs"]
            wait_for_job(first["id"])
            wait_for_job(skipped["id"])

            response = client.post(f"/api/jobs/{first['id']}/resume-workflow")
            self.assertEqual(response.status_code, 200, response.text)
            resumed = response.json()["jobs"]
            finished = [wait_for_job(job["id"]) for job in resumed]
            listed = {job["id"] for job in client.get("/api/jobs").json()["jobs"]}

        self.assertEqual([job.status for job in finished], ["completed", "completed"])
        self.assertEqual([job["workflow_run"]["step"] for job in resumed], [1, 2])
        self.assertEqual(
            {job["workflow_run"]["id"] for job in resumed}, {first["workflow_run"]["id"]}
        )
        self.assertEqual(resumed[1]["settings"]["threshold"], "exact")
        self.assertEqual(attempts, [[chosen.resolve()], [chosen.resolve()]])
        self.assertEqual(received, [("find_duplicates", [chosen.resolve()])])
        # The step that never ran is replaced; the one that stopped the run stays in history.
        self.assertIn(first["id"], listed)
        self.assertNotIn(skipped["id"], listed)

    def test_resume_is_refused_for_a_run_that_did_not_stop(self) -> None:
        self._two_step_flow()
        with TempMediaFolder() as root, self._specs(lambda *_a, **_k: _finished()):
            write_media(root, "a.png")
            jobs = self._run(root, "Prep").json()["jobs"]
            for job in jobs:
                wait_for_job(job["id"])
            response = client.post(f"/api/jobs/{jobs[0]['id']}/resume-workflow")

        self.assertEqual(response.status_code, 409)

    def test_a_stopped_run_resumes_only_once(self) -> None:
        def always_fails(*_a, **_k):
            return {"total": 1, "processed": 1, "stats": {"write_error": 1}, "results": []}

        self._two_step_flow()
        with TempMediaFolder() as root, self._specs(always_fails):
            write_media(root, "a.png")
            first, skipped = self._run(root, "Prep").json()["jobs"]
            wait_for_job(first["id"])
            wait_for_job(skipped["id"])
            resumed = client.post(f"/api/jobs/{first['id']}/resume-workflow").json()["jobs"]
            for job in resumed:
                wait_for_job(job["id"])
            again = client.post(f"/api/jobs/{first['id']}/resume-workflow")

        self.assertEqual(again.status_code, 409)

    def test_an_unknown_workflow_is_a_404(self) -> None:
        with TempMediaFolder() as root:
            self.assertEqual(self._run(root, "missing").status_code, 404)


class WorkflowQueueTests(unittest.TestCase):
    def setUp(self) -> None:
        reset_job_manager()

    def test_a_workflow_queues_after_the_running_job_and_stays_contiguous(self) -> None:
        import threading

        release = threading.Event()

        def held(_folder, *, should_cancel, **_params):
            while not release.wait(0.01):
                if should_cancel():
                    break
            return _finished()

        catalog = get_default_catalog()
        ops = {
            "set_captions": replace(catalog.get("set_captions"), run=_op_run(held)),
            "strip_metadata": replace(
                catalog.get("strip_metadata"), run=_op_run(lambda *_a, **_k: _finished())
            ),
            "find_duplicates": replace(
                catalog.get("find_duplicates"), run=_op_run(lambda *_a, **_k: _finished())
            ),
        }
        with TempMediaFolder() as root, _patch_catalog_ops(ops):
            write_media(root, "a.png")
            running = job_manager.start(
                "set_captions",
                Scope(folder=root),
                SetCaptionsJobSettings(caption="x"),
            )
            steps = job_manager.start_chain(
                root,
                [
                    ("strip_metadata", StripMetadataJobSettings(), "stop"),
                    ("find_duplicates", FindDuplicatesJobSettings(), "stop"),
                ],
                "Prep",
            )
            later = job_manager.start(
                "strip_metadata", Scope(folder=root), StripMetadataJobSettings()
            )

            queued = [
                job.id
                for job in reversed(
                    job_manager.list_jobs(folder=str(root.resolve()), status="active")
                )
                if job.status == "queued"
            ]
            release.set()
            for job in (running, *steps, later):
                wait_for_job(job.id)

        self.assertEqual(queued, [steps[0].id, steps[1].id, later.id])


if __name__ == "__main__":
    unittest.main()
