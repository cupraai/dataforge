"""A caption is ``<stem>.txt``, else ``<stem>.json``; a new caption is a ``.txt``."""

from __future__ import annotations

from testing_fixtures import isolate_test_database

isolate_test_database()

import unittest

from dataforge.assets.importing import is_importable_filename
from dataforge.modules.captions.files import (
    build_caption_response,
    caption_claim_paths,
    caption_path_for,
    caption_targets,
    encode_caption_bytes,
    is_caption_sidecar_name,
    load_reference_caption,
    read_caption,
    restore_caption,
    save_caption,
    save_caption_undoably,
)
from testing_fixtures import (
    TempMediaFolder,
    get_test_context,
    write_json_caption,
    write_media,
    write_txt_caption,
)


def _changes():
    return get_test_context().changes


def _companions():
    return get_test_context().companions


JSON_CAPTION = '{"high_level_description":"A lighthouse at dusk.","style_description":{}}'


class JsonCaptionTests(unittest.TestCase):
    def test_a_json_sidecar_is_the_caption_when_there_is_no_txt(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "lighthouse.png")
            caption = write_json_caption(media, JSON_CAPTION + "\n")

            read = read_caption(media)

            self.assertEqual(caption_path_for(media), caption)
            self.assertEqual(read.status, "text")
            self.assertEqual(read.text, JSON_CAPTION)
            self.assertEqual(load_reference_caption(media).text, JSON_CAPTION)

    def test_the_txt_wins_when_both_exist(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "lighthouse.png")
            write_txt_caption(media, "From the text sidecar.")
            json_caption = write_json_caption(media, JSON_CAPTION)

            self.assertEqual(read_caption(media).text, "From the text sidecar.")
            save_caption(
                media,
                "Rewritten.",
                base_revision=read_caption(media).revision,
                changes=_changes(),
            )

            self.assertEqual(media.with_suffix(".txt").read_text(encoding="utf-8"), "Rewritten.\n")
            self.assertEqual(json_caption.read_text(encoding="utf-8"), JSON_CAPTION)

    def test_saving_rewrites_the_json_sidecar_verbatim(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "lighthouse.png")
            caption = write_json_caption(media, JSON_CAPTION)
            edited = '{\n  "high_level_description": "A lighthouse at night.",\n  "b": 1.0\n}'

            response = save_caption(
                media,
                edited,
                base_revision=read_caption(media).revision,
                changes=_changes(),
            )

            self.assertEqual(caption.read_text(encoding="utf-8"), edited + "\n")
            self.assertFalse(media.with_suffix(".txt").exists())
            self.assertEqual(response["caption_extension"], ".json")
            self.assertEqual(response["caption_file"], str(caption))

    def test_undo_restores_the_json_sidecar(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "lighthouse.png")
            caption = write_json_caption(media, JSON_CAPTION)

            undo = save_caption_undoably(
                media,
                "Prose from a job.",
                base_revision=read_caption(media).revision,
                changes=_changes(),
            )
            self.assertEqual(caption.read_text(encoding="utf-8"), "Prose from a job.\n")

            with _changes().begin(
                caption_claim_paths(undo.media_path, undo.caption_path),
                "caption",
                direction="replace",
            ) as change:
                self.assertTrue(restore_caption(undo, change=change))
            self.assertEqual(caption.read_text(encoding="utf-8"), JSON_CAPTION)
            self.assertFalse(media.with_suffix(".txt").exists())

    def test_a_new_caption_is_a_txt(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "lighthouse.png")

            response = save_caption(media, JSON_CAPTION, base_revision=None, changes=_changes())

            self.assertEqual(response["caption_file"], str(media.with_suffix(".txt")))
            self.assertEqual(response["caption_extension"], ".txt")
            self.assertFalse(media.with_suffix(".json").exists())

    def test_the_response_names_no_extension_without_a_caption(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "lighthouse.png")

            self.assertIsNone(build_caption_response(media)["caption_extension"])

    def test_shared_stem_siblings_group_on_the_json_caption(self) -> None:
        with TempMediaFolder() as root:
            first = write_media(root, "scene.png")
            second = write_media(root, "scene.jpg")
            caption = write_json_caption(first, JSON_CAPTION)

            targets = caption_targets([first, second])

            self.assertEqual([target.caption for target in targets], [caption])


