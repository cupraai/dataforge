from __future__ import annotations

import json
import unittest
from unittest.mock import patch

from testing_fixtures import isolate_test_database

isolate_test_database()

from dataforge.modules.captions.operations.set_captions import (
    list_set_captions_media,
    run_set_captions_job,
    validate_set_captions_folder,
)
from testing_fixtures import (
    TempMediaFolder,
    get_test_context,
    write_media,
    write_mp4_video,
    write_txt_caption,
    write_wav,
)


def _changes():
    return get_test_context().changes


class SetCaptionsMediaListingTests(unittest.TestCase):
    def test_lists_supported_images_and_videos(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "photo.png")
            write_mp4_video(root, "clip.mp4")
            # No job takes audio yet.
            write_wav(root, "voice.wav")
            (root / "notes.txt").write_text("ignore", encoding="utf-8")

            names = [path.name for path in list_set_captions_media(root)]

            self.assertCountEqual(names, ["clip.mp4", "photo.png"])

    def test_validate_requires_supported_media(self) -> None:
        with TempMediaFolder() as root:
            with self.assertRaisesRegex(ValueError, "No supported images or videos"):
                validate_set_captions_folder(root)


class SetCaptionsJobTests(unittest.TestCase):
    def test_writes_txt_sidecars_for_uncaptioned_media(self) -> None:
        with TempMediaFolder() as root:
            first = write_media(root, "one.png")
            second = write_media(root, "two.png")

            result = run_set_captions_job(root, caption="Shared caption.", changes=_changes())

            self.assertEqual(result["total"], 2)
            self.assertEqual(result["stats"]["success"], 2)
            self.assertEqual(
                first.with_suffix(".txt").read_text(encoding="utf-8").strip(),
                "Shared caption.",
            )
            self.assertEqual(
                second.with_suffix(".txt").read_text(encoding="utf-8").strip(),
                "Shared caption.",
            )

    def test_skips_existing_captions_without_overwrite(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            write_txt_caption(media, "Keep me.")

            result = run_set_captions_job(
                root, caption="Replace me.", overwrite=False, changes=_changes()
            )

            self.assertEqual(result["stats"]["skipped"], 1)
            self.assertEqual(result["stats"]["success"], 0)
            self.assertEqual(media.with_suffix(".txt").read_text(encoding="utf-8"), "Keep me.")

    def test_an_unreadable_caption_is_not_treated_as_missing(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            caption = media.with_suffix(".txt")
            caption.write_bytes("Keep me.".encode("utf-16"))
            original = caption.read_bytes()

            result = run_set_captions_job(
                root, caption="Replace me.", overwrite=False, changes=_changes()
            )

            self.assertEqual(result["stats"]["read_error"], 1)
            self.assertEqual(caption.read_bytes(), original)

    def test_overwrites_existing_txt_caption_when_requested(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            write_txt_caption(media, "Old caption.")

            result = run_set_captions_job(
                root, caption="New caption.", overwrite=True, changes=_changes()
            )

            self.assertEqual(result["stats"]["success"], 1)
            self.assertEqual(
                media.with_suffix(".txt").read_text(encoding="utf-8").strip(),
                "New caption.",
            )

    def test_an_empty_text_clears_captions_and_makes_none(self) -> None:
        with TempMediaFolder() as root:
            captioned = write_txt_caption(write_media(root, "one.png"), "Old caption.")
            bare = write_media(root, "two.png").with_suffix(".txt")

            result = run_set_captions_job(root, caption=" ", overwrite=True, changes=_changes())

            self.assertEqual(captioned.read_text(encoding="utf-8").strip(), "")
            self.assertFalse(bare.exists())
            self.assertEqual((result["stats"]["success"], result["stats"]["skipped"]), (1, 1))

    def test_a_json_caption_is_an_existing_caption(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            caption = media.with_suffix(".json")
            caption.write_text('{"high_level_description": "Existing JSON."}\n', encoding="utf-8")

            kept = run_set_captions_job(
                root, caption="Shared caption.", overwrite=False, changes=_changes()
            )

            self.assertEqual(kept["stats"]["skipped"], 1)
            self.assertIn("Existing JSON.", caption.read_text(encoding="utf-8"))

            replaced = run_set_captions_job(
                root, caption='{"a": 1}', overwrite=True, changes=_changes()
            )

            self.assertEqual(replaced["stats"]["success"], 1)
            self.assertEqual(caption.read_text(encoding="utf-8"), '{"a": 1}\n')
            self.assertFalse(media.with_suffix(".txt").exists())

    def test_text_set_over_an_ideogram_caption_fills_its_description(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            caption = media.with_suffix(".json")
            layout = {"background": "A wall.", "elements": []}
            caption.write_text(
                json.dumps(
                    {"high_level_description": "Old.", "compositional_deconstruction": layout}
                ),
                encoding="utf-8",
            )

            run_set_captions_job(root, caption="New.", overwrite=True, changes=_changes())

            data = json.loads(caption.read_text(encoding="utf-8"))

        self.assertEqual(data["high_level_description"], "New.")
        self.assertEqual(data["compositional_deconstruction"], layout)

    def test_reports_write_errors(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "photo.png")

            with patch(
                "dataforge.assets.changes.write_bytes_atomic",
                side_effect=OSError("disk full"),
            ):
                result = run_set_captions_job(
                    root, caption="Caption text.", overwrite=True, changes=_changes()
                )

            self.assertEqual(result["stats"]["write_error"], 1)
            self.assertEqual(result["results"][0]["status"], "write_error")
            self.assertIn("disk full", str(result["results"][0]["message"]))


class SetCaptionsIdeogramTests(unittest.TestCase):
    def test_new_captions_are_json_files_with_the_text_as_their_description(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")

            result = run_set_captions_job(
                root, caption="A dog.", caption_format="ideogram", changes=_changes()
            )

            caption = json.loads(media.with_suffix(".json").read_text(encoding="utf-8"))

        self.assertEqual(result["stats"]["success"], 1)
        self.assertEqual(
            caption,
            {
                "high_level_description": "A dog.",
                "compositional_deconstruction": {"background": "", "elements": []},
            },
        )

    def test_an_empty_description_is_filled_and_a_written_one_needs_overwrite(self) -> None:
        with TempMediaFolder() as root:
            empty = write_media(root, "empty.png")
            empty.with_suffix(".json").write_text(
                json.dumps({"style_description": {"medium": "illustration"}}), encoding="utf-8"
            )
            written = write_media(root, "written.png")
            written.with_suffix(".json").write_text(
                json.dumps({"high_level_description": "A cat."}), encoding="utf-8"
            )

            first = run_set_captions_job(
                root, caption="A dog.", caption_format="ideogram", changes=_changes()
            )
            filled = json.loads(empty.with_suffix(".json").read_text(encoding="utf-8"))
            kept = json.loads(written.with_suffix(".json").read_text(encoding="utf-8"))
            run_set_captions_job(
                root,
                caption="A dog.",
                caption_format="ideogram",
                overwrite=True,
                changes=_changes(),
            )
            replaced = json.loads(written.with_suffix(".json").read_text(encoding="utf-8"))

        self.assertEqual(first["stats"], {**first["stats"], "success": 1, "skipped": 1})
        self.assertEqual(filled["high_level_description"], "A dog.")
        self.assertEqual(filled["style_description"], {"medium": "illustration"})
        self.assertEqual(kept["high_level_description"], "A cat.")
        self.assertEqual(replaced["high_level_description"], "A dog.")

    def test_broken_json_is_never_overwritten(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            media.with_suffix(".json").write_text("{oops", encoding="utf-8")

            result = run_set_captions_job(
                root,
                caption="A dog.",
                caption_format="ideogram",
                overwrite=True,
                changes=_changes(),
            )

            self.assertEqual(media.with_suffix(".json").read_text(encoding="utf-8"), "{oops")

        self.assertEqual(result["stats"]["json_error"], 1)


if __name__ == "__main__":
    unittest.main()
