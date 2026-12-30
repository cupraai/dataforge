from __future__ import annotations

from testing_fixtures import isolate_test_database

isolate_test_database()

import unittest
from pathlib import Path
from unittest.mock import patch

from dataforge.assets.constants import CAPTION_BACKUP_DIR_NAME
from dataforge.engine.operation import PlanContext, Scope
from dataforge.modules.captions.backup_dir import summarize_caption_backup
from dataforge.modules.captions.files import (
    CaptionConflictError,
    IssueSummary,
    caption_path_for,
    issue_file_path,
    load_issue_summary,
    read_caption,
)
from dataforge.modules.captions.operations.backup_captions import (
    caption_backup_dir,
    has_caption_backup,
    list_backup_sidecars,
    plan_backup_captions,
    run_backup_captions_job,
    validate_backup_captions_folder,
)
from dataforge.modules.captions.operations.restore_captions import (
    compare_caption_backups,
    read_caption_backup_diff,
    restore_single_caption_from_backup,
    run_restore_captions_job,
    validate_restore_captions_folder,
)
from dataforge.modules.captions.wire import BackupCaptionsRunSettings
from dataforge.platform.errors import NotFoundError
from testing_fixtures import (
    TempMediaFolder,
    get_test_context,
    write_issue_sidecar,
    write_media,
    write_txt_caption,
)


def _changes():
    return get_test_context().changes


