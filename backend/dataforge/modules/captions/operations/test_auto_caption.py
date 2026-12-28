from __future__ import annotations

import base64
import json
import os
import unittest
from pathlib import Path
from unittest.mock import patch

from testing_fixtures import isolate_test_database

isolate_test_database()

from PIL import Image

from dataforge.assets.constants import VIDEO_KEYFRAME_COUNT
from dataforge.assets.probe.stills import AUDIO_MAX_SECONDS, MediaFrames
from dataforge.engine.folder_view import ScanFolderView
from dataforge.engine.operation import PlanContext, PlanServices, Scope
from dataforge.modules.captions.model_media import load_media_images
from dataforge.modules.captions.operations.auto_caption import (
    AUDIO_OBJECTIVE_SENTENCE,
    AUDIO_USER_SENTENCE,
    AUTO_CAPTION_OPERATION,
    MOTION_OBJECTIVE_SENTENCE,
    CaptionPrompts,
    _build_user_text,
    auto_caption_failure_message,
    build_system_prompt,
    complete_caption,
    list_auto_caption_media,
    process_media,
    run_auto_caption_job,
    validate_auto_caption_folder,
)
from dataforge.modules.captions.wire import AutoCaptionJobSettings
from dataforge.platform.model_server.client import MAX_MODEL_ATTEMPTS, ModelSettings
from dataforge.platform.settings import resolve_env_settings
from testing_fixtures import (
    FakeChatClient,
    TempMediaFolder,
    get_test_context,
    stub_served_model,
    write_gif,
    write_media,
    write_mp4_video,
    write_sysprompt,
    write_txt_caption,
)


def _changes():
    return get_test_context().changes


def _settings():
    return get_test_context().settings.effective()


LAYOUT = "compositional_deconstruction"
POLISHED_CAPTION = (
    "A detailed portrait with warm sunlight falling across the subject's face "
    "and soft shadows in the background, with layered textures in the clothing, "
    "subtle color grading, reflective highlights, and rich environmental context "
    "that makes this caption substantially longer than the short draft threshold."
)

SYSTEM_PROMPTS = CaptionPrompts(
    from_draft={"image": "system prompt", "video": "system prompt"},
    from_scratch={"image": "scratch prompt", "video": "scratch prompt"},
)

FAKE_WAV = b"RIFF$\x00\x00\x00WAVEfmt fake pcm payload for the request assertions"


def _user_parts(client: FakeChatClient) -> list[dict]:
    return client.last["messages"][1]["content"]


def _part_types(client: FakeChatClient) -> list[str]:
    return [part["type"] for part in _user_parts(client)]


def _user_text(client: FakeChatClient) -> str:
    return [part["text"] for part in _user_parts(client) if part["type"] == "text"][-1]


def _audio_payloads(request: dict) -> list[bytes]:
    return [
        base64.b64decode(part["input_audio"]["data"])
        for part in request["messages"][1]["content"]
        if part.get("type") == "input_audio"
    ]


def setUpModule() -> None:
    stub_served_model()


class AutoCaptionVideoUnitTests(unittest.TestCase):
    def test_list_auto_caption_media_includes_mp4_and_gif(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "photo.png")
            write_mp4_video(root, "clip.mp4")
            write_gif(root, "loop.gif")

            names = [path.name for path in list_auto_caption_media(root)]

        self.assertCountEqual(names, ["clip.mp4", "loop.gif", "photo.png"])

    def test_build_video_system_prompt_mentions_sequence(self) -> None:
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Focus on the subject.")

            prompt = build_system_prompt(root, media_kind="video")

        self.assertIn("video", prompt.lower())
        self.assertIn("chronological order", prompt.lower())
        self.assertIn("Focus on the subject.", prompt)

    def test_video_prompt_licenses_reading_motion_across_frames(self) -> None:
        # Without this a walking subject is captioned as standing.
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Focus on the subject.")

            self.assertIn(MOTION_OBJECTIVE_SENTENCE, build_system_prompt(root, media_kind="video"))
            self.assertNotIn(
                MOTION_OBJECTIVE_SENTENCE, build_system_prompt(root, media_kind="image")
            )

    def test_system_prompt_does_not_promise_a_fixed_frame_count(self) -> None:
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Focus on the subject.")

            prompt = build_system_prompt(root, media_kind="video")

        # Output-length guidance says "80-120 words".
        self.assertNotIn(f"{VIDEO_KEYFRAME_COUNT} keyframes", prompt)

    def test_complete_caption_sends_all_video_keyframes(self) -> None:
        with TempMediaFolder() as root:
            video = write_mp4_video(root, "clip.mp4")
            frames = [
                Image.new("RGB", (320, 240), color="green") for _ in range(VIDEO_KEYFRAME_COUNT)
            ]
            client = FakeChatClient("A polished video caption.")

            caption = complete_caption(
                client,
                video,
                "Video system prompt",
                "Draft video caption",
                frames=MediaFrames(images=frames),
                settings=ModelSettings(app_settings=_settings()),
            )

        self.assertEqual(caption, "A polished video caption.")
        self.assertEqual(_part_types(client).count("image_url"), VIDEO_KEYFRAME_COUNT)
        self.assertIn("chronological order", _user_text(client).lower())
        self.assertIn(str(VIDEO_KEYFRAME_COUNT), _user_text(client))

    def test_the_user_text_states_the_span_it_sampled(self) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")
            client = FakeChatClient("A polished caption.")

            complete_caption(
                client,
                media,
                "System prompt",
                "Draft",
                frames=MediaFrames(
                    images=[Image.new("RGB", (64, 64)) for _ in range(2)],
                    timestamps=[0.0, 239 / 30],
                ),
                settings=ModelSettings(app_settings=_settings()),
            )

        self.assertIn("8.0 seconds", _user_text(client))


