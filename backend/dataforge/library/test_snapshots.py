from __future__ import annotations

import io
import json
import os
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image

from testing_fixtures import isolate_test_database

isolate_test_database()

from dataforge.assets.constants import (
    STAGING_DIR_NAME,
    STUDIO_PROJECT_SUFFIX,
    VIDEO_PROJECT_SUFFIX,
)
from dataforge.assets.scan import scan_folder
from dataforge.assets.stars import set_star_times
from dataforge.engine.folder_view import ScanFolderView
from dataforge.engine.operation import Scope
from dataforge.library import snapshots as folder_snapshots
from dataforge.library.snapshots import SnapshotService
from dataforge.modules.review.duplicates import duplicate_file_path
from testing_fixtures import (
    TempMediaFolder,
    create_test_context,
    write_edit_backup,
    write_issue_sidecar,
    write_media,
    write_safetensors,
    write_txt_caption,
)


def _new_service(*, max_snapshots: int = 512, max_history: int = 64) -> SnapshotService:
    ctx = create_test_context()
    return SnapshotService(
        facets=ctx.facets,
        companions=ctx.companions,
        colors=ctx.colors,
        revisions=ctx.revisions,
        max_snapshots=max_snapshots,
        max_history=max_history,
    )


class SnapshotFacetReuseTests(unittest.TestCase):
    def test_single_sidecar_change_rebuilds_only_that_item(self) -> None:
        service = _new_service()
        with TempMediaFolder() as root:
            alpha = write_media(root, "alpha.png")
            write_media(root, "beta.png")
            write_media(root, "gamma.png")
            write_txt_caption(alpha, "First.")

            first = service.refresh(root)
            assert first is not None
            self.assertEqual(first.counts["captioned_count"], 1)

            write_txt_caption(alpha, "Updated caption.")
            with patch.object(
                folder_snapshots, "_build_entry", wraps=folder_snapshots._build_entry
            ) as builder:
                second = service.refresh(root)

            assert second is not None
            self.assertEqual(builder.call_count, 1)
            self.assertEqual(builder.call_args.args[1].name, "alpha.png")
            self.assertGreater(second.revision, first.revision)
            # Unchanged items reuse the exact same dict objects.
            self.assertIs(second.entries["beta.png"].item, first.entries["beta.png"].item)
            self.assertIs(second.entries["gamma.png"].item, first.entries["gamma.png"].item)
            self.assertEqual(
                second.entries["alpha.png"].item["caption"]["description"], "Updated caption."
            )

    def test_unchanged_refresh_keeps_revision_and_skips_rebuilds(self) -> None:
        service = _new_service()
        with TempMediaFolder() as root:
            write_media(root, "alpha.png")
            first = service.refresh(root)
            assert first is not None

            with patch.object(
                folder_snapshots, "_build_entry", wraps=folder_snapshots._build_entry
            ) as builder:
                second = service.refresh(root)

            assert second is not None
            self.assertEqual(builder.call_count, 0)
            self.assertEqual(second.revision, first.revision)
            delta = service.changes_since(root, first.revision)
            assert delta is not None
            self.assertEqual((delta.added, delta.updated, delta.removed), ((), (), ()))

    def test_malformed_duplicate_sidecar_still_counts_as_duplicate_file(self) -> None:
        service = _new_service()
        with TempMediaFolder() as root:
            media = write_media(root, "alpha.png")
            duplicate_file_path(media).write_text("{bad", encoding="utf-8")

            snap = service.refresh(root)

            assert snap is not None
            self.assertEqual(snap.counts["duplicate_count"], 1)
            self.assertFalse(snap.entries["alpha.png"].item["review"]["has_duplicate_file"])

    def test_models_receive_model_kind_and_caption_defaults(self) -> None:
        service = _new_service()
        with TempMediaFolder() as root:
            write_safetensors(root, "adapter.safetensors")

            snap = service.refresh(root)

            assert snap is not None
            item = snap.entries["adapter.safetensors"].item
            self.assertEqual(item["file"]["media_type"], "model")
            self.assertIn("kind", item["model"])
            self.assertEqual(item["caption"]["status"], "none")
            self.assertEqual(snap.counts["file_count"], 0)


