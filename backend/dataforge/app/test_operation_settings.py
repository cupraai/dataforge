from __future__ import annotations

import unittest
from functools import partial
from unittest.mock import patch

from testing_fixtures import create_test_db, isolate_test_database

isolate_test_database()

from dataforge.app.catalog import AutomationSettingsResponse, create_catalog
from dataforge.app.operation_settings import automation_settings_key

COMFY_RUN_JOB_TYPE = "comfy_run"
JOB_SETTINGS_MODELS = {
    op.id: op.memory.response
    for op in create_catalog().queued_operations()
    if op.memory is not None and op.id != COMFY_RUN_JOB_TYPE
}
from dataforge.app.operation_settings import (
    get_automation_settings as _get_automation_settings,
)
from dataforge.app.operation_settings import (
    remember_job_settings as _remember_job_settings,
)
from dataforge.library.wire import BatchRenameJobSettings
from dataforge.modules.captions.wire import (
    AutoCaptionJobSettings,
    BackupCaptionsJobSettings,
    EditCaptionsJobSettings,
    ReplaceCaptionsJobSettings,
    SetCaptionsJobSettings,
    VerifyCaptionsJobSettings,
)
from dataforge.modules.editing.wire import (
    ResizeJobSettings,
    SplitVideoJobSettings,
    TrimVideoJobSettings,
    WatermarkJobSettings,
)
from dataforge.modules.generation.wire import (
    ComfyRunRunSettings,
    ComfyRunSettingsResponse,
    ComfyShowcaseJobSettings,
)
from dataforge.modules.review.wire import CheckQualityJobSettings, FindDuplicatesJobSettings

_DB = create_test_db()
get_automation_settings = partial(_get_automation_settings, _DB)
remember_job_settings = partial(_remember_job_settings, _DB)

#: Every job whose dialog has per-folder settings, paired with its settings model.
SETTINGS_MODELS = {
    "auto_caption": AutoCaptionJobSettings,
    "set_captions": SetCaptionsJobSettings,
    "replace_captions": ReplaceCaptionsJobSettings,
    "backup_captions": BackupCaptionsJobSettings,
    "verify_captions": VerifyCaptionsJobSettings,
    "edit_captions": EditCaptionsJobSettings,
    "batch_rename": BatchRenameJobSettings,
    "find_duplicates": FindDuplicatesJobSettings,
    "check_quality": CheckQualityJobSettings,
    "watermark": WatermarkJobSettings,
    "resize": ResizeJobSettings,
    "split_video": SplitVideoJobSettings,
    "trim_video": TrimVideoJobSettings,
    "comfy_showcase": ComfyShowcaseJobSettings,
}


def _clear() -> None:
    with _DB.get_connection() as conn:
        conn.execute("DELETE FROM preferences WHERE key LIKE ?", ("automation_settings.%",))
        conn.commit()


class RegistryShapeTests(unittest.TestCase):
    def test_the_registry_and_the_response_name_the_same_jobs(self) -> None:
        response_jobs = set(AutomationSettingsResponse.model_fields) - {"folder_path"}

        self.assertEqual(
            set(JOB_SETTINGS_MODELS) | {COMFY_RUN_JOB_TYPE},
            response_jobs,
        )

    def test_every_response_field_holds_its_registered_model(self) -> None:
        for job_type, model in JOB_SETTINGS_MODELS.items():
            with self.subTest(job_type=job_type):
                field = AutomationSettingsResponse.model_fields[job_type]

                self.assertIs(field.annotation, model)

    def test_every_job_with_a_dialog_is_registered(self) -> None:
        # If a tenth dialog appears and forgets to register, this is where it fails.
        self.assertEqual(set(JOB_SETTINGS_MODELS), set(SETTINGS_MODELS))

    def test_every_registered_model_matches_its_wire_settings(self) -> None:
        for job_type, model in SETTINGS_MODELS.items():
            with self.subTest(job_type=job_type):
                self.assertIs(model, JOB_SETTINGS_MODELS[job_type])

    def test_the_destructive_fields_are_never_part_of_any_settings_model(self) -> None:
        stored = {name for model in JOB_SETTINGS_MODELS.values() for name in model.model_fields}

        self.assertEqual(stored & {"overwrite", "backup", "paths"}, set())

    def test_backup_captions_registers_with_nothing_to_remember(self) -> None:
        # It is registered purely so every job travels the same path.
        self.assertEqual(JOB_SETTINGS_MODELS["backup_captions"].model_fields, {})

    def test_the_keys_are_namespaced_per_job(self) -> None:
        self.assertEqual(automation_settings_key("watermark"), "automation_settings.watermark")


