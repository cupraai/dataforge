from __future__ import annotations

from testing_fixtures import isolate_test_database

isolate_test_database()

import unittest

from dataforge.assets.edit_state import EditRecord, edit_spec_path, fingerprint_of, temp_path_for
from dataforge.modules.editing.operations.spec_batch import run_edit_spec_job
from dataforge.modules.editing.wire import ImageEditSpec
from testing_fixtures import TempMediaFolder, get_test_context, write_edit_backup, write_media


class _Unchanged(Exception):
    pass


class CutOffPublishTests(unittest.TestCase):
    def test_a_job_finishes_a_cut_off_publish_before_it_reads_the_folder(self) -> None:
        """The record already holds the new edit, so the job would call the file done."""
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            write_edit_backup(media)
            temp = temp_path_for(media)
            temp.write_bytes(b"render the server died publishing")
            record = EditRecord(
                spec=ImageEditSpec(rotate=90).model_dump(), published=fingerprint_of(temp)
            )
            edit_spec_path(media).write_text(record.model_dump_json(), encoding="utf-8")

            def already_done(_media):
                raise _Unchanged

            with self.assertLogs("dataforge.assets.edit_state", "WARNING"):
                result = run_edit_spec_job(
                    root,
                    [media],
                    already_done,
                    unchanged=_Unchanged,
                    claims=get_test_context().claims,
                )

            self.assertEqual(media.read_bytes(), b"render the server died publishing")
            self.assertEqual(result["stats"]["unchanged"], 1)


if __name__ == "__main__":
    unittest.main()
