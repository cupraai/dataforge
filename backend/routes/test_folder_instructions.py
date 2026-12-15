from __future__ import annotations

import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.parse import quote

from automation.jobs import JOB_SPECS, Job, JobStep, JobType, job_manager
from caption_rules import STARTER_CAPTION_RULES
from constants import CAPTION_RULES_FILENAME, SYSPROMPT_FILENAME
from routes._test_client import client
from testing_fixtures import TempMediaFolder, write_sysprompt

#: The PUT route and a valid body per instruction file.
FILES = {
    SYSPROMPT_FILENAME: ("sysprompt", "# Describe the scene."),
    CAPTION_RULES_FILENAME: ("caption-rules", "repeated_phrases: 4"),
}
KEYS = {SYSPROMPT_FILENAME: "sysprompt", CAPTION_RULES_FILENAME: "caption_rules"}


def _instructions(folder: Path) -> dict:
    response = client.get(f"/api/folder-instructions?path={quote(str(folder))}")
    assert response.status_code == 200, response.text
    return response.json()


def _save(folder: Path, filename: str, text: str):
    route, _ = FILES[filename]
    return client.put(f"/api/{route}?path={quote(str(folder))}", json={"text": text})


def _nested(root: Path) -> Path:
    child = root / "portraits"
    child.mkdir()
    return child