class RememberJobSettingsTests(unittest.TestCase):
    def setUp(self) -> None:
        _clear()

    def tearDown(self) -> None:
        _clear()

    def test_it_stores_only_the_settings_slice_of_a_request(self) -> None:
        body = BatchRenameJobSettings(stem="shot", start_number=7)

        remember_job_settings("batch_rename", body, folder_path=r"C:\Photos")

        stored = get_automation_settings(folder_path=r"C:\Photos").batch_rename
        self.assertEqual((stored.stem, stored.start_number), ("shot", 7))
        self.assertNotIn("paths", stored.model_dump())

    def test_verify_defaults_match_auto_caption_and_saved_thinking_off_is_kept(self) -> None:
        defaults = get_automation_settings(folder_path=r"C:\Photos")
        self.assertEqual(defaults.verify_captions.thinking, defaults.auto_caption.thinking)
        self.assertEqual(
            defaults.verify_captions.preserve_thinking,
            defaults.auto_caption.preserve_thinking,
        )

        remember_job_settings(
            "verify_captions",
            VerifyCaptionsJobSettings(thinking="off"),
            folder_path=r"C:\Photos",
        )

        self.assertEqual(
            get_automation_settings(folder_path=r"C:\Photos").verify_captions.thinking,
            "off",
        )

    def test_an_unregistered_job_type_is_a_no_op(self) -> None:
        for job_type in ("strip_metadata", "restore_captions", "not_a_job"):
            with self.subTest(job_type=job_type):
                remember_job_settings(
                    job_type, SetCaptionsJobSettings(caption="x"), folder_path=r"C:\Photos"
                )

                self.assertEqual(
                    get_automation_settings(folder_path=r"C:\Photos").set_captions.caption, ""
                )

    def test_settings_are_scoped_to_their_folder(self) -> None:
        remember_job_settings(
            "set_captions", SetCaptionsJobSettings(caption="lake"), folder_path=r"C:\Photos"
        )
        remember_job_settings(
            "set_captions", SetCaptionsJobSettings(caption="city"), folder_path=r"C:\Renders"
        )

        self.assertEqual(
            get_automation_settings(folder_path=r"C:\Photos").set_captions.caption, "lake"
        )
        self.assertEqual(
            get_automation_settings(folder_path=r"C:\Renders").set_captions.caption, "city"
        )

    def test_an_untouched_folder_reads_the_most_recent_settings(self) -> None:
        remember_job_settings(
            "find_duplicates",
            FindDuplicatesJobSettings(threshold="loose"),
            folder_path=r"C:\Photos",
        )

        fresh = get_automation_settings(folder_path=r"C:\Somewhere\Else")
        self.assertEqual(fresh.find_duplicates.threshold, "loose")
        # Jobs that have never run anywhere still read their own defaults.
        self.assertEqual(fresh.watermark.size, "medium")

    def test_the_response_reports_the_canonical_folder_key(self) -> None:
        self.assertTrue(get_automation_settings(folder_path="C:/Photos").folder_path)


