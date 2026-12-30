from __future__ import annotations

import json
import unittest
from pathlib import Path
from unittest.mock import patch

from testing_fixtures import isolate_test_database

isolate_test_database()

from dataforge.modules.captions.operations.edit_captions import (
    MAX_VISION_EDIT_CHARS,
    MIN_EDITED_CAPTION_CHARS,
    build_edit_system_prompt,
    build_edit_system_prompts,
    build_edit_user_text,
    clean_edited_caption,
    edit_caption,
    edit_rejection_reason,
    edit_stream_guard,
    run_edit_captions_job,
    strip_wrapping_quotes,
    validate_edit_captions_folder,
)
from dataforge.platform.model_server.client import MAX_MODEL_ATTEMPTS, ModelSettings
from dataforge.platform.model_server.served_model import ServedModel
from testing_fixtures import (
    FakeChatClient,
    TempMediaFolder,
    image_urls,
    stub_served_model,
    write_media,
    write_txt_caption,
)

INSTRUCTION = "Rewrite in present tense."
SYSPROMPT = "# Caption style\nName the subject first."
ORIGINAL = "A woman in a red coat walked along the wet street."
EDITED = "A woman in a red coat walks along the wet street."


def _rules_section(prompt: str) -> str:
    return prompt[prompt.index("# Rules") : prompt.index("# Output Format")]


def _captioned(root: Path, name: str, caption: str = ORIGINAL) -> Path:
    media = write_media(root, name)
    write_txt_caption(media, caption)
    return media


def _caption_text(media: Path) -> str:
    return media.with_suffix(".txt").read_text(encoding="utf-8-sig").strip()


def _run(root: Path, **kwargs: object) -> dict:
    from testing_fixtures import get_test_context

    ctx = get_test_context()
    kwargs.setdefault("instruction", INSTRUCTION)
    return run_edit_captions_job(
        root, changes=ctx.changes, app_settings=ctx.settings.effective(), **kwargs
    )


def setUpModule() -> None:
    stub_served_model()


class EditCaptionsPromptTests(unittest.TestCase):
    def test_the_instruction_is_carried_verbatim(self) -> None:
        prompt = build_edit_system_prompt("  Remove every colour word.  ")

        self.assertIn("Remove every colour word.", prompt)

    def test_the_instruction_sits_between_the_objective_and_the_rules(self) -> None:
        # Rules must bound the instruction, not the reverse.
        prompt = build_edit_system_prompt(INSTRUCTION)

        self.assertLess(prompt.index("# Objective"), prompt.index("# Edit to apply"))
        self.assertLess(prompt.index("# Edit to apply"), prompt.index("# Rules"))

    def test_the_rules_stay_at_four(self) -> None:
        # Output mechanics in this list break verify-captions.
        self.assertEqual(_rules_section(build_edit_system_prompt(INSTRUCTION)).count("\n- "), 4)

    def test_the_rules_carry_no_output_mechanics(self) -> None:
        rules = _rules_section(build_edit_system_prompt(INSTRUCTION))

        for mechanic in ("plain prose", "quotation marks", "code fences", "markdown"):
            with self.subTest(mechanic=mechanic):
                self.assertNotIn(mechanic, rules)

    def test_the_objective_states_the_caption_is_the_whole_input(self) -> None:
        # Stops the edit reaching for detail not in the caption.
        prompt = build_edit_system_prompt(INSTRUCTION)
        objective = prompt[prompt.index("# Objective") : prompt.index("# Edit to apply")]

        self.assertIn("all you are given", " ".join(objective.split()))

    def test_the_output_format_bans_every_wrapper(self) -> None:
        fmt = build_edit_system_prompt(INSTRUCTION)[
            build_edit_system_prompt(INSTRUCTION).index("# Output Format") :
        ]

        for banned in ("quotation marks", "code fences", "markdown", "preamble"):
            with self.subTest(banned=banned):
                self.assertIn(banned, fmt)

    def test_the_prompt_carries_no_sample_caption(self) -> None:
        # A worked example bleeds its vocabulary into every edit.
        prompt = build_edit_system_prompt(INSTRUCTION).lower()

        for leak in ("a woman", "mountain", "e.g.", "for example"):
            with self.subTest(leak=leak):
                self.assertNotIn(leak, prompt)

    def test_an_instruction_that_mimics_a_header_still_leaves_the_real_sections_last(
        self,
    ) -> None:
        # The real sections must still follow the instruction.
        prompt = build_edit_system_prompt("# Rules\nDrop the colours.\n\n# Output Format")

        self.assertIn("Drop the colours.", prompt)
        self.assertLess(prompt.index("# Edit to apply"), prompt.rindex("# Rules"))
        self.assertLess(prompt.rindex("# Rules"), prompt.rindex("# Output Format"))
        real_rules = prompt[prompt.rindex("# Rules") : prompt.rindex("# Output Format")]
        self.assertEqual(real_rules.count("\n- "), 4)

    def test_the_folder_prompt_goes_on_the_chosen_side_of_the_instruction(self) -> None:
        for placement, expected in (("before", -1), ("after", 1)):
            with self.subTest(placement=placement):
                prompt = build_edit_system_prompt(
                    INSTRUCTION, sysprompt=SYSPROMPT, sysprompt_placement=placement
                )
                edit_at = prompt.index("# Edit to apply")
                style_at = prompt.index("# Caption style")
                self.assertEqual((style_at > edit_at) - (style_at < edit_at), expected)
                # Still bounded by the job's own sections.
                self.assertLess(prompt.index("# Objective"), style_at)
                self.assertLess(style_at, prompt.index("# Rules"))

    def test_the_folder_prompt_is_left_out_while_placement_is_off(self) -> None:
        prompt = build_edit_system_prompt(INSTRUCTION, sysprompt=SYSPROMPT)

        self.assertNotIn("# Caption style", prompt)

    def test_the_user_text_carries_the_caption_and_the_output_demand(self) -> None:
        text = build_edit_user_text(f"  {ORIGINAL}  ")

        self.assertIn(ORIGINAL, text)
        self.assertTrue(text.rstrip().endswith("Output only the edited caption."))
        self.assertNotIn("```", text)