class SnapshotDeltaAndHistoryTests(unittest.TestCase):
    def test_changes_since_folds_add_update_and_remove_deltas(self) -> None:
        service = _new_service()
        with TempMediaFolder() as root:
            alpha = write_media(root, "alpha.png")
            beta = write_media(root, "beta.png")
            s0 = service.refresh(root)
            assert s0 is not None

            # Add gamma, update alpha, then remove gamma (cancels) and remove beta.
            gamma = write_media(root, "gamma.png")
            s1 = service.refresh(root)
            assert s1 is not None

            write_issue_sidecar(alpha, 'Replace "old" with "new".')
            s2 = service.refresh(root)
            assert s2 is not None

            gamma.unlink()
            beta.unlink()
            s3 = service.refresh(root)
            assert s3 is not None

            # Re-add beta so remove+add becomes updated.
            write_media(root, "beta.png", width=96)
            s4 = service.refresh(root)
            assert s4 is not None

            delta = service.changes_since(root, s0.revision)
            assert delta is not None
            self.assertEqual(delta.revision, s4.revision)
            self.assertEqual(delta.added, ())
            self.assertEqual(delta.removed, ())
            self.assertEqual(
                {item["file"]["name"] for item in delta.updated}, {"alpha.png", "beta.png"}
            )

    def test_item_paths_are_spelled_as_on_disk_whoever_asks(self) -> None:
        """A client matches items by path, so a second spelling shows the file twice."""
        service = _new_service()
        with TempMediaFolder() as root:
            folder = root / "Harbor"
            folder.mkdir()
            real = folder.resolve()
            other = Path(str(folder).lower())
            if os.name != "nt":
                other = root / "link"
                other.symlink_to(folder, target_is_directory=True)
            write_media(folder, "alpha.png")

            opened = service.refresh(other)
            assert opened is not None
            self.assertEqual(
                [item["file"]["path"] for item in opened.items], [str(real / "alpha.png")]
            )

            write_media(folder, "beta.png")
            service.refresh(other)
            write_media(folder, "gamma.png")
            service.refresh(folder)
            delta = service.changes_since(folder, opened.revision)
            assert delta is not None
            self.assertEqual(
                [item["file"]["path"] for item in delta.added],
                [str(real / "beta.png"), str(real / "gamma.png")],
            )

    def test_a_folder_renamed_in_letter_case_is_listed_anew(self) -> None:
        """Items kept under the old spelling would show every later change as a second file."""
        service = _new_service()
        with TempMediaFolder() as root:
            folder = root.resolve() / "harbor"
            folder.mkdir()
            write_media(folder, "alpha.png")
            write_media(folder, "beta.png")
            opened = service.refresh(folder)
            assert opened is not None

            renamed = folder.rename(folder.with_name("Harbor"))
            scan = scan_folder(renamed)
            assert scan is not None
            [named] = service.items_named(scan, {"alpha.png"})
            self.assertEqual(named["file"]["path"], str(renamed / "alpha.png"))

            write_media(renamed, "beta.png", width=80)
            relisted = service.refresh(renamed)
            assert relisted is not None
            self.assertEqual(
                [item["file"]["path"] for item in relisted.items],
                [str(renamed / "alpha.png"), str(renamed / "beta.png")],
            )
            self.assertIsNone(service.changes_since(renamed, opened.revision))

    def test_unknown_or_evicted_revision_requests_full_resync(self) -> None:
        service = _new_service(max_history=2)
        with TempMediaFolder() as root:
            alpha = write_media(root, "alpha.png")
            self.assertIsNone(service.changes_since(root, 1))

            s0 = service.refresh(root)
            assert s0 is not None
            revs = [s0.revision]
            for index in range(3):
                write_txt_caption(alpha, f"Caption {index}.")
                snap = service.refresh(root)
                assert snap is not None
                revs.append(snap.revision)

            # Evicted oldest revision returns None; retained revisions still answer.
            self.assertIsNone(service.changes_since(root, revs[0]))
            self.assertIsNone(service.changes_since(root, 999999999))
            self.assertIsNotNone(service.changes_since(root, revs[1]))
            self.assertIsNotNone(service.changes_since(root, revs[-1]))