class ComfyRunSettingsTests(unittest.TestCase):
    def setUp(self) -> None:
        _clear()
        # No preset files exist here; a name containing "txt2img" stands for a generation one.
        patcher = patch(
            "dataforge.modules.generation.operation_settings.comfy_run_generates",
            side_effect=lambda preset, source, mode=None: (
                mode == "generate" if mode else "txt2img" in preset
            ),
        )
        patcher.start()
        self.addCleanup(patcher.stop)

    def tearDown(self) -> None:
        _clear()

    def _remember(self, folder_path: str = r"C:\Photos", **settings: object) -> None:
        remember_job_settings(
            COMFY_RUN_JOB_TYPE,
            ComfyRunRunSettings.model_validate(settings),
            folder_path=folder_path,
        )

    def _stored(self, folder_path: str = r"C:\Photos") -> ComfyRunSettingsResponse:
        return get_automation_settings(folder_path=folder_path).comfy_run

    def test_it_reads_the_defaults_before_any_run(self) -> None:
        self.assertEqual(self._stored(), ComfyRunSettingsResponse())

    def test_a_preset_without_a_prompt_keeps_the_other_presets_prompt(self) -> None:
        self._remember(preset="fix-faces", seed=42, prompt_text="no watermark")
        self._remember(preset="upscale", seed=None, prompt_text="")

        stored = self._stored()
        self.assertEqual(stored.preset, "upscale")
        self.assertEqual(stored.by_preset["fix-faces"].prompt_text, "no watermark")
        self.assertEqual(stored.by_preset["fix-faces"].seed, 42)
        self.assertEqual(stored.by_preset["upscale"].prompt_text, "")

    def test_the_overwrite_checkbox_stays_per_folder(self) -> None:
        self._remember(folder_path=r"C:\Photos", preset="upscale", overwrite_candidates=True)
        self._remember(folder_path=r"C:\Renders", preset="upscale", overwrite_candidates=False)

        photos = self._stored()
        self.assertTrue(photos.overwrite_candidates)
        self.assertNotIn("overwrite_candidates", photos.by_preset["upscale"].model_dump())
        self.assertFalse(self._stored(r"C:\Renders").overwrite_candidates)

    def test_settings_follow_the_preset_across_folders(self) -> None:
        self._remember(folder_path=r"C:\Photos", preset="upscale", prompt_text="crisp")

        stored = self._stored(r"C:\Renders")
        self.assertEqual(stored.preset, "upscale")
        self.assertEqual(stored.by_preset["upscale"].prompt_text, "crisp")

    def test_it_never_stores_the_selection(self) -> None:
        self._remember(preset="upscale")

        self.assertNotIn("paths", self._stored().by_preset["upscale"].model_dump())

    def test_a_generation_keeps_its_seed_and_its_output_per_folder(self) -> None:
        self._remember(
            folder_path=r"C:\Photos",
            preset="txt2img",
            prompt_text="a lake",
            seed=5,
            count=12,
            name_prefix="lake",
            caption_from_prompt=True,
        )

        renders = self._stored(r"C:\Renders")
        self.assertEqual(renders.preset, "txt2img")
        self.assertEqual(renders.by_preset["txt2img"].prompt_text, "a lake")
        self.assertEqual(renders.by_preset["txt2img"].seed, 5)
        self.assertNotIn("count", renders.by_preset["txt2img"].model_dump())

        photos = self._stored()
        self.assertEqual(
            (photos.count, photos.name_prefix, photos.caption_from_prompt), (12, "lake", True)
        )

    def test_a_source_preset_remembers_its_mode_seed_and_start_file(self) -> None:
        self._remember(preset="i2v", seed=5, mode="generate", start_path=r"C:\Photos\a.png")
        generated = self._stored().by_preset["i2v"]
        self._remember(preset="upscale", seed=6, mode="edit")
        edited = self._stored().by_preset["upscale"]

        self.assertEqual(
            (generated.mode, generated.seed, generated.start_path),
            ("generate", 5, r"C:\Photos\a.png"),
        )
        self.assertEqual((edited.mode, edited.seed, edited.start_path), ("edit", 6, None))

    def test_references_are_remembered_by_name_for_edits_and_generations(self) -> None:
        chosen = {"Image 1": r"C:\Photos\a.png", "Image 3": r"C:\Photos\c.png"}
        for mode in ("edit", "generate"):
            with self.subTest(mode=mode):
                self._remember(preset=mode, mode=mode, references=chosen)

                self.assertEqual(self._stored().by_preset[mode].references, chosen)

    def test_an_edit_keeps_the_start_file_its_preset_last_generated_from(self) -> None:
        self._remember(preset="i2v", mode="generate", start_path=r"C:\Photos\a.png")
        self._remember(preset="i2v", mode="edit")

        self.assertEqual(self._stored().by_preset["i2v"].start_path, r"C:\Photos\a.png")

    def test_a_generation_without_a_start_file_forgets_the_last_one(self) -> None:
        self._remember(preset="i2v", mode="generate", start_path=r"C:\Photos\a.png")
        self._remember(preset="i2v", mode="generate")

        self.assertIsNone(self._stored().by_preset["i2v"].start_path)

    def test_a_files_own_workflow_remembers_nothing(self) -> None:
        self._remember(
            preset="",
            prompt_text="a lake",
            count=9,
            source={"path": r"C:\Photos\render_0001.png", "node_id": "9"},
        )

        self.assertEqual(self._stored(), ComfyRunSettingsResponse())


if __name__ == "__main__":
    unittest.main()