class NonCaptionJsonTests(unittest.TestCase):
    def test_whole_filename_json_sidecars_are_never_captions(self) -> None:
        for name in (
            "photo.png.issue.json",
            "photo.png.duplicate.json",
            "photo.png.edit.json",
            "photo.comfy.json",
            "clip.mp4.video-project.json",
        ):
            with self.subTest(name=name):
                self.assertFalse(is_caption_sidecar_name(name))
                self.assertFalse(is_importable_filename(name, companions=_companions()))

        self.assertTrue(is_caption_sidecar_name("photo.json"))
        self.assertTrue(is_importable_filename("photo.json", companions=_companions()))
        self.assertTrue(is_importable_filename("photo.txt", companions=_companions()))

    def test_a_media_stem_ending_in_a_sidecar_suffix_reads_no_issue_file_as_caption(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png.issue.png")
            (root / "photo.png.issue.json").write_text('{"fixes": []}', encoding="utf-8")

            self.assertEqual(read_caption(media).status, "none")
            self.assertEqual(caption_path_for(media), root / "photo.png.issue.txt")

    def test_caption_bytes_no_double_cr_and_safe_json_collision_fallback(self) -> None:
        encoded = encode_caption_bytes("line1\r\nline2", trailing_newline=True)
        self.assertNotIn(b"\r\r\n", encoded)

        with TempMediaFolder() as root:
            tricky = write_media(root, "photo.png.issue.png")
            target = caption_path_for(tricky, new_extension=".json")
            self.assertEqual(target.suffix, ".txt")


class CaptionChangesTests(unittest.TestCase):
    def test_partial_busy_caption_undo_restores_free_and_returns_busy_for_retry(self) -> None:
        from unittest.mock import patch

        from dataforge.modules.captions.undo import undo_caption_writes, undo_record
        from testing_fixtures import claimed_elsewhere

        with TempMediaFolder() as root:
            locked = write_media(root, "locked.png")
            free = write_media(root, "free.png")
            write_txt_caption(locked, "Old locked.")
            write_txt_caption(free, "Old free.")

            undo_locked = save_caption_undoably(
                locked,
                "New locked.",
                base_revision=read_caption(locked).revision,
                changes=_changes(),
            )
            undo_free = save_caption_undoably(
                free,
                "New free.",
                base_revision=read_caption(free).revision,
                changes=_changes(),
            )
            records = [undo_record(undo_locked), undo_record(undo_free)]

            with (
                patch("dataforge.modules.captions.undo.CAPTION_CLAIM_WAIT_SECONDS", 0.05),
                claimed_elsewhere(locked.with_suffix(".txt"), activity="caption"),
            ):
                outcome, retry = undo_caption_writes(records, _changes())

            self.assertEqual(outcome["restored"], [str(free)])
            self.assertEqual([item["path"] for item in outcome["failed"]], [str(locked)])  # type: ignore[index]
            self.assertEqual(retry, [records[0]])
            self.assertEqual(read_caption(free).text, "Old free.")
            self.assertEqual(read_caption(locked).text, "New locked.")
            self.assertEqual(_changes().list_rows(folder=free.parent), [])

            # Once the claim drops, retrying restores the remaining file cleanly.
            retry_outcome, remaining = undo_caption_writes(retry, _changes())
            self.assertEqual(retry_outcome["restored"], [str(locked)])
            self.assertEqual(remaining, [])
            self.assertEqual(read_caption(locked).text, "Old locked.")

    def test_put_back_json_recovery_removes_shadowing_txt_after_crash(self) -> None:
        import base64
        import hashlib

        from dataforge.assets.changes import FileStamp, os_volume_id, stamp_file

        with TempMediaFolder() as root:
            folder = root.resolve()
            json_path = folder / "photo.json"
            txt_path = folder / "photo.txt"
            txt_path.write_text("stale txt", encoding="utf-8")
            before_txt = stamp_file(txt_path)
            json_raw = b'{"description": "restored"}\n'
            # Simulate crash right after photo.json landed, before shadowing photo.txt was removed.
            json_path.write_bytes(json_raw)
            json_expected = FileStamp(
                exists=True,
                size=len(json_raw),
                mtime_ns=0,
                sha256=hashlib.sha256(json_raw).hexdigest(),
            )

            changes = _changes()
            vol = os_volume_id(folder) or "unknown"
            changes._ensure_table()
            changes._insert_row(
                "test-put-back-shadow",
                folder,
                vol,
                "caption",
                "replace",
                None,
                {
                    "folders": [str(folder)],
                    "volumes": {str(folder): vol},
                    "initial": {
                        str(json_path): FileStamp(exists=False).to_dict(),
                        str(txt_path): before_txt.to_dict(),
                    },
                    "steps": [
                        {
                            "seq": 0,
                            "kind": "write",
                            "status": "started",
                            "target": str(json_path),
                            "commit_point": True,
                            "content_b64": base64.b64encode(json_raw).decode("ascii"),
                            "before_target": FileStamp(exists=False).to_dict(),
                            "staged_stamp": json_expected.to_dict(),
                            "after_target": None,
                        },
                        {
                            "seq": 1,
                            "kind": "remove",
                            "status": "planned",
                            "target": str(txt_path),
                            "commit_point": False,
                            "before_target": before_txt.to_dict(),
                            "after_target": FileStamp(exists=False).to_dict(),
                        },
                    ],
                    "created_dirs": [],
                },
            )

            changes.recover(wait=True)

            self.assertTrue(json_path.is_file())
            self.assertEqual(json_path.read_bytes(), json_raw)
            self.assertFalse(txt_path.exists())
            self.assertEqual(changes.list_rows(folder=json_path.parent), [])


if __name__ == "__main__":
    unittest.main()
