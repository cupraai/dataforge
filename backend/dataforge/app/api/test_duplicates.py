from __future__ import annotations

import os
import unittest
from functools import partial
from unittest.mock import patch
from urllib.parse import quote

from dataforge.app.api._test_client import client, context
from dataforge.modules.review.duplicates import (
    DuplicateFinding,
    duplicate_file_path,
)
from dataforge.modules.review.duplicates import (
    save_duplicate_finding as _save_duplicate_finding,
)
from testing_fixtures import TempMediaFolder, private_trash, write_media, write_txt_caption

save_duplicate_finding = partial(_save_duplicate_finding, changes=context.changes)

FINDING = DuplicateFinding(group="abc123", max_distance=0, threshold="exact")


def list_duplicates(folder) -> dict:
    response = client.get(f"/api/duplicates?folder={quote(str(folder))}")
    assert response.status_code == 200, response.text
    return response.json()


class ListDuplicatesTests(unittest.TestCase):
    def test_reports_a_group_with_its_members(self) -> None:
        with TempMediaFolder() as root:
            first = write_media(root, "one.png")
            second = write_media(root, "two.png")
            save_duplicate_finding(first, FINDING)
            save_duplicate_finding(second, FINDING)

            payload = list_duplicates(root)

            self.assertEqual(len(payload["groups"]), 1)
            group = payload["groups"][0]
            self.assertEqual(group["group"], "abc123")
            self.assertEqual(group["max_distance"], 0)
            self.assertEqual(group["threshold"], "exact")
            self.assertEqual(
                [member["file"]["name"] for member in group["members"]], ["one.png", "two.png"]
            )

    def test_members_carry_the_metadata_the_resolver_compares_on(self) -> None:
        with TempMediaFolder() as root:
            first = write_media(root, "one.png")
            second = write_media(root, "two.png")
            write_txt_caption(first, "A red car.")
            save_duplicate_finding(first, FINDING)
            save_duplicate_finding(second, FINDING)

            member = list_duplicates(root)["groups"][0]["members"][0]

            self.assertEqual(member["caption"]["description"], "A red car.")
            self.assertTrue(member["review"]["has_duplicate_file"])
            self.assertEqual(member["review"]["duplicate_group"], "abc123")
            for field in ("width", "height", "size", "modified_at"):
                self.assertIn(field, member["file"])

    def test_an_empty_folder_reports_no_groups(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "one.png")

            payload = list_duplicates(root)

            self.assertEqual(payload["groups"], [])
            self.assertEqual(payload["stale"], [])

    def test_a_lone_member_is_reported_as_stale_rather_than_a_group(self) -> None:
        with TempMediaFolder() as root:
            first = write_media(root, "one.png")
            save_duplicate_finding(first, FINDING)

            payload = list_duplicates(root)

            self.assertEqual(payload["groups"], [])
            self.assertEqual(payload["stale"], ["one.png"])

    def test_larger_groups_come_first(self) -> None:
        with TempMediaFolder() as root:
            pair = DuplicateFinding(group="pair", max_distance=0, threshold="exact")
            trio = DuplicateFinding(group="trio", max_distance=2, threshold="near")
            for name in ("a.png", "b.png"):
                save_duplicate_finding(write_media(root, name), pair)
            for name in ("c.png", "d.png", "e.png"):
                save_duplicate_finding(write_media(root, name), trio)

            payload = list_duplicates(root)

            self.assertEqual([group["group"] for group in payload["groups"]], ["trio", "pair"])

    def test_batches_listing_lookup_across_multiple_groups(self) -> None:
        with TempMediaFolder() as root:
            for group_index in range(4):
                finding = DuplicateFinding(
                    group=f"group-{group_index}", max_distance=0, threshold="exact"
                )
                for member_index in range(2):
                    path = write_media(root, f"g{group_index}_{member_index}.png")
                    save_duplicate_finding(path, finding)

            from dataforge.app.api import duplicates as duplicates_route

            with patch(
                "dataforge.app.api.duplicates.media_items_named",
                wraps=duplicates_route.media_items_named,
            ) as lookup:
                payload = list_duplicates(root)

            self.assertEqual(len(payload["groups"]), 4)
            self.assertEqual(lookup.call_count, 1)

    def test_reports_whether_a_delete_can_be_undone(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "one.png")

            for recoverable in (True, False):
                with patch(
                    "dataforge.app.api.duplicates.trash_available", return_value=recoverable
                ):
                    self.assertIs(list_duplicates(root)["deletes_to_trash"], recoverable)


