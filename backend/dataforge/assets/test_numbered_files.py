from __future__ import annotations

import unittest

from dataforge.assets.numbered_files import NumberedNames, temporary_file
from testing_fixtures import TempMediaFolder


class NumberedFileTests(unittest.TestCase):
    def test_numbers_continue_past_the_highest_used_by_any_file(self) -> None:
        with TempMediaFolder() as folder:
            (folder / "shot_0007.txt").write_text("a caption", encoding="utf-8")

            self.assertEqual(NumberedNames("shot").next(folder), 8)
            self.assertEqual(NumberedNames("sho").next(folder), 1)

    def test_a_series_can_number_its_files_its_own_way(self) -> None:
        takes = NumberedNames("harbor_take", separator="", width=1)
        self.assertEqual(NumberedNames("shot").stem(12), "shot_0012")
        self.assertEqual(takes.stem(12), "harbor_take12")
        with TempMediaFolder() as folder:
            (folder / "Harbor_Take9.mp4").write_bytes(b"clip")
            self.assertEqual(takes.next(folder), 10)

    def test_a_name_is_taken_by_any_file_sharing_its_stem(self) -> None:
        names = NumberedNames("shot")
        with TempMediaFolder() as folder:
            self.assertTrue(names.is_free(folder, 1))
            (folder / "shot_0001.txt").write_text("leftover", encoding="utf-8")
            self.assertFalse(names.is_free(folder, 1))
            self.assertTrue(names.is_free(folder, 2))

    def test_temporary_file_lives_in_folder_and_is_cleaned_up(self) -> None:
        with TempMediaFolder() as folder:
            with temporary_file(folder) as temp_path:
                self.assertEqual(temp_path.parent, folder)
                self.assertTrue(temp_path.is_file())
            self.assertFalse(temp_path.exists())


if __name__ == "__main__":
    unittest.main()