class SnapshotMetadataTests(unittest.TestCase):
    def test_star_and_color_updates_reflect_immediately(self) -> None:
        ctx = create_test_context()
        service = SnapshotService(
            facets=ctx.facets,
            companions=ctx.companions,
            colors=ctx.colors,
            revisions=ctx.revisions,
        )
        with TempMediaFolder() as root:
            media = write_media(root, "alpha.png", width=64, height=48)
            s0 = service.refresh(root)
            assert s0 is not None
            self.assertIsNone(s0.entries["alpha.png"].item["file"]["starred_at"])
            self.assertIsNone(s0.entries["alpha.png"].item["file"]["placeholder_color"])

            set_star_times(ctx.db, {media: 1_700_000_000_000_000})
            s1 = service.refresh(root)
            assert s1 is not None
            self.assertIsNotNone(s1.entries["alpha.png"].item["file"]["starred_at"])
            self.assertGreater(s1.revision, s0.revision)

            ctx.colors.remember_thumbnail_color(media, media)
            s2 = service.refresh(root)
            assert s2 is not None
            self.assertIsNotNone(s2.entries["alpha.png"].item["file"]["placeholder_color"])
            self.assertGreater(s2.revision, s1.revision)

    def test_folder_view_matches_scan_folder_view_and_uses_snapshot_dimensions(self) -> None:
        service = _new_service()
        with TempMediaFolder() as root:
            alpha = write_media(root, "alpha.png", width=80, height=60)
            write_edit_backup(alpha, b"orig")
            write_media(root, "beta.png", width=32, height=24)

            snap_view = service.folder_view(root)
            scan_view = ScanFolderView(root)
            scope = Scope(folder=root, files=snap_view.resolve_paths([str(alpha)]))

            self.assertEqual(
                snap_view.files(Scope(folder=root)), scan_view.files(Scope(folder=root))
            )
            [snap_file] = snap_view.files(scope)
            [scan_file] = scan_view.files(scope)
            self.assertTrue(snap_file.has_backup)
            self.assertEqual(snap_view.dimensions_of(snap_file), (80, 60))
            self.assertEqual(snap_view.dimensions_of(snap_file), scan_view.dimensions_of(scan_file))
            self.assertEqual(snap_view.duration_of(snap_file), scan_view.duration_of(scan_file))

            missing = root / "does_not_exist"
            missing_view = service.folder_view(missing)
            self.assertEqual(missing_view.files(Scope(folder=missing)), [])

    def test_eviction_keeps_watched_folders_over_unwatched_lru(self) -> None:
        service = _new_service(max_snapshots=2)
        with TempMediaFolder() as r1, TempMediaFolder() as r2, TempMediaFolder() as r3:
            write_media(r1, "a.png")
            write_media(r2, "b.png")
            write_media(r3, "c.png")

            service.refresh(r1)
            watched_key = folder_snapshots._folder_key(r1)
            service.set_watched_folders({watched_key})
            service.refresh(r2)
            service.refresh(r3)

            self.assertIsNotNone(service.get(r1))
            self.assertIsNone(service.get(r2))
            self.assertIsNotNone(service.get(r3))

    def test_paired_companion_filename_swap_invalidates_item(self) -> None:
        service = _new_service()
        with TempMediaFolder() as root:
            write_media(root, "alpha.png")
            staging = root / STAGING_DIR_NAME
            staging.mkdir()
            first = staging / "alpha.png"
            first.write_bytes(b"12345")
            st = first.stat()

            s1 = service.refresh(root)
            assert s1 is not None
            self.assertEqual(s1.entries["alpha.png"].item["candidate"]["name"], "alpha.png")

            # Swap candidate extension while preserving identical (mtime_ns, size).
            second = staging / "alpha.mp4"
            first.rename(second)
            os.utime(second, ns=(st.st_atime_ns, st.st_mtime_ns))

            s2 = service.refresh(root)
            assert s2 is not None
            self.assertEqual(s2.entries["alpha.png"].item["candidate"]["name"], "alpha.mp4")
            self.assertGreater(s2.revision, s1.revision)

    def test_concurrent_refreshes_on_same_folder_serialize(self) -> None:
        service = _new_service()
        entered = threading.Event()
        release = threading.Event()
        active = 0
        max_active = 0
        counter_lock = threading.Lock()
        real_scan = folder_snapshots.scan_folder

        def slow_scan(folder: Path):
            nonlocal active, max_active
            with counter_lock:
                active += 1
                max_active = max(max_active, active)
            try:
                entered.set()
                release.wait(timeout=5.0)
                return real_scan(folder)
            finally:
                with counter_lock:
                    active -= 1

        results: list[int] = []
        with (
            TempMediaFolder() as root,
            patch.object(folder_snapshots, "scan_folder", side_effect=slow_scan),
        ):
            write_media(root, "alpha.png")

            def worker() -> None:
                snap = service.refresh(root)
                assert snap is not None
                results.append(snap.revision)

            t1 = threading.Thread(target=worker)
            t2 = threading.Thread(target=worker)
            t1.start()
            self.assertTrue(entered.wait(timeout=5.0))
            t2.start()
            time.sleep(0.05)
            release.set()
            t1.join(timeout=5.0)
            t2.join(timeout=5.0)

        self.assertEqual(max_active, 1)
        self.assertEqual(len(results), 2)
        self.assertEqual(results[0], results[1])

    def test_ten_thousand_file_warm_refresh_reuses_all_items(self) -> None:
        service = _new_service()
        buf = io.BytesIO()
        Image.new("RGB", (16, 16), (10, 20, 30)).save(buf, format="JPEG", quality=75)
        jpeg = buf.getvalue()

        with TempMediaFolder() as root:
            for index in range(10_000):
                stem = f"img_{index:05d}"
                (root / f"{stem}.jpg").write_bytes(jpeg)
                if index < 6_000:
                    (root / f"{stem}.txt").write_text(f"Caption {index}.", encoding="utf-8")

            cold = service.refresh(root)
            assert cold is not None
            self.assertEqual(cold.counts["file_count"], 10_000)
            self.assertEqual(cold.counts["captioned_count"], 6_000)

            started = time.perf_counter()
            with patch.object(
                folder_snapshots, "_build_entry", wraps=folder_snapshots._build_entry
            ) as builder:
                warm = service.refresh(root)
            elapsed_ms = (time.perf_counter() - started) * 1000.0

            assert warm is not None
            self.assertEqual(warm.revision, cold.revision)
            self.assertEqual(builder.call_count, 0)
            self.assertLess(elapsed_ms, 2000.0)

    def test_video_project_draft_changes_bump_revision_and_ignore_export_snapshots(self) -> None:
        service = _new_service()
        with TempMediaFolder() as root:
            write_media(root, "alpha.png")
            s0 = service.refresh(root)
            assert s0 is not None

            # Export snapshots named after a media file are not drafts.
            (root / f"clip.mp4{VIDEO_PROJECT_SUFFIX}").write_text("{}", encoding="utf-8")
            s_export = service.refresh(root)
            assert s_export is not None
            self.assertEqual(s_export.revision, s0.revision)

            # Adding a draft bumps revision and forces full resync for older revisions.
            draft = root / f"edit{VIDEO_PROJECT_SUFFIX}"
            draft.write_text("{}", encoding="utf-8")
            s1 = service.refresh(root)
            assert s1 is not None
            self.assertGreater(s1.revision, s0.revision)
            self.assertIsNone(service.changes_since(root, s0.revision))

            # Editing the draft bumps revision and invalidates shell again.
            draft.write_text('{"clips": []}', encoding="utf-8")
            s2 = service.refresh(root)
            assert s2 is not None
            self.assertGreater(s2.revision, s1.revision)
            self.assertIsNone(service.changes_since(root, s1.revision))

            # Deleting the draft bumps revision and invalidates shell again.
            draft.unlink()
            s3 = service.refresh(root)
            assert s3 is not None
            self.assertGreater(s3.revision, s2.revision)
            self.assertIsNone(service.changes_since(root, s2.revision))

    def test_story_project_changes_bump_revision(self) -> None:
        service = _new_service()
        with TempMediaFolder() as root:
            write_media(root, "alpha.png")
            project = root / f"story{STUDIO_PROJECT_SUFFIX}"
            seen = [service.refresh(root)]
            for text in ("{}", '{"items": []}'):
                project.write_text(text, encoding="utf-8")
                seen.append(service.refresh(root))
            project.unlink()
            seen.append(service.refresh(root))

            revisions = [snapshot.revision for snapshot in seen if snapshot is not None]
            self.assertEqual(len(set(revisions)), 4)
            self.assertEqual(revisions, sorted(revisions))

    def test_subfolder_gaining_or_losing_a_file_bumps_revision(self) -> None:
        service = _new_service()
        with TempMediaFolder() as root:
            album = root / "Album"
            album.mkdir()
            # Backdated so a change landing within the same clock tick still moves mtime.
            os.utime(album, (1_000_000_000, 1_000_000_000))
            s0 = service.refresh(root)
            assert s0 is not None

            added = write_media(album, "alpha.png")
            s1 = service.refresh(root)
            assert s1 is not None
            self.assertGreater(s1.revision, s0.revision)
            self.assertIsNone(service.changes_since(root, s0.revision))

            os.utime(album, (1_000_000_000, 1_000_000_000))
            s2 = service.refresh(root)
            assert s2 is not None
            added.unlink()
            s3 = service.refresh(root)
            assert s3 is not None
            self.assertGreater(s3.revision, s2.revision)
            self.assertIsNone(service.changes_since(root, s2.revision))

    def test_build_folder_response_json_matches_pydantic_folder_response(self) -> None:
        from dataforge.library.contents import build_folder_response_json
        from dataforge.library.wire import FolderResponse

        ctx = create_test_context()
        with TempMediaFolder() as root:
            (root / "child").mkdir()
            media = write_media(root, "photo.png")
            write_txt_caption(media, "A calm harbor.")
            encoded = build_folder_response_json(
                root,
                db=ctx.db,
                changes=ctx.changes,
                snapshots=ctx.snapshots,
                remember_last=False,
            )
            model = FolderResponse.model_validate_json(encoded)
            self.assertEqual(json.loads(encoded), model.model_dump())

    def test_video_items_expose_has_audio_and_frame_rate_from_mp4_headers(self) -> None:
        from testing_fixtures import write_mp4_video

        service = _new_service()
        with TempMediaFolder() as root:
            write_media(root, "photo.png")
            write_mp4_video(root, "silent.mp4", sample_count=48, timescale=24, sample_delta=1)
            write_mp4_video(root, "sounding.mp4", audio=True)

            snap = service.refresh(root)
            assert snap is not None
            self.assertIsNone(snap.entries["photo.png"].item["file"]["has_audio"])
            self.assertIsNone(snap.entries["photo.png"].item["file"]["frame_rate"])
            self.assertIs(snap.entries["silent.mp4"].item["file"]["has_audio"], False)
            self.assertEqual(snap.entries["silent.mp4"].item["file"]["frame_rate"], 24.0)
            self.assertIs(snap.entries["sounding.mp4"].item["file"]["has_audio"], True)
            self.assertEqual(snap.entries["sounding.mp4"].item["file"]["frame_rate"], 30.0)


if __name__ == "__main__":
    unittest.main()
