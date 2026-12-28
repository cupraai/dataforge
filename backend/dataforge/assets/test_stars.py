from __future__ import annotations

import os
import sys
import unittest
from pathlib import Path, PurePosixPath
from unittest.mock import Mock, patch

from testing_fixtures import (
    TempMediaFolder,
    isolate_test_database,
    write_media,
    write_safetensors,
)

isolate_test_database()

from dataforge.app.api._test_client import client, context
from dataforge.assets.delete import delete_media_with_sidecars
from dataforge.assets.rename import rename_media_file
from dataforge.assets.stars import (
    all_star_rows,
    folder_star_times,
    set_star_times,
    starred_at_text,
    starred_us_from_text,
)
from dataforge.assets.transfer import transfer_media_with_sidecars
from dataforge.library import starred as starred_contents
from dataforge.library.constants import STARRED_VIEW_KEY
from dataforge.library.contents import build_folder_changes, build_folder_response_json
from dataforge.library.display_settings import (
    get_gallery_display_settings,
    update_gallery_display_settings,
)
from dataforge.library.starred import build_starred_response
from dataforge.library.wire import FolderResponse

STARRED_US = 1_765_000_000_123_456
STARRED_AT = starred_at_text(STARRED_US)


def _star(*paths: Path) -> None:
    set_star_times(context.db, dict.fromkeys(paths, STARRED_US))


def _starred(folder: Path) -> dict[str, str | None]:
    listing = FolderResponse.model_validate_json(
        build_folder_response_json(
            folder,
            db=context.db,
            changes=context.changes,
            snapshots=context.snapshots,
            remember_last=False,
        )
    )
    return {item.file.name: item.file.starred_at for item in listing.items}


class StarTestCase(unittest.TestCase):
    def setUp(self) -> None:
        with context.db.get_connection() as conn:
            conn.execute("DELETE FROM media_stars")
            conn.commit()


class MediaStarTests(StarTestCase):
    def test_a_star_is_listed_with_its_time_until_it_is_taken_away(self) -> None:
        with TempMediaFolder() as root:
            starred = write_media(root, "starred.png")
            write_media(root, "plain.png")

            _star(starred)

            self.assertEqual(_starred(root), {"plain.png": None, "starred.png": STARRED_AT})
            set_star_times(context.db, {starred: None})
            self.assertEqual(_starred(root), {"plain.png": None, "starred.png": None})

    def test_a_star_time_survives_its_text_form(self) -> None:
        self.assertEqual(starred_us_from_text(STARRED_AT or ""), STARRED_US)

    @unittest.skipUnless(os.name == "nt", "names differ only in case on Windows")
    def test_a_star_matches_its_file_whatever_the_case(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "photo.png")

            _star(Path(str(root).upper()) / "PHOTO.PNG")

            self.assertIsNotNone(_starred(root)["photo.png"])

    def test_a_star_moves_the_revision_and_resends_only_its_file(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "a.png")
            starred = write_media(root, "b.png")
            before = FolderResponse.model_validate_json(
                build_folder_response_json(
                    root,
                    db=context.db,
                    changes=context.changes,
                    snapshots=context.snapshots,
                    remember_last=False,
                )
            ).revision

            _star(starred)
            changes = build_folder_changes(root, before, db=context.db, snapshots=context.snapshots)

            self.assertFalse(changes.full)
            self.assertNotEqual(changes.revision, before)
            self.assertEqual([item.file.name for item in changes.changed], ["b.png"])
            self.assertIsNotNone(changes.changed[0].file.starred_at)