class AutoCaptionGifTests(unittest.TestCase):
    def test_the_user_text_is_the_image_prompt_with_no_frame_count(self) -> None:
        with TempMediaFolder() as root:
            media = write_gif(root, "short.gif", frames=5)
            frames = load_media_images(media, settings=_settings())
            assert isinstance(frames, MediaFrames)
            client = FakeChatClient("A polished GIF caption.")

            complete_caption(
                client,
                media,
                "System prompt",
                "Draft",
                frames=frames,
                settings=ModelSettings(app_settings=_settings()),
            )

        self.assertIn("Caption the image", _user_text(client))
        self.assertNotIn("keyframes", _user_text(client))
        self.assertEqual(_part_types(client), ["image_url", "text"])

    def test_reading_the_first_frame_leaves_the_gif_movable(self) -> None:
        with TempMediaFolder() as root:
            media = write_gif(root, "loop.gif", frames=12)

            load_media_images(media, settings=_settings())

            media.rename(root / "moved.gif")


class AutoCaptionFolderValidationTests(unittest.TestCase):
    def test_validate_requires_sysprompt(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "photo.png")

            with self.assertRaisesRegex(ValueError, ".sysprompt"):
                validate_auto_caption_folder(root)

    def test_validate_refuses_an_empty_sysprompt(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "photo.png")
            write_sysprompt(root, "  ")

            with self.assertRaisesRegex(ValueError, ".sysprompt"):
                validate_auto_caption_folder(root)

    def test_validate_accepts_a_parent_folder_sysprompt(self) -> None:
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Describe the scene.")
            child = root / "portraits"
            child.mkdir()
            write_media(child, "photo.png")

            validate_auto_caption_folder(child)

    def test_captions_with_the_parent_folder_sysprompt(self) -> None:
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Name every animal in the frame.")
            child = root / "portraits"
            child.mkdir()

            prompt = build_system_prompt(child, media_kind="image")

        self.assertIn("Name every animal in the frame.", prompt)

    def test_validate_requires_supported_media(self) -> None:
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Describe the scene.")

            with self.assertRaisesRegex(ValueError, "No supported images or videos"):
                validate_auto_caption_folder(root)