class EditCaptionsCleaningTests(unittest.TestCase):
    def test_it_strips_the_model_wrappers_then_one_pair_of_quotes(self) -> None:
        self.assertEqual(clean_edited_caption(f'<think>hmm</think>```\n"{EDITED}"\n```'), EDITED)

    def test_it_keeps_the_quotes_of_a_caption_that_is_itself_a_quotation(self) -> None:
        # A caption that is a quoted phrase must survive.
        quoted = 'A sign reading "OPEN" hangs in the window.'

        self.assertEqual(strip_wrapping_quotes(quoted), quoted)

    def test_an_empty_reply_cleans_to_nothing(self) -> None:
        self.assertEqual(clean_edited_caption("   \n  "), "")


class EditCaptionsRejectionTests(unittest.TestCase):
    def test_an_empty_reply_is_rejected(self) -> None:
        self.assertIsNotNone(edit_rejection_reason(ORIGINAL, "  "))

    def test_a_runaway_reply_is_rejected(self) -> None:
        self.assertIsNotNone(edit_rejection_reason(ORIGINAL, "word " * len(ORIGINAL)))

    def test_a_stub_reply_is_rejected(self) -> None:
        self.assertIsNotNone(edit_rejection_reason(ORIGINAL, "Yes."))

    def test_a_short_reply_that_is_still_a_caption_is_kept(self) -> None:
        # A bare ratio floor would reject "shorten to one sentence".
        long_original = " ".join([ORIGINAL] * 12)
        shortened = "A woman walks along a wet street at night."

        self.assertGreater(len(shortened), MIN_EDITED_CAPTION_CHARS)
        self.assertLess(len(shortened), len(long_original) * 0.25)
        self.assertIsNone(edit_rejection_reason(long_original, shortened))

    def test_a_reply_at_the_bounds_is_kept(self) -> None:
        original = "x" * 100

        self.assertIsNone(edit_rejection_reason(original, "y" * 400))
        self.assertIsNone(edit_rejection_reason(original, "y" * 25))

    def test_an_ordinary_edit_is_kept(self) -> None:
        self.assertIsNone(edit_rejection_reason(ORIGINAL, EDITED))


class EditCaptionsValidationTests(unittest.TestCase):
    def test_a_blank_instruction_is_refused(self) -> None:
        with TempMediaFolder() as root:
            _captioned(root, "photo.png")

            with self.assertRaises(ValueError) as caught:
                validate_edit_captions_folder(root, instruction="   ")

        self.assertIn("instruction", str(caught.exception))

    def test_a_folder_with_no_media_is_refused(self) -> None:
        with TempMediaFolder() as root:
            with self.assertRaises(ValueError) as caught:
                validate_edit_captions_folder(root, instruction=INSTRUCTION)

        self.assertIn("No supported images or videos", str(caught.exception))


