from __future__ import annotations

from testing_fixtures import isolate_test_database

isolate_test_database()

import unittest
from unittest.mock import patch

from dataforge.library import snapshots as folder_snapshots
from dataforge.library.listing import summarize_folder_contents
from testing_fixtures import (
    TempMediaFolder,
    create_test_context,
    write_issue_sidecar,
    write_media,
    write_txt_caption,
)


def _counting(name: str):
    return patch.object(folder_snapshots, name, wraps=getattr(folder_snapshots, name))


class FolderSummaryCacheTests(unittest.TestCase):
    def setUp(self) -> None:
        self.snapshots = create_test_context().snapshots

    def test_reuses_cached_summary_when_fingerprint_is_unchanged(self) -> None:
        with TempMediaFolder() as root, _counting("_build_entry") as builder:
            write_media(root, "alpha.png")
            first = summarize_folder_contents(root, snapshots=self.snapshots)
            second = summarize_folder_contents(root, snapshots=self.snapshots)

        self.assertEqual(first, second)
        self.assertEqual(builder.call_count, 1)

    def test_a_cache_miss_counts_the_same_walk_it_fingerprints(self) -> None:
        with TempMediaFolder() as root, _counting("scan_folder") as scan:
            write_media(root, "alpha.png")
            summarize_folder_contents(root, snapshots=self.snapshots)

        self.assertEqual(scan.call_count, 1)

    def test_invalidates_cache_when_a_sidecar_changes(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "alpha.png")
            first = summarize_folder_contents(root, snapshots=self.snapshots)
            write_txt_caption(media, "New caption.")
            write_issue_sidecar(media, 'Replace "a lake" with "a harbour".')
            second = summarize_folder_contents(root, snapshots=self.snapshots)

        self.assertEqual((first["captioned_count"], first["issue_count"]), (0, 0))
        self.assertEqual((second["captioned_count"], second["issue_count"]), (1, 1))

    def test_invalidates_cache_when_media_file_changes(self) -> None:
        with TempMediaFolder() as root, _counting("_build_entry") as builder:
            write_media(root, "alpha.png", width=64)
            first = summarize_folder_contents(root, snapshots=self.snapshots)
            write_media(root, "alpha.png", width=96)
            second = summarize_folder_contents(root, snapshots=self.snapshots)

        self.assertEqual(first["file_count"], 1)
        self.assertEqual(second["file_count"], 1)
        self.assertEqual(builder.call_count, 2)


if __name__ == "__main__":
    unittest.main()