class ResolveDuplicateTests(unittest.TestCase):
    def test_deletes_the_discards_and_clears_the_keeper(self) -> None:
        with TempMediaFolder() as root:
            keep = write_media(root, "keep.png")
            drop = write_media(root, "drop.png")
            save_duplicate_finding(keep, FINDING)
            save_duplicate_finding(drop, FINDING)

            response = client.post(
                "/api/duplicates/resolve",
                json={"keep": str(keep), "discard": [str(drop)]},
            )

            self.assertEqual(response.status_code, 200, response.text)
            payload = response.json()
            self.assertEqual(payload["deleted"], ["drop.png"])
            self.assertEqual(payload["failed"], [])
            self.assertEqual([entry["path"] for entry in payload["deletes"]], [str(drop)])
            self.assertEqual(payload["deletes"][0]["recycled"], [])
            self.assertTrue(keep.is_file())
            self.assertFalse(drop.is_file())
            # The survivor stops advertising a settled group.
            self.assertFalse(duplicate_file_path(keep).exists())

    @unittest.skipUnless(os.name == "nt", "Recycle Bin is a Windows concern")
    def test_reports_what_it_recycled_so_the_delete_can_be_undone(self) -> None:
        with TempMediaFolder() as root, private_trash():
            keep = write_media(root, "keep.png")
            drop = write_media(root, "drop.png")
            save_duplicate_finding(keep, FINDING)
            save_duplicate_finding(drop, FINDING)

            payload = client.post(
                "/api/duplicates/resolve",
                json={"keep": str(keep), "discard": [str(drop)]},
            ).json()
            recycled = payload["deletes"][0]["recycled"]
            restored = client.post(
                "/api/media/restore", json={"path": recycled[0], "files": recycled[1:]}
            )

            self.assertEqual(restored.status_code, 200, restored.text)
            self.assertTrue(drop.is_file())

    def test_refuses_to_delete_the_file_it_is_keeping(self) -> None:
        with TempMediaFolder() as root:
            keep = write_media(root, "keep.png")
            save_duplicate_finding(keep, FINDING)

            response = client.post(
                "/api/duplicates/resolve",
                json={"keep": str(keep), "discard": [str(keep)]},
            )

            self.assertEqual(response.status_code, 400)
            self.assertTrue(keep.is_file())

    def test_refuses_an_empty_discard_list(self) -> None:
        with TempMediaFolder() as root:
            keep = write_media(root, "keep.png")

            response = client.post(
                "/api/duplicates/resolve",
                json={"keep": str(keep), "discard": []},
            )

            self.assertEqual(response.status_code, 400)

    def test_a_missing_file_is_a_404(self) -> None:
        with TempMediaFolder() as root:
            keep = write_media(root, "keep.png")

            response = client.post(
                "/api/duplicates/resolve",
                json={"keep": str(keep), "discard": [str(root / "gone.png")]},
            )

            self.assertEqual(response.status_code, 404)
            self.assertTrue(keep.is_file())


class DismissDuplicateTests(unittest.TestCase):
    def test_clears_every_finding_and_keeps_the_files(self) -> None:
        with TempMediaFolder() as root:
            first = write_media(root, "one.png")
            second = write_media(root, "two.png")
            write_txt_caption(first, "A red car.")
            save_duplicate_finding(first, FINDING)
            save_duplicate_finding(second, FINDING)

            response = client.post(
                "/api/duplicates/dismiss",
                json={"paths": [str(first), str(second)]},
            )

            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json()["cleared"], ["one.png", "two.png"])
            self.assertEqual(response.json()["failed"], [])
            self.assertTrue(first.is_file())
            self.assertTrue(second.is_file())
            self.assertTrue(first.with_suffix(".txt").is_file())
            self.assertFalse(duplicate_file_path(first).exists())
            self.assertFalse(duplicate_file_path(second).exists())
            listed = list_duplicates(root)
            self.assertEqual(listed["groups"], [])
            # A stale member still carries a sidecar.
            self.assertEqual(listed["stale"], [])

    def test_a_member_without_a_finding_is_still_reported_as_cleared(self) -> None:
        """A half-written group dismisses rather than erroring."""
        with TempMediaFolder() as root:
            first = write_media(root, "one.png")
            second = write_media(root, "two.png")
            save_duplicate_finding(first, FINDING)

            response = client.post(
                "/api/duplicates/dismiss",
                json={"paths": [str(first), str(second)]},
            )

            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json()["cleared"], ["one.png", "two.png"])

    def test_refuses_a_group_of_one(self) -> None:
        with TempMediaFolder() as root:
            first = write_media(root, "one.png")
            save_duplicate_finding(first, FINDING)

            response = client.post("/api/duplicates/dismiss", json={"paths": [str(first)]})

            self.assertEqual(response.status_code, 400)
            self.assertTrue(duplicate_file_path(first).is_file())

    def test_a_missing_file_is_a_404(self) -> None:
        with TempMediaFolder() as root:
            first = write_media(root, "one.png")
            save_duplicate_finding(first, FINDING)

            response = client.post(
                "/api/duplicates/dismiss",
                json={"paths": [str(first), str(root / "gone.png")]},
            )

            self.assertEqual(response.status_code, 404)
            # Nothing is cleared when one member cannot be resolved.
            self.assertTrue(duplicate_file_path(first).is_file())


if __name__ == "__main__":
    unittest.main()