class FolderInstructionsEndpointTests(unittest.TestCase):
    """A parent's file is reported, never written."""

    def test_reports_both_files_as_missing_with_the_rules_template(self) -> None:
        empty = {
            "text": "",
            "has_file": False,
            "parent_folder": None,
            "parent_relative_path": None,
            "parent_text": "",
            "state": {
                "origin": "missing",
                "status": "missing",
                "source_path": None,
                "relative_path": None,
                "text": "",
                "message": None,
            },
            "parent_state": None,
            "locked_by_job_id": None,
        }
        with TempMediaFolder() as root:
            self.assertEqual(
                _instructions(root),
                {
                    "sysprompt": empty,
                    "caption_rules": empty,
                    "caption_rules_template": STARTER_CAPTION_RULES,
                },
            )

    def test_reports_a_parent_file_apart_from_the_folder_own(self) -> None:
        for filename, key in KEYS.items():
            with self.subTest(filename=filename), TempMediaFolder() as root:
                (root / filename).write_text("From the parent.\n", encoding="utf-8")
                child = _nested(root)

                reported = _instructions(child)[key]

                self.assertEqual(reported["text"], "")
                self.assertFalse(reported["has_file"])
                self.assertEqual(reported["parent_folder"], str(root))
                self.assertEqual(reported["parent_relative_path"], str(Path("..") / filename))
                self.assertEqual(reported["parent_text"], "From the parent.\n")

    def test_names_a_grandparent_file_relative_to_the_folder(self) -> None:
        with TempMediaFolder() as root:
            (root / SYSPROMPT_FILENAME).write_text("From above.\n", encoding="utf-8")
            grandchild = _nested(root) / "outdoor"
            grandchild.mkdir()

            self.assertEqual(
                _instructions(grandchild)["sysprompt"]["parent_relative_path"],
                str(Path("..") / ".." / SYSPROMPT_FILENAME),
            )

    def test_reports_the_parent_file_the_folder_own_overrides(self) -> None:
        for filename, key in KEYS.items():
            with self.subTest(filename=filename), TempMediaFolder() as root:
                (root / filename).write_text("From the parent.\n", encoding="utf-8")
                child = _nested(root)
                (child / filename).write_text("Its own.\n", encoding="utf-8")

                reported = _instructions(child)[key]

                self.assertEqual(reported["text"], "Its own.\n")
                self.assertTrue(reported["has_file"])
                self.assertEqual(reported["parent_folder"], str(root))

    def test_saving_creates_the_folder_own_file(self) -> None:
        for filename, (_, text) in FILES.items():
            with self.subTest(filename=filename), TempMediaFolder() as root:
                response = _save(root, filename, text)

                self.assertEqual(response.status_code, 200)
                self.assertEqual((root / filename).read_text(encoding="utf-8"), f"{text}\n")
                self.assertTrue(response.json()["has_file"])

    def test_saving_in_a_subfolder_never_touches_the_parent_file(self) -> None:
        for filename, (_, text) in FILES.items():
            with self.subTest(filename=filename), TempMediaFolder() as root:
                parent_file = root / filename
                parent_file.write_text("From the parent.\n", encoding="utf-8")
                child = _nested(root)

                response = _save(child, filename, text)

                self.assertEqual(response.status_code, 200)
                self.assertEqual(parent_file.read_text(encoding="utf-8"), "From the parent.\n")
                self.assertEqual((child / filename).read_text(encoding="utf-8"), f"{text}\n")
                self.assertEqual(response.json()["parent_folder"], str(root))

    def test_saving_blank_text_removes_only_the_folder_own_file(self) -> None:
        for filename in FILES:
            with self.subTest(filename=filename), TempMediaFolder() as root:
                parent_file = root / filename
                parent_file.write_text("From the parent.\n", encoding="utf-8")
                child = _nested(root)
                own = child / filename
                own.write_text("Its own.\n", encoding="utf-8")

                response = _save(child, filename, "  \n\t")

                self.assertEqual(response.status_code, 200)
                self.assertFalse(own.exists())
                self.assertTrue(parent_file.is_file())
                self.assertFalse(response.json()["has_file"])

    def test_saving_blank_text_without_a_file_creates_nothing(self) -> None:
        for filename in FILES:
            with self.subTest(filename=filename), TempMediaFolder() as root:
                response = _save(root, filename, "")

                self.assertEqual(response.status_code, 200)
                self.assertFalse((root / filename).exists())

    def test_invalid_rules_are_refused_and_not_written(self) -> None:
        with TempMediaFolder() as root:
            response = _save(root, CAPTION_RULES_FILENAME, "colour: blue\n")

            self.assertEqual(response.status_code, 400)
            self.assertEqual(response.json()["detail"], "colour: unknown setting")
            self.assertFalse((root / CAPTION_RULES_FILENAME).exists())

    def test_invalid_prompt_is_reported_and_a_rejected_save_keeps_the_file(self) -> None:
        with TempMediaFolder() as root:
            path = root / SYSPROMPT_FILENAME
            path.write_text("Plain text.\n", encoding="utf-8")
            state = _instructions(root)["sysprompt"]["state"]
            self.assertEqual(state["status"], "invalid")
            self.assertIn("heading", state["message"])
            response = _save(root, SYSPROMPT_FILENAME, "Still plain text.")
            self.assertEqual(response.status_code, 400)
            self.assertEqual(path.read_text(encoding="utf-8"), "Plain text.\n")
            self.assertEqual(
                _save(root, SYSPROMPT_FILENAME, "# Instructions\n\nDescribe it.").status_code, 200
            )
            self.assertEqual(_instructions(root)["sysprompt"]["state"]["status"], "ready")

    def test_resolves_each_kind_independently_and_keeps_empty_overrides(self) -> None:
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Describe the scene.")
            (root / CAPTION_RULES_FILENAME).write_text("trigger: example\n", encoding="utf-8")
            child = _nested(root)
            (child / SYSPROMPT_FILENAME).write_text("  \n", encoding="utf-8")

            reported = _instructions(child)

            prompt = reported["sysprompt"]["state"]
            self.assertEqual((prompt["origin"], prompt["status"]), ("local", "empty"))
            self.assertEqual(prompt["source_path"], str(child / SYSPROMPT_FILENAME))
            rules = reported["caption_rules"]["state"]
            self.assertEqual((rules["origin"], rules["status"]), ("inherited", "ready"))
            self.assertEqual(rules["text"], "trigger: example\n")
            self.assertEqual(rules["relative_path"], str(Path("..") / CAPTION_RULES_FILENAME))

    def test_reports_invalid_inherited_rules_without_skipping_them(self) -> None:
        with TempMediaFolder() as root:
            (root / CAPTION_RULES_FILENAME).write_text("trigger: example\n", encoding="utf-8")
            child = _nested(root)
            (child / CAPTION_RULES_FILENAME).write_text("unknown: setting\n", encoding="utf-8")
            grandchild = _nested(child)

            state = _instructions(grandchild)["caption_rules"]["state"]

            self.assertEqual((state["origin"], state["status"]), ("inherited", "invalid"))
            self.assertEqual(state["text"], "unknown: setting\n")
            self.assertIn("unknown setting", state["message"])
            self.assertEqual(state["source_path"], str(child / CAPTION_RULES_FILENAME))

    def test_unreadable_parent_does_not_hide_a_local_override_or_the_other_kind(self) -> None:
        with TempMediaFolder() as root:
            (root / SYSPROMPT_FILENAME).write_bytes(b"\xff")
            child = _nested(root)
            write_sysprompt(child, "# Describe the scene.")
            (child / CAPTION_RULES_FILENAME).write_text("trigger: example\n", encoding="utf-8")

            reported = _instructions(child)

            self.assertEqual(reported["sysprompt"]["state"]["status"], "ready")
            self.assertEqual(reported["sysprompt"]["parent_state"]["status"], "unreadable")
            self.assertEqual(reported["caption_rules"]["state"]["status"], "ready")

    def test_read_errors_are_reported_per_file(self) -> None:
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Describe the scene.")
            with patch("folder_instructions.read_instruction_file", side_effect=PermissionError):
                reported = _instructions(root)
            state = reported["sysprompt"]["state"]
            self.assertEqual((state["origin"], state["status"]), ("local", "unreadable"))
            self.assertIn("permissions", state["message"])
            self.assertEqual(reported["caption_rules"]["state"]["status"], "missing")

    def test_a_missing_folder_is_not_found(self) -> None:
        with TempMediaFolder() as root:
            missing = root / "does-not-exist"

            self.assertEqual(
                client.get(f"/api/folder-instructions?path={quote(str(missing))}").status_code,
                404,
            )
            for filename, (_, text) in FILES.items():
                with self.subTest(filename=filename):
                    self.assertEqual(_save(missing, filename, text).status_code, 404)