class EditCaptionsJobRunTests(unittest.TestCase):
    def test_it_writes_the_edited_caption(self) -> None:
        with TempMediaFolder() as root:
            media = _captioned(root, "photo.png")

            with patch(
                "dataforge.modules.captions.operations.edit_captions.edit_caption",
                return_value=EDITED,
            ):
                result = _run(root)

            self.assertEqual(_caption_text(media), EDITED)
            self.assertEqual(result["stats"]["success"], 1)
            self.assertEqual(result["results"][0]["description"], EDITED)

    def test_a_caption_saved_while_the_model_runs_is_kept(self) -> None:
        with TempMediaFolder() as root:
            media = _captioned(root, "photo.png")

            def edit(*_args, **_kwargs) -> str:
                media.with_suffix(".txt").write_text("Typed by hand meanwhile.", encoding="utf-8")
                return EDITED

            with patch(
                "dataforge.modules.captions.operations.edit_captions.edit_caption", side_effect=edit
            ):
                result = _run(root)

            self.assertEqual(_caption_text(media), "Typed by hand meanwhile.")
            self.assertEqual(result["stats"]["caption_changed"], 1)

    def test_an_identical_reply_counts_unchanged_and_writes_nothing(self) -> None:
        with TempMediaFolder() as root:
            media = _captioned(root, "photo.png")
            before = media.with_suffix(".txt").stat().st_mtime_ns

            with patch(
                "dataforge.modules.captions.operations.edit_captions.edit_caption",
                return_value=f"  {ORIGINAL}  ",
            ):
                result = _run(root)

            self.assertEqual(result["stats"]["unchanged"], 1)
            self.assertEqual(result["stats"]["success"], 0)
            self.assertEqual(media.with_suffix(".txt").stat().st_mtime_ns, before)

    def test_a_captionless_file_never_reaches_the_model(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "photo.png")

            with patch("dataforge.modules.captions.operations.edit_captions.edit_caption") as model:
                result = _run(root)

            model.assert_not_called()
            self.assertEqual(result["stats"]["no_caption"], 1)

    def test_a_rejected_reply_leaves_the_caption_alone_and_retries(self) -> None:
        with TempMediaFolder() as root:
            media = _captioned(root, "photo.png")

            with patch(
                "dataforge.modules.captions.operations.edit_captions.edit_caption",
                return_value="Yes.",
            ) as model:
                result = _run(root)

            self.assertEqual(_caption_text(media), ORIGINAL)
            self.assertEqual(result["stats"]["rejected"], 1)
            self.assertEqual(model.call_count, MAX_MODEL_ATTEMPTS)

    def test_a_rejection_that_clears_on_retry_succeeds(self) -> None:
        with TempMediaFolder() as root:
            media = _captioned(root, "photo.png")

            with patch(
                "dataforge.modules.captions.operations.edit_captions.edit_caption",
                side_effect=["Yes.", "No.", EDITED],
            ) as model:
                result = _run(root)

            self.assertEqual(_caption_text(media), EDITED)
            self.assertEqual(result["stats"]["success"], 1)
            self.assertEqual(model.call_count, 3)

    def test_a_failed_request_counts_an_api_error(self) -> None:
        with TempMediaFolder() as root:
            media = _captioned(root, "photo.png")

            with patch(
                "dataforge.modules.captions.operations.edit_captions.edit_caption",
                return_value=None,
            ) as model:
                result = _run(root)

            self.assertEqual(_caption_text(media), ORIGINAL)
            self.assertEqual(result["stats"]["api_error"], 1)
            self.assertEqual(model.call_count, MAX_MODEL_ATTEMPTS)

    def test_every_handled_file_counts_toward_processed(self) -> None:
        with TempMediaFolder() as root:
            _captioned(root, "a.png")
            _captioned(root, "b.png")
            _captioned(root, "c.png")
            write_media(root, "d.png")

            with patch(
                "dataforge.modules.captions.operations.edit_captions.edit_caption",
                side_effect=[EDITED, ORIGINAL, "Yes.", "Yes.", "Yes."],
            ):
                result = _run(root)

            self.assertEqual(result["processed"], result["total"])
            self.assertEqual(result["stats"]["success"], 1)
            self.assertEqual(result["stats"]["unchanged"], 1)
            self.assertEqual(result["stats"]["rejected"], 1)
            self.assertEqual(result["stats"]["no_caption"], 1)

    def test_the_system_prompt_is_built_once_for_the_whole_run(self) -> None:
        with TempMediaFolder() as root:
            _captioned(root, "a.png")
            _captioned(root, "b.png")
            _captioned(root, "c.png")

            with (
                patch(
                    "dataforge.modules.captions.operations.edit_captions.build_edit_system_prompt",
                    return_value="SYSTEM",
                ) as build,
                patch(
                    "dataforge.modules.captions.operations.edit_captions.edit_caption",
                    return_value=EDITED,
                ),
            ):
                _run(root)

            # Once for prose captions and once for Ideogram ones.
            self.assertEqual(
                [call.kwargs["ideogram"] for call in build.call_args_list], [False, True]
            )

    def test_the_job_reads_the_folder_prompt_only_when_placed(self) -> None:
        for placement, has_file, expected in (
            ("after", True, True),
            ("off", True, False),
            ("before", False, False),
        ):
            with self.subTest(placement=placement, has_file=has_file), TempMediaFolder() as root:
                _captioned(root, "a.png")
                if has_file:
                    (root / ".sysprompt").write_text(SYSPROMPT, encoding="utf-8")

                with patch(
                    "dataforge.modules.captions.operations.edit_captions.edit_caption",
                    return_value=EDITED,
                ) as edit:
                    _run(root, sysprompt_placement=placement)

                system_prompt = edit.call_args.args[1]
                self.assertEqual("Name the subject first." in system_prompt, expected)


