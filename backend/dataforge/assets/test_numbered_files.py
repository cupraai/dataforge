from __future__ import annotations

import unittest
from pathlib import Path

from dataforge.assets.numbered_files import (
    name_is_free,
    next_number,
    number_of,
    numbered_stem,
    temporary_file,
)
from testing_fixtures import TempMediaFolder


class NumberedFileTests(unittest.TestCase):
    def test_numbers_continue_past_the_highest_used_by_any_file(self) -> None:
        with TempMediaFolder() as folder:
            (folder / "shot_0007.txt").write_text("a caption", encoding="utf-8")

            self.assertEqual(next_number(folder, "shot"), 8)

    def test_numbered_stem_and_number_of_round_trip(self) -> None:
        stem = numbered_stem("shot", 12)
        self.assertEqual(stem, "shot_0012")
        self.assertEqual(number_of(Path(f"{stem}.png")), 12)

    def test_name_is_free_rejects_any_extension_sharing_the_stem(self) -> None:
        with TempMediaFolder() as folder:
            self.assertTrue(name_is_free(folder, "shot", 1))
            (folder / "shot_0001.txt").write_text("leftover", encoding="utf-8")
            self.assertFalse(name_is_free(folder, "shot", 1))
            self.assertTrue(name_is_free(folder, "shot", 2))

    def test_temporary_file_lives_in_folder_and_is_cleaned_up(self) -> None:
        with TempMediaFolder() as folder:
            with temporary_file(folder) as temp_path:
                self.assertEqual(temp_path.parent, folder)
                self.assertTrue(temp_path.is_file())
            self.assertFalse(temp_path.exists())


if __name__ == "__main__":
    unittest.main()