if __name__ == "__main__":
    unittest.main()


class InstructionsLockedByJobTests(unittest.TestCase):
    """A running job reads the file it started with."""

    def run_job(
        self, folder: Path, job_type: JobType, status: str = "running", **params: object
    ) -> None:
        reads = JOB_SPECS[job_type].instruction_files
        job = Job(
            id=f"{job_type}-1",
            folder=str(folder),
            status=status,
            job_type=job_type,
            instruction_files=reads(params) if reads else frozenset(),
        )
        patcher = patch.dict(job_manager._jobs, {job.id: job})
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_auto_caption_locks_the_prompt_it_reads_but_not_the_rules(self) -> None:
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Describe the scene.")
            self.run_job(root, "auto_caption")

            refused = _save(root, SYSPROMPT_FILENAME, "# Describe the person.")
            self.assertEqual(refused.status_code, 409, refused.text)
            self.assertIn("Auto-caption", refused.json()["detail"])
            self.assertEqual((root / SYSPROMPT_FILENAME).read_text(), "# Describe the scene.")

            self.assertEqual(
                _save(root, CAPTION_RULES_FILENAME, "repeated_phrases: 4").status_code, 200
            )
            reported = _instructions(root)
            self.assertEqual(reported["sysprompt"]["locked_by_job_id"], "auto_caption-1")
            self.assertIsNone(reported["caption_rules"]["locked_by_job_id"])

    def test_a_caption_job_locks_the_prompt_only_while_it_places_it(self) -> None:
        for job_type, label in (("edit_captions", "Edit captions"), ("verify_captions", "Verify")):
            for placement, locked in (("before", True), ("after", True), ("off", False)):
                with (
                    self.subTest(job_type=job_type, placement=placement),
                    TempMediaFolder() as root,
                ):
                    write_sysprompt(root, "# Describe the scene.")
                    self.run_job(root, job_type, sysprompt_placement=placement)

                    saved = _save(root, SYSPROMPT_FILENAME, "# Describe the person.")
                    self.assertEqual(saved.status_code, 409 if locked else 200, saved.text)
                    if locked:
                        self.assertIn(label, saved.json()["detail"])
                    self.assertEqual(
                        _instructions(root)["sysprompt"]["locked_by_job_id"],
                        f"{job_type}-1" if locked else None,
                    )
                    self.assertEqual(
                        _save(root, CAPTION_RULES_FILENAME, "repeated_phrases: 4").status_code,
                        200,
                    )

    def test_queueing_records_the_files_the_params_read(self) -> None:
        with TempMediaFolder() as root, patch.dict(job_manager._jobs):
            for params, expected in (
                ({"sysprompt_placement": "after"}, {SYSPROMPT_FILENAME}),
                ({"sysprompt_placement": "off"}, set()),
                ({}, set()),
            ):
                with self.subTest(params=params):
                    job, _run = job_manager._new_job_unlocked(
                        root, JobStep("edit_captions", params), None
                    )
                    self.assertEqual(job.instruction_files, expected)

    def test_a_job_that_reads_no_instructions_locks_nothing(self) -> None:
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Describe the scene.")
            self.run_job(root, "set_captions")

            self.assertEqual(
                _save(root, SYSPROMPT_FILENAME, "# Describe the person.").status_code, 200
            )

    def test_a_queued_job_leaves_the_file_editable_for_the_run_it_will_start(self) -> None:
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Describe the scene.")
            self.run_job(root, "auto_caption", status="queued")

            self.assertEqual(
                _save(root, SYSPROMPT_FILENAME, "# Describe the person.").status_code, 200
            )
            self.assertIsNone(_instructions(root)["sysprompt"]["locked_by_job_id"])

    def test_a_job_in_a_subfolder_locks_the_parent_file_it_inherits(self) -> None:
        with TempMediaFolder() as root:
            child = _nested(root)
            self.run_job(child, "check_caption_rules")

            self.assertEqual(
                _save(root, CAPTION_RULES_FILENAME, "repeated_phrases: 4").status_code, 409
            )
            # A file of its own would replace the inherited one too.
            self.assertEqual(
                _save(child, CAPTION_RULES_FILENAME, "repeated_phrases: 4").status_code, 409
            )

    def test_a_subfolder_with_its_own_file_leaves_the_parent_editable(self) -> None:
        with TempMediaFolder() as root:
            child = _nested(root)
            write_sysprompt(child, "# Describe the person.")
            self.run_job(child, "auto_caption")

            self.assertEqual(
                _save(root, SYSPROMPT_FILENAME, "# Describe the scene.").status_code, 200
            )
            self.assertIsNone(_instructions(root)["sysprompt"]["locked_by_job_id"])

    def test_a_sibling_folder_job_or_a_finished_job_locks_nothing(self) -> None:
        with TempMediaFolder() as root:
            (root / "a").mkdir()
            (root / "b").mkdir()
            self.run_job(root / "a", "auto_caption")
            self.run_job(root, "check_caption_rules", status="completed")

            self.assertEqual(
                _save(root / "b", SYSPROMPT_FILENAME, "# Describe it.").status_code, 200
            )
            self.assertEqual(
                _save(root, CAPTION_RULES_FILENAME, "repeated_phrases: 4").status_code, 200
            )