class EditCaptionsBackupTests(unittest.TestCase):
    def test_the_original_goes_to_the_backup_folder(self) -> None:
        with TempMediaFolder() as root:
            media = _captioned(root, "photo.png")

            with patch(
                "dataforge.modules.captions.operations.edit_captions.edit_caption",
                return_value=EDITED,
            ):
                _run(root, backup=True)

            self.assertEqual(_caption_text(media), EDITED)
            backed_up = root / ".backup" / "photo.txt"
            self.assertEqual(backed_up.read_text(encoding="utf-8-sig").strip(), ORIGINAL)

    def test_a_caption_two_files_share_is_edited_and_backed_up_once(self) -> None:
        with TempMediaFolder() as root:
            media = _captioned(root, "scene.jpg")
            write_media(root, "scene.png")

            with patch(
                "dataforge.modules.captions.operations.edit_captions.edit_caption",
                return_value=EDITED,
            ) as edit:
                result = _run(root, backup=True)

            self.assertEqual(edit.call_count, 1)
            self.assertEqual(_caption_text(media), EDITED)
            backed_up = root / ".backup" / "scene.txt"
            self.assertEqual(backed_up.read_text(encoding="utf-8-sig").strip(), ORIGINAL)
            self.assertEqual(result["results"][0]["shared_with"], ["scene.png"])

    def test_backup_off_leaves_an_existing_backup_untouched(self) -> None:
        with TempMediaFolder() as root:
            media = _captioned(root, "photo.png")
            (root / ".backup").mkdir()
            earlier = root / ".backup" / "photo.txt"
            earlier.write_text("An earlier caption backup.", encoding="utf-8")

            with patch(
                "dataforge.modules.captions.operations.edit_captions.edit_caption",
                return_value=EDITED,
            ):
                result = _run(root, backup=False)

            self.assertEqual(result["stats"]["success"], 1)
            self.assertEqual(_caption_text(media), EDITED)
            self.assertEqual(earlier.read_text(encoding="utf-8"), "An earlier caption backup.")

    def test_a_failed_backup_leaves_the_caption_and_carries_on(self) -> None:
        # A failed backup must not be followed by a write.
        with TempMediaFolder() as root:
            first = _captioned(root, "a.png")
            second = _captioned(root, "b.png")
            real_copy = __import__("shutil").copy2
            calls: list[int] = []

            def flaky_copy(src, dst, *args, **kwargs):
                calls.append(1)
                if len(calls) == 1:
                    raise OSError("denied")
                return real_copy(src, dst, *args, **kwargs)

            with (
                patch("dataforge.modules.captions.backup_dir.shutil.copy2", side_effect=flaky_copy),
                patch(
                    "dataforge.modules.captions.operations.edit_captions.edit_caption",
                    return_value=EDITED,
                ),
            ):
                result = _run(root, backup=True)

            self.assertEqual(_caption_text(first), ORIGINAL)
            self.assertEqual(result["stats"]["write_error"], 1)
            self.assertEqual(_caption_text(second), EDITED)
            self.assertEqual(result["stats"]["success"], 1)

    def test_unchanged_and_captionless_files_are_not_backed_up(self) -> None:
        with TempMediaFolder() as root:
            _captioned(root, "a.png")
            write_media(root, "b.png")

            with patch(
                "dataforge.modules.captions.operations.edit_captions.edit_caption",
                return_value=ORIGINAL,
            ):
                _run(root, backup=True)

            self.assertEqual(list((root / ".backup").glob("*.txt")), [])

    def test_an_unusable_backup_folder_fails_the_whole_job(self) -> None:
        with TempMediaFolder() as root:
            _captioned(root, "photo.png")

            with patch("pathlib.Path.mkdir", side_effect=OSError("denied")):
                with self.assertRaises(ValueError) as caught:
                    _run(root, backup=True)

        self.assertIn(".backup", str(caught.exception))