class StarFollowsItsFileTests(StarTestCase):
    def test_a_renamed_file_keeps_its_star(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "before.png")
            _star(media)

            rename_media_file(media, "after", changes=context.changes)

            self.assertEqual(_starred(root), {"after.png": STARRED_AT})

    @unittest.skipUnless(os.name == "nt", "a change of case is its own rename on Windows")
    def test_a_change_of_case_keeps_the_star(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            _star(media)

            rename_media_file(media, "Photo", changes=context.changes)

            self.assertEqual(_starred(root), {"Photo.png": STARRED_AT})

    def test_a_moved_file_takes_its_star_and_a_copy_starts_without_one(self) -> None:
        with TempMediaFolder() as root:
            source_dir = root / "source"
            moved_to = root / "moved"
            copied_to = root / "copied"
            for folder in (source_dir, moved_to, copied_to):
                folder.mkdir()
            moving = write_media(source_dir, "moving.png")
            copying = write_media(source_dir, "copying.png")
            _star(moving, copying)

            transfer_media_with_sidecars(moving, moved_to, mode="move", changes=context.changes)
            transfer_media_with_sidecars(copying, copied_to, mode="copy", changes=context.changes)

            self.assertEqual(_starred(moved_to), {"moving.png": STARRED_AT})
            self.assertEqual(_starred(copied_to), {"copying.png": None})
            self.assertEqual(_starred(source_dir), {"copying.png": STARRED_AT})

    def test_a_replaced_file_loses_its_star(self) -> None:
        with TempMediaFolder() as root:
            source_dir = root / "source"
            destination_dir = root / "destination"
            source_dir.mkdir()
            destination_dir.mkdir()
            copying = write_media(source_dir, "copied.png")
            moving = write_media(source_dir, "moved.png")
            _star(destination_dir / "copied.png", destination_dir / "moved.png")
            write_media(destination_dir, "copied.png")
            write_media(destination_dir, "moved.png")

            transfer_media_with_sidecars(
                copying, destination_dir, mode="copy", overwrite=True, changes=context.changes
            )
            transfer_media_with_sidecars(
                moving, destination_dir, mode="move", overwrite=True, changes=context.changes
            )

            self.assertEqual(_starred(destination_dir), {"copied.png": None, "moved.png": None})

    def test_a_deleted_file_loses_its_star(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            _star(media)

            result = delete_media_with_sidecars(media, changes=context.changes)

            # Nothing is in a bin to restore, so no star is offered back.
            self.assertIsNone(result["starred_at"])
            self.assertEqual(folder_star_times(context.db, root), {})


class StarredListingTests(StarTestCase):
    def test_lists_starred_files_from_every_folder(self) -> None:
        with TempMediaFolder() as root:
            first = root / "first"
            second = root / "second"
            first.mkdir()
            second.mkdir()
            one = write_media(first, "one.png")
            write_media(first, "plain.png")
            two = write_media(second, "two.png")
            _star(one, two)

            response = build_starred_response(db=context.db, snapshots=context.snapshots)

            self.assertEqual(
                sorted(item.file.path for item in response.items), [str(one), str(two)]
            )
            self.assertTrue(all(item.file.starred_at for item in response.items))
            self.assertEqual(response.unavailable_count, 0)

    def test_forgets_stars_whose_file_or_folder_is_gone(self) -> None:
        with TempMediaFolder() as root:
            gone_folder = root / "gone"
            gone_folder.mkdir()
            kept = write_media(root, "kept.png")
            deleted = write_media(root, "deleted.png")
            in_gone_folder = write_media(gone_folder, "inside.png")
            _star(kept, deleted, in_gone_folder)
            deleted.unlink()
            in_gone_folder.unlink()
            gone_folder.rmdir()

            response = build_starred_response(db=context.db, snapshots=context.snapshots)

            self.assertEqual([item.file.name for item in response.items], ["kept.png"])
            self.assertEqual(set(folder_star_times(context.db, root)), {"kept.png"})
            self.assertEqual(folder_star_times(context.db, gone_folder), {})

    def test_keeps_stars_in_a_folder_that_cannot_be_read(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            _star(media)

            with (
                patch.object(starred_contents, "scan_folder", return_value=None),
                patch.object(starred_contents, "_folder_is_gone", return_value=False),
            ):
                response = build_starred_response(db=context.db, snapshots=context.snapshots)

            self.assertEqual(response.items, [])
            self.assertEqual(response.unavailable_count, 1)
            self.assertEqual(len(folder_star_times(context.db, root)), 1)


class StarRouteTests(StarTestCase):
    def test_stars_files_and_reports_what_could_not_be(self) -> None:
        with TempMediaFolder() as root:
            photo = write_media(root, "photo.png")
            model = write_safetensors(root, "model.safetensors")
            missing = root / "missing.png"

            with patch.object(context.events, "publish") as publish:
                response = client.post(
                    "/api/stars",
                    json={
                        "stars": [
                            {"path": str(path), "starred_at": STARRED_AT}
                            for path in (photo, model, missing)
                        ]
                    },
                )

            self.assertEqual(response.status_code, 200)
            body = response.json()
            self.assertEqual(body["stars"], [{"path": str(photo), "starred_at": STARRED_AT}])
            self.assertEqual(
                [failure["path"] for failure in body["failed"]], [str(model), str(missing)]
            )
            publish.assert_called_once_with({"type": "stars"})

            listed = client.get("/api/stars/contents").json()
            self.assertEqual([item["file"]["path"] for item in listed["items"]], [str(photo)])

    def test_refuses_a_time_that_is_not_one(self) -> None:
        with TempMediaFolder() as root:
            photo = write_media(root, "photo.png")

            response = client.post(
                "/api/stars", json={"stars": [{"path": str(photo), "starred_at": "soon"}]}
            )

            self.assertEqual(response.status_code, 400)
            self.assertEqual(folder_star_times(context.db, root), {})

    def test_unstarring_a_file_that_is_gone_drops_its_star(self) -> None:
        with TempMediaFolder() as root:
            photo = write_media(root, "photo.png")
            _star(photo)
            photo.unlink()

            response = client.post(
                "/api/stars", json={"stars": [{"path": str(photo), "starred_at": None}]}
            )

            self.assertEqual(response.json()["stars"], [{"path": str(photo), "starred_at": None}])
            self.assertEqual(folder_star_times(context.db, root), {})


class StarredViewSettingsTests(unittest.TestCase):
    def test_the_starred_view_sorts_by_star_time_until_another_sort_is_picked(self) -> None:
        view = get_gallery_display_settings(context.db, folder_path=STARRED_VIEW_KEY)
        self.assertEqual((view.folder_path, view.sort), (STARRED_VIEW_KEY, "starred-desc"))

        update_gallery_display_settings(context.db, folder_path=STARRED_VIEW_KEY, sort="name-asc")
        self.addCleanup(
            update_gallery_display_settings,
            context.db,
            folder_path=STARRED_VIEW_KEY,
            sort="starred-desc",
        )

        self.assertEqual(
            get_gallery_display_settings(context.db, folder_path=STARRED_VIEW_KEY).sort,
            "name-asc",
        )

    def test_starred_contents_preserves_unmounted_posix_drives_and_prunes_mounted_missing(
        self,
    ) -> None:
        def clear_stars() -> None:
            rows = all_star_rows(context.db)
            if rows:
                set_star_times(context.db, {row.path: None for row in rows})

        clear_stars()
        self.addCleanup(clear_stars)

        for platform_name, folder_path in (
            ("darwin", PurePosixPath("/Volumes/External/set")),
            ("linux", PurePosixPath("/mnt/nas/set")),
            ("linux", PurePosixPath("/media/user/usb/set")),
            ("linux", PurePosixPath("/run/media/user/usb/set")),
        ):
            with (
                self.subTest(platform=platform_name, path=str(folder_path)),
                patch.object(sys, "platform", platform_name),
                patch("dataforge.library.starred.os.name", "posix"),
                patch("dataforge.library.starred.os.path.ismount", return_value=False),
                patch.object(PurePosixPath, "exists", create=True, return_value=False),
                patch(
                    "dataforge.library.starred.Path",
                    side_effect=lambda raw: Mock(exists=lambda: str(raw) == "/"),
                ),
            ):
                self.assertFalse(starred_contents._posix_volume_is_mounted(folder_path))  # type: ignore[arg-type]
                self.assertFalse(starred_contents._folder_is_gone(folder_path))  # type: ignore[arg-type]

        with (
            patch.object(sys, "platform", "darwin"),
            patch("dataforge.library.starred.os.name", "posix"),
            patch(
                "dataforge.library.starred.os.path.ismount",
                side_effect=lambda p: str(p) == "/Volumes/External",
            ),
            patch.object(PurePosixPath, "exists", create=True, return_value=False),
            patch(
                "dataforge.library.starred.Path",
                side_effect=lambda raw: Mock(exists=lambda: str(raw) == "/"),
            ),
        ):
            self.assertTrue(
                starred_contents._folder_is_gone(PurePosixPath("/Volumes/External/deleted_set"))  # type: ignore[arg-type]
            )

        with TempMediaFolder() as root:
            missing = root / "unmounted_sub" / "photo.png"
            set_star_times(context.db, {missing: 1_700_000_000_000_000})
            with patch("dataforge.library.starred._folder_is_gone", return_value=False):
                response = starred_contents.build_starred_response(
                    db=context.db, snapshots=context.snapshots
                )
            self.assertEqual(response.unavailable_count, 1)
            self.assertEqual(len(all_star_rows(context.db)), 1)


if __name__ == "__main__":
    unittest.main()
