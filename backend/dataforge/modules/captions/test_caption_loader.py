from __future__ import annotations

from testing_fixtures import isolate_test_database

isolate_test_database()

import unittest
from pathlib import Path
from unittest.mock import patch

from dataforge.modules.captions.files import build_caption_response, read_caption
from testing_fixtures import TempMediaFolder, get_test_context, write_media, write_txt_caption


class CaptionLoaderTests(unittest.TestCase):
    def test_summary_and_response_share_one_txt_read(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root)
            write_txt_caption(media, "Shared caption.")
            read_calls = {"count": 0}
            original = Path.read_bytes

            def counting_read_bytes(self, *args, **kwargs):
                if self.suffix == ".txt":
                    read_calls["count"] += 1
                return original(self, *args, **kwargs)

            with patch.object(Path, "read_bytes", counting_read_bytes):
                summary = read_caption(media)
                response = build_caption_response(media)

            self.assertEqual(summary.text, "Shared caption.")
            self.assertEqual(response["description"], "Shared caption.")
            self.assertEqual(read_calls["count"], 2)


class UnreadableSidecarTests(unittest.TestCase):
    def test_a_non_utf8_caption_does_not_break_the_folder_listing(self) -> None:
        from dataforge.library.contents import build_folder_response_json
        from dataforge.library.wire import FolderResponse

        with TempMediaFolder() as root:
            broken = write_media(root, "broken.png")
            broken.with_suffix(".txt").write_bytes("caption".encode("utf-16"))
            fine = write_media(root, "fine.png")
            write_txt_caption(fine, "Readable.")

            ctx = get_test_context()
            response = FolderResponse.model_validate_json(
                build_folder_response_json(
                    root,
                    db=ctx.db,
                    changes=ctx.changes,
                    snapshots=ctx.snapshots,
                    remember_last=False,
                )
            )

            by_name = {Path(item.file.path).name: item for item in response.items}
            self.assertEqual(by_name["fine.png"].caption.description, "Readable.")
            self.assertIsNone(by_name["broken.png"].caption.description)

    def test_non_utf8_finding_sidecars_read_as_absent(self) -> None:
        from dataforge.modules.captions.files import issue_file_path, load_issue_summary
        from dataforge.modules.review.duplicates import (
            duplicate_file_path,
            duplicate_finding_from_sidecar,
        )

        with TempMediaFolder() as root:
            media = write_media(root)
            issue_file_path(media).write_bytes('{"fixes": ["x"]}'.encode("utf-16"))
            duplicate_file_path(media).write_bytes(bytes([0xFF, 0xFE, 0x00]) + b"garbage")

            load_issue_summary(media)
            sidecar = duplicate_file_path(media)
            stat = sidecar.stat()
            self.assertIsNone(
                duplicate_finding_from_sidecar(sidecar, stat.st_mtime_ns, stat.st_size)
            )


if __name__ == "__main__":
    unittest.main()