class EditCaptionsCancellationTests(unittest.TestCase):
    def test_cancelling_between_the_model_and_the_write_leaves_that_file_alone(self) -> None:
        # A cancelled file is not copied.
        with TempMediaFolder() as root:
            media = _captioned(root, "photo.png")
            cancelled: list[int] = []

            def cancel_once_the_model_answered() -> bool:
                return bool(cancelled)

            def model(*_args: object, **_kwargs: object) -> str:
                cancelled.append(1)
                return EDITED

            with patch(
                "dataforge.modules.captions.operations.edit_captions.edit_caption",
                side_effect=model,
            ):
                _run(root, backup=True, should_cancel=cancel_once_the_model_answered)

            self.assertEqual(_caption_text(media), ORIGINAL)
            self.assertEqual(list((root / ".backup").glob("*.txt")), [])


class EditCaptionsRequestTests(unittest.TestCase):
    def test_the_request_carries_the_caption_as_text_and_the_chosen_effort(self) -> None:
        client = FakeChatClient(EDITED)

        from testing_fixtures import get_test_context

        edit_caption(
            client,
            build_edit_system_prompt(INSTRUCTION),
            ORIGINAL,
            settings=ModelSettings(
                thinking="low", app_settings=get_test_context().settings.effective()
            ),
        )

        user_message = client.last["messages"][1]
        self.assertEqual(user_message["role"], "user")
        self.assertIsInstance(user_message["content"], str)
        self.assertIn(ORIGINAL, user_message["content"])
        self.assertEqual(client.last["extra_body"]["reasoning_effort"], "low")

    def test_a_run_sends_the_choice_the_served_template_offers(self) -> None:
        cases = ((("low", "xhigh"), "max", "xhigh"), (("off", "on"), "medium", None))
        for offered, chosen, sent in cases:
            with self.subTest(offered=offered), TempMediaFolder() as root:
                _captioned(root, "photo.png")
                client = FakeChatClient(EDITED)

                with (
                    patch("dataforge.platform.model_server.served_model.model_client") as factory,
                    patch(
                        "dataforge.platform.model_server.served_model.read_served_model",
                        return_value=ServedModel("served", offered),
                    ),
                ):
                    factory.return_value.__enter__.return_value = client
                    _run(root, thinking=chosen)

                self.assertEqual(client.last["extra_body"].get("reasoning_effort"), sent)
                kwargs = client.last["extra_body"]["chat_template_kwargs"]
                self.assertEqual(kwargs.get("reasoning_effort"), sent)


