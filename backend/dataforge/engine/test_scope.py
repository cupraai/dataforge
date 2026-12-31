from __future__ import annotations

import os
import unittest

from dataforge.assets.constants import MEDIA_EXTENSIONS
from dataforge.engine.scope import filter_media_list, list_folder_media, resolve_selected_media
from testing_fixtures import TempMediaFolder, write_media


class SelectionHelpersTests(unittest.TestCase):
    def test_only_an_omitted_selection_means_the_whole_folder(self) -> None:
        with TempMediaFolder() as root:
            self.assertIsNone(resolve_selected_media(root, None))

    def test_an_empty_selection_is_refused_rather_than_widened(self) -> None:
        with TempMediaFolder() as root:
            with self.assertRaisesRegex(ValueError, "Select at least one file"):
                resolve_selected_media(root, [])

    def test_resolve_selected_media_resolves_paths_inside_folder(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            resolved = resolve_selected_media(root, [str(media)])
            self.assertIsNotNone(resolved)
            assert resolved is not None
            self.assertEqual(resolved[0].resolve(), media.resolve())

    def test_resolve_selected_media_rejects_paths_outside_folder(self) -> None:
        with TempMediaFolder() as root:
            outside = write_media(root.parent, "outside.png")
            with self.assertRaisesRegex(ValueError, "outside the selected folder"):
                resolve_selected_media(root, [str(outside)])

    def test_filter_media_list_returns_all_when_no_selection(self) -> None:
        with TempMediaFolder() as root:
            first = write_media(root, "one.png")
            second = write_media(root, "two.png")
            media_files = [first, second]
            self.assertEqual(filter_media_list(media_files, None), media_files)

    def test_filter_media_list_limits_to_selected_paths(self) -> None:
        with TempMediaFolder() as root:
            first = write_media(root, "one.png")
            second = write_media(root, "two.png")
            filtered = filter_media_list([first, second], [first])
            self.assertEqual(filtered, [first])

    def test_filter_media_list_raises_when_selection_matches_nothing(self) -> None:
        with TempMediaFolder() as root:
            first = write_media(root, "one.png")
            second = write_media(root, "two.png")
            with self.assertRaisesRegex(ValueError, "No matching media files"):
                filter_media_list([first], [second])

    def test_list_folder_media_defaults_to_mtime_order_with_name_tiebreaker(self) -> None:
        with TempMediaFolder() as root:
            older = write_media(root, "z_old.png")
            tie_b = write_media(root, "b_tie.png")
            tie_a = write_media(root, "a_tie.png")
            newer = write_media(root, "a_new.png")

            os.utime(older, ns=(1_000_000_000, 1_000_000_000))
            os.utime(tie_b, ns=(2_000_000_000, 2_000_000_000))
            os.utime(tie_a, ns=(2_000_000_000, 2_000_000_000))
            os.utime(newer, ns=(3_000_000_000, 3_000_000_000))

            self.assertEqual(
                [path.name for path in list_folder_media(root, MEDIA_EXTENSIONS)],
                ["z_old.png", "a_tie.png", "b_tie.png", "a_new.png"],
            )
            self.assertEqual(
                [path.name for path in list_folder_media(root, MEDIA_EXTENSIONS, order="name")],
                ["a_new.png", "a_tie.png", "b_tie.png", "z_old.png"],
            )


if __name__ == "__main__":
    unittest.main()