class BackupCaptionsJobTests(unittest.TestCase):
    def test_validate_requires_a_caption_to_back_up(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "sunset.png")

            with self.assertRaisesRegex(ValueError, "No captions found to back up"):
                validate_backup_captions_folder(root)

    def test_copies_every_caption_sidecar_into_the_backup_folder(self) -> None:
        with TempMediaFolder() as root:
            first = write_media(root, "sunset.png")
            write_txt_caption(first, "A plain caption.")
            first.with_suffix(".json").write_text(
                '{"description": "A structured caption."}\n',
                encoding="utf-8",
            )
            second = write_media(root, "harbor.png")
            write_txt_caption(second, "Boats at rest.")
            write_media(root, "no_caption.png")

            result = run_backup_captions_job(root, changes=_changes())

            backup_dir = caption_backup_dir(root)
            self.assertEqual(
                {path.name for path in backup_dir.iterdir()},
                {"sunset.txt", "harbor.txt"},
            )
            self.assertEqual(
                first.with_suffix(".txt").read_text(encoding="utf-8"),
                "A plain caption.",
            )
            self.assertEqual(
                second.with_suffix(".txt").read_text(encoding="utf-8"),
                "Boats at rest.",
            )
            self.assertEqual(
                backup_dir.joinpath("harbor.txt").read_text(encoding="utf-8"),
                "Boats at rest.",
            )

            stats = result["stats"]
            self.assertEqual(stats["success"], 2)
            self.assertEqual(stats["sidecars"], 2)
            self.assertEqual(stats["skipped"], 1)
            self.assertEqual(stats["write_error"], 0)

    def test_stores_the_caption_and_not_the_findings_beside_it(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            write_txt_caption(media, "A plain caption.")
            write_issue_sidecar(media, "The caption omits the mountains.")

            result = run_backup_captions_job(root, changes=_changes())

            self.assertEqual(
                {path.name for path in caption_backup_dir(root).iterdir()},
                {"sunset.txt"},
            )
            self.assertEqual(result["stats"]["sidecars"], 1)

    def test_a_file_carrying_only_findings_has_nothing_to_back_up(self) -> None:
        with TempMediaFolder() as root:
            captioned = write_media(root, "harbor.png")
            write_txt_caption(captioned, "A harbour at dusk.")
            media = write_media(root, "sunset.png")
            write_issue_sidecar(media, "There is no caption at all.")

            result = run_backup_captions_job(root, changes=_changes())

            self.assertEqual(
                {path.name for path in caption_backup_dir(root).iterdir()},
                {"harbor.txt"},
            )
            self.assertEqual(result["stats"]["skipped"], 1)

    def test_preserves_existing_backups_by_default_and_copies_only_new_ones(self) -> None:
        with TempMediaFolder() as root:
            existing = write_media(root, "sunset.png")
            write_txt_caption(existing, "Original sunset.")
            run_backup_captions_job(root, changes=_changes())

            write_txt_caption(existing, "Edited sunset.")
            added = write_media(root, "harbor.png")
            write_txt_caption(added, "New harbor.")

            result = run_backup_captions_job(root, changes=_changes())

            backup_dir = caption_backup_dir(root)
            self.assertEqual(
                backup_dir.joinpath("sunset.txt").read_text(encoding="utf-8"),
                "Original sunset.",
            )
            self.assertEqual(
                backup_dir.joinpath("harbor.txt").read_text(encoding="utf-8"),
                "New harbor.",
            )
            self.assertEqual(result["stats"]["success"], 1)
            self.assertEqual(result["stats"]["skipped"], 1)
            messages = {entry["name"]: entry.get("message") for entry in result["results"]}
            self.assertEqual(messages["sunset.png"], "Existing backup kept")

    def test_plan_marks_existing_backups_unless_overwrite_is_enabled(self) -> None:
        with TempMediaFolder() as root:
            existing = write_media(root, "sunset.png")
            added = write_media(root, "harbor.png")
            write_media(root, "bare.png")
            write_txt_caption(existing, "Original sunset.")
            run_backup_captions_job(root, changes=_changes())
            write_txt_caption(added, "New harbor.")

            ctx_app = get_test_context()
            ctx_app.snapshots.refresh(root)
            plan_ctx = PlanContext(
                folder_view=ctx_app.snapshots.folder_view(root),
                settings=ctx_app.settings.effective(),
            )
            keep_plan = plan_backup_captions(
                plan_ctx, Scope(folder=root), BackupCaptionsRunSettings(overwrite=False)
            )
            overwrite_plan = plan_backup_captions(
                plan_ctx, Scope(folder=root), BackupCaptionsRunSettings(overwrite=True)
            )

            self.assertEqual(keep_plan.action_count, 1)
            self.assertEqual(
                {entry.key: entry.count for entry in keep_plan.legend},
                {"write": 1, "keep": 1, "skip": 1},
            )
            self.assertEqual(overwrite_plan.action_count, 2)
            self.assertEqual(
                {entry.key: entry.count for entry in overwrite_plan.legend},
                {"write": 2, "skip": 1},
            )

    def test_refreshes_only_selected_backups(self) -> None:
        with TempMediaFolder() as root:
            chosen = write_media(root, "sunset.png")
            other = write_media(root, "harbor.png")
            write_txt_caption(chosen, "First caption.")
            write_txt_caption(other, "Original harbor.")
            run_backup_captions_job(root, changes=_changes())

            write_txt_caption(chosen, "Second caption.")
            write_txt_caption(other, "Updated harbor.")
            result = run_backup_captions_job(
                root, overwrite=True, selected_paths=[chosen], changes=_changes()
            )

            self.assertEqual(
                caption_backup_dir(root).joinpath("sunset.txt").read_text(encoding="utf-8"),
                "Second caption.",
            )
            self.assertEqual(
                caption_backup_dir(root).joinpath("harbor.txt").read_text(encoding="utf-8"),
                "Original harbor.",
            )
            self.assertEqual(result["stats"]["success"], 1)

    def test_refreshes_caption_backup_without_copying_leftover_json(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            write_txt_caption(media, "First caption.")
            run_backup_captions_job(root, changes=_changes())

            write_txt_caption(media, "Second caption.")
            media.with_suffix(".json").write_text(
                '{"description": "A structured caption."}\n',
                encoding="utf-8",
            )
            result = run_backup_captions_job(root, overwrite=True, changes=_changes())

            backup_dir = caption_backup_dir(root)
            self.assertEqual(
                backup_dir.joinpath("sunset.txt").read_text(encoding="utf-8"),
                "Second caption.",
            )
            self.assertFalse(backup_dir.joinpath("sunset.json").exists())
            self.assertEqual(result["stats"]["success"], 1)

    def test_reports_refreshed_captions_separately_from_uncaptioned_files(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            write_txt_caption(media, "A plain caption.")
            run_backup_captions_job(root, changes=_changes())
            write_media(root, "harbor.png")

            result = run_backup_captions_job(root, overwrite=True, changes=_changes())

            statuses = {entry["name"]: entry["status"] for entry in result["results"]}
            messages = {entry["name"]: entry.get("message") for entry in result["results"]}
            self.assertEqual(statuses["sunset.png"], "success")
            self.assertEqual(messages["harbor.png"], "No sidecar to back up")
            self.assertEqual(result["stats"]["success"], 1)
            self.assertEqual(result["stats"]["skipped"], 1)

    def test_the_backup_folder_is_not_treated_as_a_subfolder(self) -> None:
        from dataforge.library.folders import list_subfolders

        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            write_txt_caption(media, "A plain caption.")
            run_backup_captions_job(root, changes=_changes())

            names = {
                entry["name"]
                for entry in list_subfolders(root, snapshots=get_test_context().snapshots)
            }
            self.assertNotIn(CAPTION_BACKUP_DIR_NAME, names)


class HasCaptionBackupTests(unittest.TestCase):
    def test_false_without_a_backup_folder(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "sunset.png")

            self.assertFalse(has_caption_backup(root))

    def test_true_once_a_caption_is_backed_up(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            write_txt_caption(media, "A plain caption.")
            run_backup_captions_job(root, changes=_changes())

            self.assertTrue(has_caption_backup(root))

    def test_false_when_the_backup_holds_no_caption_files(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "sunset.png")
            backup_dir = caption_backup_dir(root)
            backup_dir.mkdir()
            backup_dir.joinpath("notes.md").write_text("ignore", encoding="utf-8")

            self.assertFalse(has_caption_backup(root))


class RestoreCaptionsJobTests(unittest.TestCase):
    def test_validate_requires_an_existing_backup(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "sunset.png")

            with self.assertRaisesRegex(ValueError, "No caption backup found"):
                validate_restore_captions_folder(root)

    def test_restores_captions_over_the_current_ones(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            write_txt_caption(media, "Original caption.")
            run_backup_captions_job(root, changes=_changes())

            write_txt_caption(media, "Edited by mistake.")

            result = run_restore_captions_job(root, changes=_changes())

            self.assertEqual(
                media.with_suffix(".txt").read_text(encoding="utf-8"),
                "Original caption.",
            )
            self.assertEqual(result["stats"]["success"], 1)

    def test_restores_a_caption_that_was_deleted(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            write_txt_caption(media, "A structured caption.")
            run_backup_captions_job(root, changes=_changes())

            media.with_suffix(".txt").unlink()

            run_restore_captions_job(root, changes=_changes())

            self.assertTrue(media.with_suffix(".txt").is_file())

    def test_a_restore_brings_back_no_findings(self) -> None:
        """The verdict written against a caption must not come back with it."""
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            write_txt_caption(media, "A plain caption.")
            write_issue_sidecar(media, "The caption omits the mountains.")
            run_backup_captions_job(root, changes=_changes())

            media.with_suffix(".txt").unlink()
            issue_file_path(media).unlink()

            result = run_restore_captions_job(root, changes=_changes())

            self.assertTrue(media.with_suffix(".txt").is_file())
            self.assertFalse(issue_file_path(media).exists())
            self.assertEqual(load_issue_summary(media), IssueSummary([], [], False))
            self.assertEqual(result["stats"]["success"], 1)

    def test_skips_backed_up_captions_without_media(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            write_txt_caption(media, "A plain caption.")
            run_backup_captions_job(root, changes=_changes())

            backup_dir = caption_backup_dir(root)
            backup_dir.joinpath("gone.txt").write_text("Orphan.", encoding="utf-8")

            result = run_restore_captions_job(root, changes=_changes())

            self.assertFalse((root / "gone.txt").exists())
            self.assertEqual(result["stats"]["orphaned"], 1)
            self.assertEqual(result["stats"]["success"], 1)

    def test_leaves_captions_outside_the_backup_untouched(self) -> None:
        with TempMediaFolder() as root:
            backed_up = write_media(root, "sunset.png")
            write_txt_caption(backed_up, "Original caption.")
            run_backup_captions_job(root, changes=_changes())

            later = write_media(root, "harbor.png")
            write_txt_caption(later, "Added after the backup.")

            run_restore_captions_job(root, changes=_changes())

            self.assertEqual(
                later.with_suffix(".txt").read_text(encoding="utf-8"),
                "Added after the backup.",
            )

    def test_lists_only_caption_files_from_the_backup_folder(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            write_txt_caption(media, "A plain caption.")
            run_backup_captions_job(root, changes=_changes())

            backup_dir = caption_backup_dir(root)
            backup_dir.joinpath("notes.md").write_text("ignore", encoding="utf-8")

            self.assertEqual(
                [path.name for path in list_backup_sidecars(root)],
                ["sunset.txt"],
            )

    def test_honours_a_media_selection(self) -> None:
        with TempMediaFolder() as root:
            first = write_media(root, "sunset.png")
            write_txt_caption(first, "Original sunset.")
            second = write_media(root, "harbor.png")
            write_txt_caption(second, "Original harbor.")
            run_backup_captions_job(root, changes=_changes())

            write_txt_caption(first, "Edited sunset.")
            write_txt_caption(second, "Edited harbor.")

            run_restore_captions_job(root, selected_paths=[first], changes=_changes())

            self.assertEqual(
                first.with_suffix(".txt").read_text(encoding="utf-8"),
                "Original sunset.",
            )
            self.assertEqual(
                second.with_suffix(".txt").read_text(encoding="utf-8"),
                "Edited harbor.",
            )


def _compare(root, *, selected_paths=None, query: str = ""):
    folder_view = get_test_context().snapshots.folder_view(root)
    return compare_caption_backups(
        folder_view,
        Scope(folder=root, files=selected_paths),
        query=query,
    )


class CaptionBackupSummaryTests(unittest.TestCase):
    def test_reports_absent_backup_without_error(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "sunset.png")

            self.assertEqual(
                summarize_caption_backup(root),
                {"exists": False, "total": 0, "updated_at": None},
            )

    def test_counts_backup_sidecars_and_newest_timestamp(self) -> None:
        with TempMediaFolder() as root:
            first = write_media(root, "sunset.png")
            second = write_media(root, "harbor.png")
            write_txt_caption(first, "Sunset.")
            write_txt_caption(second, "Harbor.")
            run_backup_captions_job(root, changes=_changes())
            (caption_backup_dir(root) / "notes.md").write_text("ignore", encoding="utf-8")

            summary = summarize_caption_backup(root)

            self.assertTrue(summary["exists"])
            self.assertEqual(summary["total"], 2)
            self.assertIsNotNone(summary["updated_at"])


class RestoreCaptionsCompareTests(unittest.TestCase):
    def test_sorts_each_backup_by_what_a_restore_would_do(self) -> None:
        with TempMediaFolder() as root:
            changed = write_media(root, "changed.png")
            same = write_media(root, "same.png")
            missing = write_media(root, "missing.png")
            orphan = write_media(root, "orphan.png")
            for media in (changed, same, missing, orphan):
                write_txt_caption(media, f"Original {media.stem}.")
            run_backup_captions_job(root, changes=_changes())

            write_txt_caption(changed, "Edited changed.")
            missing.with_suffix(".txt").unlink()
            orphan.unlink()
            orphan.with_suffix(".txt").unlink()

            preview = _compare(root)

            self.assertEqual(
                (preview.total, preview.changed, preview.missing, preview.unreadable),
                (4, 1, 1, 0),
            )
            self.assertEqual((preview.unchanged, preview.orphaned), (1, 1))
            self.assertIsNotNone(preview.updated_at)
            self.assertEqual(
                [(item.name, item.path, item.kind, item.can_restore) for item in preview.items],
                [
                    ("changed.png", str(changed), "changed", True),
                    ("missing.png", str(missing), "missing", True),
                ],
            )

    def test_versions_each_entry_by_its_media_file(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            write_txt_caption(media, "Original sunset.")
            run_backup_captions_job(root, changes=_changes())
            write_txt_caption(media, "Edited sunset.")
            before = _compare(root).items[0].version

            media.write_bytes(media.read_bytes() + b"\0")
            get_test_context().snapshots.refresh(root)
            after = _compare(root).items[0].version

            self.assertIsNotNone(before)
            self.assertNotEqual(before, after)

    def test_ignores_a_byte_order_mark_and_surrounding_whitespace(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            media.with_suffix(".txt").write_bytes(b"\xef\xbb\xbfA dog\r\nin a field\r\n")
            run_backup_captions_job(root, changes=_changes())
            media.with_suffix(".txt").write_bytes(b"A dog\r\nin a field")

            preview = _compare(root)

            self.assertEqual(preview.unchanged, 1)
            self.assertEqual(preview.items, [])

    def test_distinguishes_unreadable_current_from_unreadable_backup(self) -> None:
        with TempMediaFolder() as root:
            bad_current = write_media(root, "alpha.png")
            bad_backup = write_media(root, "beta.png")
            write_txt_caption(bad_current, "Original alpha.")
            write_txt_caption(bad_backup, "Original beta.")
            run_backup_captions_job(root, changes=_changes())
            bad_current.with_suffix(".txt").write_bytes(b"\xff\xfe not utf-8")
            (caption_backup_dir(root) / "beta.txt").write_bytes(b"\xff\xfe not utf-8")

            preview = _compare(root)

            self.assertEqual(preview.unreadable, 2)
            self.assertEqual(
                [(item.name, item.kind, item.error, item.can_restore) for item in preview.items],
                [
                    ("alpha.png", "unreadable", "Could not read the current caption", True),
                    ("beta.png", "unreadable", "Could not read the backed up caption", False),
                ],
            )

    def test_honours_selection_and_filters_by_query_on_name_or_caption(self) -> None:
        with TempMediaFolder() as root:
            first = write_media(root, "sunset.png")
            second = write_media(root, "harbor.png")
            write_txt_caption(first, "Golden alpine lake.")
            write_txt_caption(second, "Quiet sailboats at dawn.")
            run_backup_captions_job(root, changes=_changes())
            write_txt_caption(first, "Edited mountain view.")
            write_txt_caption(second, "Stormy ocean waves.")

            scoped = _compare(root, selected_paths=[first])
            self.assertEqual(scoped.total, 1)
            self.assertEqual([item.name for item in scoped.items], ["sunset.png"])

            by_backup_text = _compare(root, query="sailboats")
            self.assertEqual(by_backup_text.changed, 2)
            self.assertEqual([item.name for item in by_backup_text.items], ["harbor.png"])

            by_current_text = _compare(root, query="mountain")
            self.assertEqual([item.name for item in by_current_text.items], ["sunset.png"])

            unbacked = write_media(root, "fresh.png")
            get_test_context().snapshots.refresh(root)
            empty_scope = _compare(root, selected_paths=[unbacked])
            self.assertEqual(empty_scope.total, 0)
            self.assertEqual(empty_scope.items, [])

    def test_lists_every_differing_caption_by_name(self) -> None:
        with TempMediaFolder() as root:
            media_files = [write_media(root, f"photo{index}.png") for index in range(4)]
            for media in media_files:
                write_txt_caption(media, "Original.")
            run_backup_captions_job(root, changes=_changes())
            for media in media_files:
                write_txt_caption(media, "Edited.")

            preview = _compare(root)

            self.assertEqual(preview.changed, 4)
            self.assertEqual(
                [item.name for item in preview.items],
                ["photo0.png", "photo1.png", "photo2.png", "photo3.png"],
            )

    def test_requires_an_existing_backup(self) -> None:
        with TempMediaFolder() as root:
            write_txt_caption(write_media(root, "sunset.png"), "A plain caption.")

            with self.assertRaisesRegex(ValueError, "No caption backup"):
                _compare(root)

    def test_warm_compare_reuses_stat_cache_without_rereading_caption_files(self) -> None:
        with TempMediaFolder() as root:
            for index in range(10):
                media = write_media(root, f"photo{index:02d}.png")
                write_txt_caption(media, f"Original {index}.")
            run_backup_captions_job(root, changes=_changes())
            for index in range(10):
                write_txt_caption(root / f"photo{index:02d}.png", f"Edited {index}.")

            # Prime snapshot and stat cache.
            first = _compare(root)
            self.assertEqual(len(first.items), 10)

            with patch.object(Path, "read_bytes", side_effect=AssertionError("uncached read")):
                second = _compare(root, query="Edited 3")

            self.assertEqual([item.name for item in second.items], ["photo03.png"])

    def test_reads_and_restores_single_caption_with_conflict_and_shadowing_guards(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            (root / "photo.txt").write_text("stale txt", encoding="utf-8")
            backup = caption_backup_dir(root)
            backup.mkdir()
            (backup / "photo.json").write_text('{"description":"restored"}', encoding="utf-8")

            diff = read_caption_backup_diff(media)
            self.assertEqual(diff.current, "stale txt")
            self.assertEqual(diff.backup, '{"description":"restored"}')
            self.assertEqual(diff.current_extension, ".txt")
            self.assertEqual(diff.backup_extension, ".json")
            self.assertTrue(diff.can_restore)
            self.assertEqual(diff.revision, read_caption(media).revision)

            # A stale revision is refused before touching disk.
            with self.assertRaises(CaptionConflictError):
                restore_single_caption_from_backup(media, base_revision="stale", changes=_changes())
            self.assertTrue((root / "photo.txt").exists())

            # Matching revision puts back .json and removes the shadowing .txt atomically.
            saved = restore_single_caption_from_backup(
                media, base_revision=diff.revision, changes=_changes()
            )
            self.assertFalse((root / "photo.txt").exists())
            self.assertEqual(caption_path_for(media), root / "photo.json")
            self.assertEqual(saved["caption_extension"], ".json")

    def test_single_restore_repairs_unreadable_current_and_rejects_unreadable_backup(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "broken.png")
            write_txt_caption(media, "Clean backup.")
            run_backup_captions_job(root, changes=_changes())
            media.with_suffix(".txt").write_bytes(b"\xff\xfe not utf-8")

            diff = read_caption_backup_diff(media)
            self.assertIsNone(diff.current)
            self.assertEqual(diff.backup, "Clean backup.")
            self.assertEqual(diff.error, "Could not read the current caption")
            self.assertTrue(diff.can_restore)
            self.assertIsNotNone(diff.revision)

            saved = restore_single_caption_from_backup(
                media, base_revision=diff.revision, changes=_changes()
            )
            self.assertEqual(saved["description"], "Clean backup.")

            # Unreadable backup cannot be restored.
            (caption_backup_dir(root) / "broken.txt").write_bytes(b"\xff\xfe bad backup")
            bad_diff = read_caption_backup_diff(media)
            self.assertFalse(bad_diff.can_restore)
            self.assertIsNone(bad_diff.backup)
            with self.assertRaisesRegex(ValueError, "Could not read the backed up caption"):
                restore_single_caption_from_backup(
                    media, base_revision=bad_diff.revision, changes=_changes()
                )

            missing = write_media(root, "no_backup.png")
            with self.assertRaises(NotFoundError):
                read_caption_backup_diff(missing)
            with self.assertRaises(NotFoundError):
                restore_single_caption_from_backup(missing, base_revision=None, changes=_changes())

    def test_restore_json_backup_removes_shadowing_txt(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            (root / "photo.txt").write_text("stale txt", encoding="utf-8")
            backup = root / ".backup"
            backup.mkdir()
            (backup / "photo.json").write_text('{"description":"restored"}', encoding="utf-8")

            run_restore_captions_job(root, changes=_changes())

            self.assertFalse((root / "photo.txt").exists())
            self.assertEqual(caption_path_for(media), root / "photo.json")

    def test_restore_captions_matches_uppercase_extension_media(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "PHOTO.JPG")
            backup = root / ".backup"
            backup.mkdir()
            (backup / "PHOTO.txt").write_text("restored uppercase", encoding="utf-8")

            result = run_restore_captions_job(root, changes=_changes())
            self.assertEqual(result["stats"]["success"], 1)  # type: ignore[index]
            self.assertEqual((root / "PHOTO.txt").read_text(encoding="utf-8"), "restored uppercase")


if __name__ == "__main__":
    unittest.main()