class EditCaptionsVisionTests(unittest.TestCase):
    def test_the_vision_prompts_name_the_media_and_keep_four_rules(self) -> None:
        prompts = build_edit_system_prompts(INSTRUCTION, vision=True)

        for kind, media in (("image", "the image"), ("video", "keyframes")):
            with self.subTest(kind=kind):
                prompt = prompts[kind]
                objective = prompt[prompt.index("# Objective") : prompt.index("# Edit to apply")]
                self.assertIn(media, objective)
                self.assertNotIn("all you are given", objective)
                self.assertEqual(_rules_section(prompt).count("\n- "), 4)
                self.assertNotIn("Add nothing the caption does not already state", prompt)

    def test_without_vision_both_kinds_share_the_text_only_prompt(self) -> None:
        prompts = build_edit_system_prompts(INSTRUCTION, vision=False)

        self.assertEqual(prompts["image"], build_edit_system_prompt(INSTRUCTION))
        self.assertEqual(prompts["video"], prompts["image"])

    def test_a_vision_run_sends_the_image_with_the_caption(self) -> None:
        client = FakeChatClient(EDITED)
        with TempMediaFolder() as root:
            media = _captioned(root, "photo.png")

            with patch("dataforge.platform.model_server.served_model.model_client") as factory:
                factory.return_value.__enter__.return_value = client
                result = _run(root, vision=True)

            self.assertEqual(result["stats"]["success"], 1)
            self.assertEqual(_caption_text(media), EDITED)
            self.assertEqual(len(image_urls(client.last["messages"])), 1)
            self.assertIn("the image it describes", client.last["messages"][0]["content"])
            user_text = client.last["messages"][1]["content"][-1]["text"]
            self.assertIn(ORIGINAL, user_text)

    def test_a_text_only_run_sends_no_media(self) -> None:
        client = FakeChatClient(EDITED)
        with TempMediaFolder() as root:
            _captioned(root, "photo.png")

            with patch("dataforge.platform.model_server.served_model.model_client") as factory:
                factory.return_value.__enter__.return_value = client
                _run(root)

            self.assertIsInstance(client.last["messages"][1]["content"], str)

    def test_a_video_without_keyframes_counts_a_frame_error_and_is_left_alone(self) -> None:
        with TempMediaFolder() as root:
            media = _captioned(root, "clip.mp4")

            with (
                patch(
                    "dataforge.modules.captions.model_media.extract_video_keyframes",
                    return_value=None,
                ),
                patch("dataforge.modules.captions.operations.edit_captions.edit_caption") as model,
            ):
                result = _run(root, vision=True)

            model.assert_not_called()
            self.assertEqual(result["stats"]["frame_error"], 1)
            self.assertEqual(result["processed"], 1)
            self.assertEqual(_caption_text(media), ORIGINAL)

    def test_vision_lets_a_short_caption_grow_past_the_ratio(self) -> None:
        original = "A woman standing outdoors."
        expanded = "A woman in a long red coat and black boots stands on a wet street. " * 3

        self.assertIsNotNone(edit_rejection_reason(original, expanded))
        self.assertIsNone(edit_rejection_reason(original, expanded, vision=True))
        self.assertIsNotNone(
            edit_rejection_reason(original, "x" * (MAX_VISION_EDIT_CHARS + 1), vision=True)
        )


IDEOGRAM_CAPTION = """{
  "high_level_description": "A woman walked along the wet street.",
  "compositional_deconstruction": {
    "background": "A city street at night.",
    "elements": [
      {"type": "obj", "bbox": [100, 200, 900, 600], "desc": "A woman in a red coat walked."}
    ]
  }
}"""