class AutoCaptionJobRunTests(unittest.TestCase):
    def test_run_job_records_api_errors(self) -> None:
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Describe the scene.")
            write_txt_caption(write_media(root, "photo.png"), "Draft.")

            with patch(
                "dataforge.modules.captions.operations.auto_caption.complete_caption",
                return_value=None,
            ) as mock_complete:
                result = run_auto_caption_job(root, changes=_changes(), app_settings=_settings())

        self.assertEqual(result["stats"]["api_error"], 1)
        self.assertEqual(result["results"][0]["status"], "api_error")
        self.assertEqual(mock_complete.call_count, MAX_MODEL_ATTEMPTS)

    def test_run_job_separates_unreadable_media_from_model_failures(self) -> None:
        # A file that never decoded is not an api_error.
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Describe the scene.")
            broken = root / "broken.png"
            broken.write_bytes(b"not an image")
            write_txt_caption(broken, "Draft.")

            with patch(
                "dataforge.modules.captions.operations.auto_caption.complete_caption"
            ) as mock_complete:
                result = run_auto_caption_job(root, changes=_changes(), app_settings=_settings())

        self.assertEqual(result["stats"]["read_error"], 1)
        self.assertEqual(result["stats"]["api_error"], 0)
        self.assertEqual(result["results"][0]["status"], "read_error")
        self.assertTrue(result["results"][0]["message"])
        mock_complete.assert_not_called()

    def test_process_media_retries_until_the_caption_is_usable(self) -> None:
        for failures in ([None, None], ["too short"]):
            with (
                self.subTest(failures=failures),
                TempMediaFolder() as root,
                patch(
                    "dataforge.modules.captions.operations.auto_caption.complete_caption",
                    side_effect=[*failures, POLISHED_CAPTION],
                ) as mock_complete,
            ):
                media = write_media(root, "photo.png")
                write_txt_caption(media, "Draft.")

                caption, status, _message, audio_missing = process_media(
                    object(),
                    media,
                    SYSTEM_PROMPTS,
                    settings=ModelSettings(app_settings=_settings()),
                )

                self.assertEqual(status, "success")
                self.assertEqual(caption, POLISHED_CAPTION)
                self.assertFalse(audio_missing)
                self.assertEqual(mock_complete.call_count, len(failures) + 1)

    def test_process_media_exhausts_retries_on_too_short(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            write_txt_caption(media, "Draft.")

            with patch(
                "dataforge.modules.captions.operations.auto_caption.complete_caption",
                return_value="short",
            ) as mock_complete:
                caption, status, _message, audio_missing = process_media(
                    object(),
                    media,
                    SYSTEM_PROMPTS,
                    settings=ModelSettings(app_settings=_settings()),
                )

        self.assertEqual(status, "too_short")
        self.assertEqual(caption, "short")
        self.assertFalse(audio_missing)
        self.assertEqual(mock_complete.call_count, MAX_MODEL_ATTEMPTS)

    def test_a_lowered_threshold_accepts_a_caption_the_default_calls_too_short(self) -> None:
        # Read per call; bound at import, the caption is rejected until attempts run out.
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            write_txt_caption(media, "Draft.")

            with (
                patch.dict(os.environ, {"DRAFT_CAPTION_THRESHOLD": "8"}),
                patch(
                    "dataforge.modules.captions.operations.auto_caption.complete_caption",
                    return_value="A short caption.",
                ) as mock_complete,
            ):
                caption, status, _message, _audio_missing = process_media(
                    object(),
                    media,
                    SYSTEM_PROMPTS,
                    settings=ModelSettings(app_settings=resolve_env_settings()),
                )

        self.assertEqual(status, "success")
        self.assertEqual(caption, "A short caption.")
        self.assertEqual(mock_complete.call_count, 1)

    def test_a_lowered_threshold_leaves_a_draft_the_default_would_complete(self) -> None:
        # A low threshold skips the draft without asking the model.
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            write_txt_caption(media, "Draft.")

            with (
                patch.dict(os.environ, {"DRAFT_CAPTION_THRESHOLD": "4"}),
                patch(
                    "dataforge.modules.captions.operations.auto_caption.complete_caption"
                ) as mock_complete,
            ):
                caption, status, _message, _audio_missing = process_media(
                    object(),
                    media,
                    SYSTEM_PROMPTS,
                    settings=ModelSettings(app_settings=resolve_env_settings()),
                )

        self.assertEqual(status, "skipped_long")
        self.assertIsNone(caption)
        mock_complete.assert_not_called()

    def test_run_job_trims_surrounding_whitespace_from_completed_caption(self) -> None:
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Describe the scene.")
            media = write_media(root, "photo.png")
            write_txt_caption(media, "Draft.")

            with patch(
                "dataforge.modules.captions.operations.auto_caption.complete_caption",
                return_value=f" \n{POLISHED_CAPTION}\n\n ",
            ):
                result = run_auto_caption_job(root, changes=_changes(), app_settings=_settings())

            self.assertEqual(
                media.with_suffix(".txt").read_text(encoding="utf-8"), POLISHED_CAPTION
            )

        self.assertEqual(result["stats"]["success"], 1)
        self.assertEqual(result["results"][0]["description"], POLISHED_CAPTION)

    def test_a_caption_saved_while_the_model_runs_is_kept(self) -> None:
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Describe the scene.")
            media = write_media(root, "photo.png")
            write_txt_caption(media, "Draft.")

            def complete(*_args, **_kwargs) -> str:
                write_txt_caption(media, "Typed by hand meanwhile.")
                return POLISHED_CAPTION

            with patch(
                "dataforge.modules.captions.operations.auto_caption.complete_caption",
                side_effect=complete,
            ):
                result = run_auto_caption_job(root, changes=_changes(), app_settings=_settings())

            self.assertEqual(
                media.with_suffix(".txt").read_text(encoding="utf-8"), "Typed by hand meanwhile."
            )
        self.assertEqual(result["stats"]["caption_changed"], 1)
        self.assertEqual(result["stats"]["success"], 0)

    def test_a_file_moved_while_the_model_runs_gets_no_caption_behind(self) -> None:
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Describe the scene.")
            media = write_media(root, "photo.png")
            caption = write_txt_caption(media, "Draft.")

            def complete(*_args, **_kwargs) -> str:
                media.unlink()
                caption.unlink()
                return POLISHED_CAPTION

            with patch(
                "dataforge.modules.captions.operations.auto_caption.complete_caption",
                side_effect=complete,
            ):
                result = run_auto_caption_job(root, changes=_changes(), app_settings=_settings())

            self.assertFalse(caption.exists())
        self.assertEqual(result["stats"]["caption_changed"], 1)

    def test_a_file_without_a_caption_is_captioned_from_scratch(self) -> None:
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Describe the scene.")
            media = write_media(root, "photo.png")

            with patch(
                "dataforge.modules.captions.operations.auto_caption.complete_caption",
                return_value=POLISHED_CAPTION,
            ) as mock_complete:
                result = run_auto_caption_job(root, changes=_changes(), app_settings=_settings())

            self.assertEqual(result["stats"]["success"], 1)
            self.assertEqual(
                media.with_suffix(".txt").read_text(encoding="utf-8"), POLISHED_CAPTION
            )
            system_prompt, draft = mock_complete.call_args.args[2:4]
            self.assertEqual(draft, "")
            self.assertNotIn("very close guidance", system_prompt)

    def test_a_from_scratch_request_asks_for_no_description(self) -> None:
        text = _build_user_text("", "image", 1)

        self.assertNotIn("description", text.lower())
        self.assertIn("Caption the image", text)

    def test_the_preview_tells_drafts_from_captions_to_write(self) -> None:
        with TempMediaFolder() as root:
            draft = write_media(root, "draft.png")
            write_txt_caption(draft, "A dog.")
            fresh = write_media(root, "fresh.png")
            long_media = write_media(root, "long.png")
            write_txt_caption(long_media, "word " * 200)
            broken = write_media(root, "broken.png")
            broken.with_suffix(".txt").write_bytes("x".encode("utf-16"))
            shared_jpg = write_media(root, "shared.jpg")
            shared_png = write_media(root, "shared.png")

            preview = AUTO_CAPTION_OPERATION.plan(
                PlanContext(
                    folder_view=ScanFolderView(root),
                    settings=_settings(),
                    services=PlanServices(vision="ready"),
                ),
                Scope(folder=root),
                AutoCaptionJobSettings(),
            )
            counts = {entry.key: entry.count for entry in preview.legend}
            effects = {entry.name: entry.effect for entry in preview.files}

        self.assertEqual(
            counts,
            {"from_scratch": 2, "draft": 1, "keep": 1, "unsupported": 1},
        )
        self.assertEqual(
            effects,
            {
                draft.name: "draft",
                fresh.name: "from_scratch",
                long_media.name: "keep",
                broken.name: "unsupported",
                shared_jpg.name: "from_scratch",
                shared_png.name: "from_scratch",
            },
        )

    def test_run_job_reads_the_txt_draft_and_leaves_leftover_json_alone(self) -> None:
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Describe the scene.")
            media = write_media(root, "photo.png")
            write_txt_caption(media, "Text draft.")
            leftover = media.with_suffix(".json")
            leftover.write_text(
                json.dumps({"description": "Leftover JSON.", "mood": "calm"}),
                encoding="utf-8",
            )

            with patch(
                "dataforge.modules.captions.operations.auto_caption.complete_caption",
                return_value=POLISHED_CAPTION,
            ) as mock_complete:
                result = run_auto_caption_job(root, changes=_changes(), app_settings=_settings())

            self.assertEqual(
                media.with_suffix(".txt").read_text(encoding="utf-8").strip(), POLISHED_CAPTION
            )
            data = json.loads(leftover.read_text(encoding="utf-8"))

        self.assertEqual(result["stats"]["success"], 1)
        self.assertEqual(mock_complete.call_args.args[3], "Text draft.")
        self.assertEqual(data, {"description": "Leftover JSON.", "mood": "calm"})


IDEOGRAM_REPLY = json.dumps(
    {
        "high_level_description": POLISHED_CAPTION,
        "style_description": {
            "medium": "Illustration",
            "photo": "35mm, shallow depth of field",
            "aesthetics": "calm",
            "art_style": "flat vector",
            "lighting": "Soft noon light from above.",
            "color_palette": ["#112233"],
        },
        "compositional_deconstruction": {
            "background": "A beach at noon.",
            "elements": [
                {
                    "type": "obj",
                    "bbox": [100, 200, 300, 600],
                    "desc": "A dog.",
                    "color_palette": ["#FFFFFF"],
                },
                {"type": "text", "bbox": [5, 5, 5, 9], "text": "SALE", "desc": "Red letters."},
                {"type": "obj", "desc": ""},
            ],
        },
    }
)

PHOTO_STYLE = {
    "aesthetics": "calm",
    "lighting": "Soft noon light from above.",
    "photo": "35mm, shallow depth of field",
    "medium": "photograph",
}


def _write_json_caption(media: Path, caption: dict[str, object]) -> None:
    media.with_suffix(".json").write_text(json.dumps(caption), encoding="utf-8")


def _read_json_caption(path: Path) -> dict[str, object]:
    return json.loads(path.read_text(encoding="utf-8"))


class AutoCaptionIdeogramTests(unittest.TestCase):
    def _run(self, root: Path, reply: str = IDEOGRAM_REPLY):
        write_sysprompt(root, "# Describe the scene.")
        with patch(
            "dataforge.modules.captions.operations.auto_caption.request_vision_text",
            return_value=reply,
        ) as mock_request:
            result = run_auto_caption_job(
                root, caption_format="ideogram", changes=_changes(), app_settings=_settings()
            )
        return result, mock_request

    def test_a_new_caption_fills_every_photo_field_in_ideograms_order(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")

            result, mock_request = self._run(root)
            text = media.with_suffix(".json").read_text(encoding="utf-8")

        caption = json.loads(text)
        self.assertEqual(result["stats"]["success"], 1)
        self.assertIn("Describe the scene.", mock_request.call_args.args[1])
        self.assertEqual(list(caption), ["high_level_description", "style_description", LAYOUT])
        # Only photographs for now: whatever the model calls it, and never a palette.
        self.assertEqual(caption["style_description"], PHOTO_STYLE)
        self.assertEqual(list(caption["style_description"]), list(PHOTO_STYLE))
        # Boxes come back x first and are stored y first; a flat box is dropped.
        self.assertEqual(
            caption[LAYOUT],
            {
                "background": "A beach at noon.",
                "elements": [
                    {"type": "obj", "bbox": [200, 100, 600, 300], "desc": "A dog."},
                    {"type": "text", "text": "SALE", "desc": "Red letters."},
                ],
            },
        )
        self.assertIn('"bbox": [200, 100, 600, 300]', text)

    def test_a_prose_caption_is_the_draft_and_becomes_json_in_place(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            write_txt_caption(media, "A dog.")

            _result, mock_request = self._run(root)
            caption = _read_json_caption(media.with_suffix(".txt"))
            self.assertFalse(media.with_suffix(".json").exists())

        self.assertTrue(mock_request.call_args.args[3].endswith("User description:\nA dog."))
        self.assertEqual(caption["high_level_description"], POLISHED_CAPTION)

    def test_only_empty_fields_are_filled_and_the_rest_is_kept(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            description = "word " * 100
            _write_json_caption(
                media,
                {
                    "high_level_description": description,
                    "style_description": {"aesthetics": "Mine.", "color_palette": ["#000000"]},
                    LAYOUT: {"background": "Mine.", "elements": []},
                    "note": "kept",
                },
            )

            plan = AUTO_CAPTION_OPERATION.plan(
                PlanContext(
                    folder_view=ScanFolderView(root),
                    settings=_settings(),
                    services=PlanServices(vision="ready"),
                ),
                Scope(folder=root),
                AutoCaptionJobSettings(caption_format="ideogram"),
            )
            counts = {entry.key: entry.count for entry in plan.legend}
            self.assertEqual(counts["draft"], 1)
            result, _mock = self._run(root)
            caption = _read_json_caption(media.with_suffix(".json"))

        self.assertEqual(result["stats"]["success"], 1)
        self.assertEqual(caption["high_level_description"], description)
        self.assertEqual(
            caption["style_description"],
            {**PHOTO_STYLE, "aesthetics": "Mine.", "color_palette": ["#000000"]},
        )
        self.assertEqual(list(caption["style_description"]), [*PHOTO_STYLE, "color_palette"])
        self.assertEqual(caption[LAYOUT]["background"], "Mine.")
        self.assertEqual(len(caption[LAYOUT]["elements"]), 2)
        self.assertEqual(caption["note"], "kept")

    def test_a_caption_in_the_art_style_branch_keeps_it(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            layout = {"background": "A wall.", "elements": [{"type": "obj", "desc": "A cat."}]}
            _write_json_caption(
                media,
                {
                    "high_level_description": "A cat.",
                    "style_description": {"medium": "painting", "art_style": "oil on canvas"},
                    LAYOUT: layout,
                },
            )

            self._run(root)
            caption = _read_json_caption(media.with_suffix(".json"))

        self.assertEqual(
            caption["style_description"],
            {
                "aesthetics": "calm",
                "lighting": "Soft noon light from above.",
                "medium": "painting",
                "art_style": "oil on canvas",
            },
        )
        self.assertEqual(caption[LAYOUT], layout)
        self.assertEqual(caption["high_level_description"], POLISHED_CAPTION)

    def test_complete_captions_videos_and_broken_json_are_left_alone(self) -> None:
        with TempMediaFolder() as root:
            complete = write_media(root, "complete.png")
            _write_json_caption(
                complete,
                {
                    "high_level_description": "word " * 100,
                    "style_description": PHOTO_STYLE,
                    LAYOUT: {"background": "A wall.", "elements": [{"type": "obj", "desc": "A"}]},
                },
            )
            write_mp4_video(root, "clip.mp4")
            broken = write_media(root, "broken.png")
            broken.with_suffix(".json").write_text('{"high_level_description": "A', "utf-8")

            preview = AUTO_CAPTION_OPERATION.plan(
                PlanContext(
                    folder_view=ScanFolderView(root),
                    settings=_settings(),
                    services=PlanServices(vision="ready"),
                ),
                Scope(folder=root),
                AutoCaptionJobSettings(caption_format="ideogram"),
            )
            counts = {entry.key: entry.count for entry in preview.legend}
            result, mock_request = self._run(root)

            self.assertEqual(
                broken.with_suffix(".json").read_text(encoding="utf-8"),
                '{"high_level_description": "A',
            )
            self.assertFalse((root / "clip.json").exists())

        self.assertEqual(
            {key: counts[key] for key in ("keep", "unsupported", "draft")},
            {"keep": 1, "unsupported": 2, "draft": 0},
        )
        self.assertEqual(
            {key: result["stats"][key] for key in ("skipped_complete", "skipped_video")},
            {"skipped_complete": 1, "skipped_video": 1},
        )
        self.assertEqual(result["stats"]["json_error"], 1)
        mock_request.assert_not_called()

    def test_a_one_sentence_description_shorter_than_the_draft_threshold_is_written(self) -> None:
        # The prompt asks for under 50 words, which is shorter than the default threshold.
        short = "A dog runs along a sunny beach."
        reply = json.dumps({**json.loads(IDEOGRAM_REPLY), "high_level_description": short})
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")

            result, mock_request = self._run(root, reply=reply)
            caption = _read_json_caption(media.with_suffix(".json"))

        self.assertEqual(result["stats"]["success"], 1)
        self.assertEqual(result["stats"]["too_short"], 0)
        self.assertEqual(mock_request.call_count, 1)
        self.assertEqual(caption["high_level_description"], short)

    def test_every_field_filled_is_complete_however_short_the_description(self) -> None:
        # What a run writes is left alone by the next run.
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            _write_json_caption(
                media,
                {
                    "high_level_description": "A dog on a beach.",
                    "style_description": PHOTO_STYLE,
                    LAYOUT: {"background": "Sand.", "elements": [{"type": "obj", "desc": "A dog"}]},
                },
            )

            plan = AUTO_CAPTION_OPERATION.plan(
                PlanContext(
                    folder_view=ScanFolderView(root),
                    settings=_settings(),
                    services=PlanServices(vision="ready"),
                ),
                Scope(folder=root),
                AutoCaptionJobSettings(caption_format="ideogram"),
            )
            self.assertEqual({entry.key: entry.count for entry in plan.legend}["keep"], 1)
            result, mock_request = self._run(root)

        self.assertEqual(result["stats"]["skipped_complete"], 1)
        mock_request.assert_not_called()

    def test_a_reply_without_a_description_or_background_is_a_parse_error(self) -> None:
        replies = [
            "Sorry, I cannot help with that.",
            json.dumps({"high_level_description": POLISHED_CAPTION}),
        ]
        for reply in replies:
            with self.subTest(reply=reply[:20]), TempMediaFolder() as root:
                media = write_media(root, "photo.png")

                result, _mock = self._run(root, reply=reply)

                self.assertFalse(media.with_suffix(".json").exists())
                self.assertEqual(result["stats"]["parse_error"], 1)

    def test_text_format_keeps_an_ideogram_captions_json(self) -> None:
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Describe the scene.")
            media = write_media(root, "photo.png")
            layout = {"background": "A beach.", "elements": [{"type": "obj", "desc": "A dog."}]}
            _write_json_caption(media, {"high_level_description": "A dog.", LAYOUT: layout})

            plan = AUTO_CAPTION_OPERATION.plan(
                PlanContext(
                    folder_view=ScanFolderView(root),
                    settings=_settings(),
                    services=PlanServices(vision="ready"),
                ),
                Scope(folder=root),
                AutoCaptionJobSettings(),
            )
            self.assertEqual({entry.key: entry.count for entry in plan.legend}["draft"], 1)
            with patch(
                "dataforge.modules.captions.operations.auto_caption.complete_caption",
                return_value=POLISHED_CAPTION,
            ) as mock_complete:
                run_auto_caption_job(root, changes=_changes(), app_settings=_settings())

            caption = _read_json_caption(media.with_suffix(".json"))

        self.assertEqual(mock_complete.call_args.args[3], "A dog.")
        self.assertEqual(caption, {"high_level_description": POLISHED_CAPTION, LAYOUT: layout})

    def test_text_format_reads_other_json_whole(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            media.with_suffix(".json").write_text('{"layout": []}', encoding="utf-8")

            plan = AUTO_CAPTION_OPERATION.plan(
                PlanContext(
                    folder_view=ScanFolderView(root),
                    settings=_settings().model_copy(update={"draft_caption_threshold": 5}),
                    services=PlanServices(vision="ready"),
                ),
                Scope(folder=root),
                AutoCaptionJobSettings(),
            )
            self.assertEqual({entry.key: entry.count for entry in plan.legend}["keep"], 1)


class AutoCaptionAudioPromptTests(unittest.TestCase):
    def test_video_prompt_asks_about_audio_only_when_enabled(self) -> None:
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Focus on the subject.")

            without = build_system_prompt(root, media_kind="video")
            with_audio = build_system_prompt(root, media_kind="video", caption_audio=True)

        self.assertNotIn(AUDIO_OBJECTIVE_SENTENCE, without)
        self.assertIn(AUDIO_OBJECTIVE_SENTENCE, with_audio)
        # The rest of a calibrated prompt must be untouched.
        self.assertEqual(with_audio.replace(f" {AUDIO_OBJECTIVE_SENTENCE}", ""), without)

    def test_image_prompt_never_mentions_audio(self) -> None:
        """A still has no track, so asking about one invites invention."""
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Focus on the subject.")

            prompt = build_system_prompt(root, media_kind="image", caption_audio=True)

        self.assertNotIn("audio", prompt.lower())

    def test_a_single_line_sysprompt_still_dedents_with_audio_on(self) -> None:
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Focus on the subject.")

            prompt = build_system_prompt(root, media_kind="video", caption_audio=True)

        self.assertTrue(prompt.startswith("# Role"))
        self.assertNotIn("\n    ", prompt)


class AutoCaptionAudioRequestTests(unittest.TestCase):
    def _caption(self, media, *, audio_wav: bytes | None = None, thinking: str = "medium"):
        client = FakeChatClient(POLISHED_CAPTION)
        complete_caption(
            client,
            media,
            "Video system prompt",
            "Draft.",
            frames=MediaFrames(
                images=[Image.new("RGB", (128, 128), color="blue") for _ in range(3)]
            ),
            settings=ModelSettings(thinking=thinking, app_settings=_settings()),
            audio_wav=audio_wav,
        )
        return client

    def test_user_text_claims_the_attachment_only_when_one_is_sent(self) -> None:
        with TempMediaFolder() as root:
            video = write_mp4_video(root, "clip.mp4")

            with_audio = self._caption(video, audio_wav=FAKE_WAV)
            without = self._caption(video)

        self.assertIn(AUDIO_USER_SENTENCE, _user_text(with_audio))
        self.assertIn(str(AUDIO_MAX_SECONDS), _user_text(with_audio))
        self.assertNotIn("audio", _user_text(without).lower())

    def test_a_still_never_grows_an_audio_instruction(self) -> None:
        with TempMediaFolder() as root:
            client = self._caption(write_media(root, "photo.png"), audio_wav=FAKE_WAV)

        self.assertNotIn("audio", _user_text(client).lower())


class AutoCaptionAudioJobTests(unittest.TestCase):
    def _folder_with_clip(self, root):
        write_sysprompt(root, "# Describe the scene.")
        media = write_mp4_video(root, "clip.mp4")
        write_txt_caption(media, "Draft.")
        return media

    def _patched_frames(self):
        frames = MediaFrames(images=[Image.new("RGB", (64, 64), color="blue")])
        return patch(
            "dataforge.modules.captions.operations.auto_caption.load_media_images",
            return_value=frames,
        )

    def test_audio_is_extracted_once_and_resent_on_every_retry(self) -> None:
        with TempMediaFolder() as root:
            media = self._folder_with_clip(root)
            client = FakeChatClient("too short")

            with (
                patch(
                    "dataforge.platform.model_server.client.create_openai_client",
                    return_value=client,
                ),
                self._patched_frames(),
                patch(
                    "dataforge.modules.captions.operations.auto_caption.extract_audio_wav",
                    return_value=FAKE_WAV,
                ) as extract,
            ):
                result = run_auto_caption_job(
                    root, caption_audio=True, changes=_changes(), app_settings=_settings()
                )

        self.assertEqual(result["stats"]["too_short"], 1)
        extract.assert_called_once()
        self.assertEqual(extract.call_args.args[0], media)
        # Decoded once, sent three times.
        self.assertEqual(len(client.requests), MAX_MODEL_ATTEMPTS)
        for request in client.requests:
            self.assertEqual(_audio_payloads(request), [FAKE_WAV])

    def test_a_silent_clip_is_captioned_and_counted_without_failing_the_job(self) -> None:
        with TempMediaFolder() as root:
            media = self._folder_with_clip(root)

            with (
                patch(
                    "dataforge.modules.captions.operations.auto_caption.complete_caption",
                    return_value=POLISHED_CAPTION,
                ),
                self._patched_frames(),
                patch(
                    "dataforge.modules.captions.operations.auto_caption.extract_audio_wav",
                    return_value=None,
                ),
            ):
                result = run_auto_caption_job(
                    root, caption_audio=True, changes=_changes(), app_settings=_settings()
                )

            caption = media.with_suffix(".txt").read_text(encoding="utf-8").strip()

        self.assertEqual(caption, POLISHED_CAPTION)
        self.assertEqual(result["stats"]["audio_error"], 1)
        self.assertEqual(result["stats"]["success"], 1)
        self.assertEqual((result["processed"], result["total"]), (1, 1))
        self.assertIsNone(auto_caption_failure_message(result["stats"]))

    def test_a_still_image_never_counts_as_missing_audio(self) -> None:
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Describe the scene.")
            write_txt_caption(write_media(root, "photo.png"), "Draft.")

            with (
                patch(
                    "dataforge.modules.captions.operations.auto_caption.complete_caption",
                    return_value=POLISHED_CAPTION,
                ),
                patch(
                    "dataforge.modules.captions.operations.auto_caption.extract_audio_wav"
                ) as extract,
            ):
                result = run_auto_caption_job(
                    root, caption_audio=True, changes=_changes(), app_settings=_settings()
                )

        extract.assert_not_called()
        self.assertEqual(result["stats"]["audio_error"], 0)
        self.assertEqual(result["stats"]["success"], 1)

    def test_audio_off_never_looks_for_audio(self) -> None:
        with TempMediaFolder() as root:
            self._folder_with_clip(root)
            client = FakeChatClient(POLISHED_CAPTION)

            with (
                patch(
                    "dataforge.platform.model_server.client.create_openai_client",
                    return_value=client,
                ),
                self._patched_frames(),
                patch(
                    "dataforge.modules.captions.operations.auto_caption.extract_audio_wav"
                ) as extract,
            ):
                result = run_auto_caption_job(root, changes=_changes(), app_settings=_settings())

        extract.assert_not_called()
        self.assertEqual(result["stats"]["audio_error"], 0)
        self.assertNotIn("input_audio", _part_types(client))
        self.assertNotIn("audio", _user_text(client).lower())
        self.assertNotIn("audio", client.last["messages"][0]["content"].lower())

    def test_an_audio_run_sends_the_audio_prompt_and_the_part_together(self) -> None:
        with TempMediaFolder() as root:
            self._folder_with_clip(root)
            client = FakeChatClient(POLISHED_CAPTION)

            with (
                patch(
                    "dataforge.platform.model_server.client.create_openai_client",
                    return_value=client,
                ),
                self._patched_frames(),
                patch(
                    "dataforge.modules.captions.operations.auto_caption.extract_audio_wav",
                    return_value=FAKE_WAV,
                ),
            ):
                result = run_auto_caption_job(
                    root, caption_audio=True, changes=_changes(), app_settings=_settings()
                )

        self.assertEqual(result["stats"]["success"], 1)
        self.assertEqual(result["stats"]["audio_error"], 0)
        self.assertIn(AUDIO_OBJECTIVE_SENTENCE, client.last["messages"][0]["content"])
        self.assertEqual(_audio_payloads(client.last), [FAKE_WAV])

    def test_audio_captioning_requires_ffmpeg_up_front(self) -> None:
        with TempMediaFolder() as root:
            self._folder_with_clip(root)

            with patch(
                "dataforge.modules.captions.operations.auto_caption.ffmpeg_path", return_value=None
            ):
                with self.assertRaises(ValueError) as caught:
                    validate_auto_caption_folder(root, caption_audio=True)

                self.assertIn("ffmpeg", str(caught.exception))
                validate_auto_caption_folder(root)


if __name__ == "__main__":
    unittest.main()