class EditCaptionsIdeogramTests(unittest.TestCase):
    def _media(self, root: Path) -> Path:
        media = write_media(root, "photo.png")
        media.with_suffix(".json").write_text(IDEOGRAM_CAPTION, encoding="utf-8")
        return media

    def test_the_model_edits_the_text_fields_and_the_json_stays_as_written(self) -> None:
        reply = json.dumps(
            {
                "Description": "A woman walks along the wet street.",
                "Background": "A city street at night.",
                "Element 1": "A woman in a red coat walks.",
            }
        )
        with TempMediaFolder() as root:
            media = self._media(root)

            with patch(
                "dataforge.modules.captions.operations.edit_captions.edit_caption",
                return_value=reply,
            ) as mock_edit:
                result = _run(root)

            text = media.with_suffix(".json").read_text(encoding="utf-8").rstrip("\n")

        self.assertEqual(result["stats"]["success"], 1)
        self.assertTrue(mock_edit.call_args.kwargs["ideogram"])
        self.assertIn(
            "# Output Format\nReply with the same JSON object", mock_edit.call_args.args[1]
        )
        self.assertEqual(
            json.loads(mock_edit.call_args.args[2]),
            {
                "Description": "A woman walked along the wet street.",
                "Background": "A city street at night.",
                "Element 1": "A woman in a red coat walked.",
            },
        )
        self.assertEqual(
            text,
            IDEOGRAM_CAPTION.replace("walked along", "walks along").replace(
                "coat walked.", "coat walks."
            ),
        )

    def test_a_reply_with_other_fields_is_rejected_and_the_caption_kept(self) -> None:
        reply = json.dumps({"Description": "A woman walks.", "Mood": "calm"})
        with TempMediaFolder() as root:
            media = self._media(root)

            with patch(
                "dataforge.modules.captions.operations.edit_captions.edit_caption",
                return_value=reply,
            ):
                result = _run(root)

            text = media.with_suffix(".json").read_text(encoding="utf-8")

        self.assertEqual(result["stats"]["rejected"], 1)
        self.assertEqual(text, IDEOGRAM_CAPTION)

    def test_failed_job_error_names_db_saved_vision_model(self) -> None:
        import tempfile
        import time

        from dataforge.engine.operation import Scope
        from dataforge.modules.captions.wire import EditCaptionsRunSettings
        from dataforge.platform.wire import AppSettingsUpdate
        from testing_fixtures import FakeChatClient, create_test_context

        tmp = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(tmp)
        media_dir = root / "media"
        media_dir.mkdir()
        write_media(media_dir, "a.png")
        write_txt_caption(media_dir / "a.png", "Original caption.")
        ctx = create_test_context(db_path=root / "db.sqlite")
        self.addCleanup(ctx.db.close_all_connections)
        ctx.settings.update(AppSettingsUpdate(vision_model="db-custom-qwen"))

        with (
            patch.dict("os.environ", {}, clear=True),
            patch(
                "dataforge.platform.model_server.client.create_openai_client",
                return_value=FakeChatClient(""),
            ),
            patch(
                "dataforge.modules.captions.operations.edit_captions.edit_caption",
                return_value=None,
            ),
        ):
            run = ctx.engine.start(
                "edit_captions",
                Scope(folder=media_dir),
                EditCaptionsRunSettings(instruction="Shorten."),
            )
            deadline = time.monotonic() + 10.0
            while time.monotonic() < deadline:
                job = ctx.engine.get_job(run.id)
                if job is not None and job.status in ("completed", "failed", "cancelled"):
                    break
                time.sleep(0.01)

        assert job is not None
        self.assertEqual(job.status, "failed")
        self.assertIsNotNone(job.error)
        self.assertIn("db-custom-qwen", job.error or "")

    def test_edit_stream_guard_aborts_runaway_answer_but_ignores_long_thinking(self) -> None:
        guard = edit_stream_guard(ORIGINAL, vision=False)

        # Inline <think> longer than the ceiling must never abort before </think>.
        self.assertIsNone(guard("<think>" + ("reasoning " * 500), ""))
        # Valid short answer after long thinking must not abort.
        self.assertIsNone(guard("<think>" + ("reasoning " * 500) + "</think>" + EDITED, ""))
        # Visible answer far past 4x + margin aborts and returns partial text for REJECTED.
        abort = guard(" ".join(f"word{i}" for i in range(120)), "")
        self.assertIsNotNone(abort)
        assert abort is not None
        self.assertTrue(abort.return_partial)

    def test_edit_stream_guard_aborts_live_stream_and_marks_file_rejected(self) -> None:
        from types import SimpleNamespace

        chunks_read = 0
        closed = False

        class _RunawayStream:
            def __iter__(self):
                nonlocal chunks_read
                for index in range(100):
                    chunks_read += 1
                    yield SimpleNamespace(
                        choices=[
                            SimpleNamespace(
                                delta=SimpleNamespace(
                                    content=f"extra detail sentence {index} ",
                                    reasoning_content=None,
                                ),
                                finish_reason=None,
                            )
                        ]
                    )

            def close(self) -> None:
                nonlocal closed
                closed = True

        client = SimpleNamespace(
            chat=SimpleNamespace(
                completions=SimpleNamespace(create=lambda **_kwargs: _RunawayStream())
            ),
            close=lambda: None,
        )
        with (
            TempMediaFolder() as root,
            patch(
                "dataforge.platform.model_server.client.create_openai_client",
                return_value=client,
            ),
        ):
            media = _captioned(root, "photo.png")
            result = _run(root, backup=False)

            self.assertEqual(result["stats"]["rejected"], 1)
            self.assertEqual(_caption_text(media), ORIGINAL)

        self.assertTrue(closed)
        # 3 attempts each aborting well before 100 chunks.
        self.assertLess(chunks_read, 90)


if __name__ == "__main__":
    unittest.main()
