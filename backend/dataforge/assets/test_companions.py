from __future__ import annotations

import json
import unittest
from pathlib import Path
from unittest.mock import patch

from testing_fixtures import isolate_test_database

isolate_test_database()

from dataforge.app.companions import create_companions
from dataforge.assets.constants import (
    CAPTION_BACKUP_DIR_NAME,
    NON_CAPTION_JSON_SUFFIXES,
    STAGING_DIR_NAME,
    VIDEO_PROJECT_SUFFIX,
    WATERMARK_DIR_NAME,
)
from dataforge.assets.delete import delete_media_with_sidecars
from dataforge.assets.rename_journal import rename_media_group
from dataforge.library.snapshots import SnapshotService
from dataforge.modules.editing.constants import CLIPS_DIR_NAME
from dataforge.modules.generation.candidates import accept_candidate, write_candidate_sidecar
from dataforge.modules.generation.wire import ComfyCandidateSidecar
from testing_fixtures import (
    TempMediaFolder,
    create_test_context,
    get_test_context,
    write_image,
    write_media,
    write_mp4_video,
    write_safetensors,
    write_txt_caption,
)


class CompanionRulesTableTests(unittest.TestCase):
    def test_all_expected_companions_and_leftovers_are_registered(self) -> None:
        registry = create_companions()
        ids = {item.id for item in registry.all()}

        expected_per_media = {
            "caption_txt",
            "caption_json",
            "caption_backup_txt",
            "caption_backup_json",
            "caption_issue",
            "duplicate_finding",
            "quality_finding",
            "edit_backup",
            "edit_record",
            "edit_fills",
            "video_project_snapshot",
            "studio_take",
            "comfy_candidate",
            "comfy_candidate_record",
            "watermarked_copy",
        }
        expected_leftovers = {
            "edit_temp",
            "edit_stale",
            "edit_backup_temp",
            "strip_meta_temp",
            "watermark_temp",
            "watermark_stale",
            "split_temp",
            "split_stale",
            "comfy_temp",
            "comfy_stale",
            "comfy_staging_temp",
            "comfy_staging_stale",
            "export_temp",
            "compat_copy_temp",
            "generate_temp",
            "import_temp",
            "atomic_write_temp",
            "atomic_write_backup_temp",
            "atomic_write_staging_temp",
            "transfer_backup",
            "transfer_backup_captions",
            "transfer_backup_staging",
            "rename_temp",
        }
        self.assertEqual(ids, expected_per_media | expected_leftovers)

    def test_non_caption_json_suffixes_match_constants(self) -> None:
        registry = create_companions()
        self.assertEqual(set(registry.non_caption_json_suffixes()), set(NON_CAPTION_JSON_SUFFIXES))
        self.assertTrue(registry.is_caption_sidecar_name("photo.txt"))
        self.assertTrue(registry.is_caption_sidecar_name("photo.json"))
        for suffix in NON_CAPTION_JSON_SUFFIXES:
            self.assertFalse(registry.is_caption_sidecar_name(f"photo.png{suffix}"), suffix)

    def test_media_group_and_model_exclusions_and_shared_stems(self) -> None:
        registry = create_companions()
        with TempMediaFolder() as root:
            media = write_media(root, "scene.png")
            write_txt_caption(media, "A scene.")
            json_cap = media.with_suffix(".json")
            json_cap.write_text('{"description": "A scene."}', encoding="utf-8")
            backup_dir = root / CAPTION_BACKUP_DIR_NAME
            backup_dir.mkdir()
            backup_txt = backup_dir / "scene.txt"
            backup_txt.write_text("Old.", encoding="utf-8")
            issue = root / "scene.png.issue.json"
            issue.write_text("{}", encoding="utf-8")
            dup = root / "scene.png.duplicate.json"
            dup.write_text("{}", encoding="utf-8")
            qual = root / "scene.png.quality.json"
            qual.write_text("{}", encoding="utf-8")
            bak = root / "scene.png.bak"
            bak.write_bytes(b"orig")
            edit_json = root / "scene.png.edit.json"
            edit_json.write_text("{}", encoding="utf-8")
            fills = root / "scene.png.fills"
            fills.write_bytes(b"fills")
            snap = root / f"scene.png{VIDEO_PROJECT_SUFFIX}"
            snap.write_text("{}", encoding="utf-8")
            staging = root / STAGING_DIR_NAME
            staging.mkdir()
            cand = write_media(staging, "scene.png")
            cand_rec = staging / "scene.png.comfy.json"
            cand_rec.write_text("{}", encoding="utf-8")
            # Watermarked copy does NOT move with the file.
            wm_dir = root / WATERMARK_DIR_NAME
            wm_dir.mkdir()
            wm_copy = write_media(wm_dir, "scene.png")

            group = registry.media_group_paths(media)
            self.assertEqual(group[0], media)
            self.assertEqual(
                set(group[1:]),
                {
                    media.with_suffix(".txt"),
                    json_cap,
                    backup_txt,
                    issue,
                    dup,
                    qual,
                    bak,
                    edit_json,
                    fills,
                    snap,
                    cand,
                    cand_rec,
                },
            )
            self.assertNotIn(wm_copy, group)

            # Models take no caption or caption backup.
            model = write_safetensors(root, "weights.safetensors")
            (root / "weights.txt").write_text("Not for model.", encoding="utf-8")
            (backup_dir / "weights.txt").write_text("Not for model.", encoding="utf-8")
            self.assertEqual(registry.media_group_paths(model), [model])

            # Only stem-keyed paths (captions & caption backups) are shared across siblings.
            self.assertEqual(registry.shared_stem_paths(media), set())
            sibling = write_media(root, "scene.jpg")
            self.assertEqual(registry.shared_stem_paths(media), registry.stem_keyed_paths(media))
            self.assertEqual(
                registry.stem_keyed_paths(sibling),
                {
                    root / "scene.txt",
                    root / "scene.json",
                    backup_dir / "scene.txt",
                    backup_dir / "scene.json",
                },
            )


class CompanionSweepTests(unittest.TestCase):
    def test_sweep_respects_keep_put_back_discard_and_busy_owners(self) -> None:
        registry = create_companions()
        with TempMediaFolder() as root:
            # 1. `keep` leftovers are reported and NEVER deleted (across root, .backup, staging).
            tb_root = root / ".transfer-backup-abc"
            tb_root.write_bytes(b"precious-root")
            backup_dir = root / CAPTION_BACKUP_DIR_NAME
            backup_dir.mkdir()
            tb_bak = backup_dir / ".transfer-backup-cap"
            tb_bak.write_bytes(b"precious-bak")
            staging = root / STAGING_DIR_NAME
            staging.mkdir()
            tb_stage = staging / ".transfer-backup-stg"
            tb_stage.write_bytes(b"precious-stg")
            rename_hop = root / ".__df_rename_media_journal.json"
            rename_hop.write_text("{}", encoding="utf-8")

            # 2. `put_back` restores when live file is gone, discards when live file exists.
            orphan_stale = root / "gone.png.edit-stale"
            orphan_stale.write_bytes(b"recovered")
            live = write_media(root, "present.png")
            extra_stale = root / "present.png.comfy-stale"
            extra_stale.write_bytes(b"obsolete")

            # Marker-based `put_back` in watermarked/ and clips/.
            wm_dir = root / WATERMARK_DIR_NAME
            wm_dir.mkdir()
            wm_stale = wm_dir / "photo.watermark-stale.png"
            wm_stale.write_bytes(b"wm-recovered")
            wm_tmp = wm_dir / "photo.watermark-tmp.png"
            wm_tmp.write_bytes(b"partial")

            clips_dir = root / CLIPS_DIR_NAME
            clips_dir.mkdir()
            split_stale = clips_dir / "clip_0001.split-stale.mp4"
            split_stale.write_bytes(b"clip-recovered")
            split_tmp = clips_dir / "clip.split-tmp-0001.mp4"
            split_tmp.write_bytes(b"partial")

            # 3. `discard` removes unclaimed temps including atomic writes and strip-meta.
            strip_tmp = root / "photo.strip-meta.png"
            strip_tmp.write_bytes(b"partial")
            write_tmp_root = root / ".write-123.tmp"
            write_tmp_root.write_bytes(b"partial")
            write_tmp_bak = backup_dir / ".write-456.tmp"
            write_tmp_bak.write_bytes(b"partial")
            write_tmp_stg = staging / ".write-789.tmp"
            write_tmp_stg.write_bytes(b"partial")
            import_tmp = root / ".import-abc.tmp"
            import_tmp.write_bytes(b"partial")
            export_tmp = root / "movie.mp4.export-tmp"
            export_tmp.write_bytes(b"partial")
            compat_tmp = root / "movie-h264.mp4.compat-tmp"
            compat_tmp.write_bytes(b"partial")
            bak_tmp = root / "present.png.bak-tmp"
            bak_tmp.write_bytes(b"partial")

            # 4. Busy owner's leftover is left alone.
            busy_owner = write_media(root, "busy.png")
            busy_tmp = root / "busy.png.edit-tmp"
            busy_tmp.write_bytes(b"active-render")

            result = registry.sweep_leftovers(
                root, is_busy=lambda p: p.resolve() == busy_owner.resolve()
            )

            self.assertEqual(set(result.kept), {tb_root, tb_bak, tb_stage, rename_hop})
            for kept in (tb_root, tb_bak, tb_stage, rename_hop):
                self.assertTrue(kept.is_file(), kept.name)

            self.assertEqual(
                set(result.restored),
                {root / "gone.png", wm_dir / "photo.png", clips_dir / "clip_0001.mp4"},
            )
            self.assertEqual((root / "gone.png").read_bytes(), b"recovered")
            self.assertEqual((wm_dir / "photo.png").read_bytes(), b"wm-recovered")
            self.assertEqual((clips_dir / "clip_0001.mp4").read_bytes(), b"clip-recovered")
            self.assertFalse(orphan_stale.exists())
            self.assertFalse(extra_stale.exists())
            self.assertTrue(live.is_file())

            for dropped in (
                wm_tmp,
                split_tmp,
                strip_tmp,
                write_tmp_root,
                write_tmp_bak,
                write_tmp_stg,
                import_tmp,
                export_tmp,
                compat_tmp,
                bak_tmp,
            ):
                self.assertFalse(dropped.exists(), dropped.name)
            self.assertTrue(busy_tmp.is_file())

    def test_delete_removes_root_put_back_leftovers_from_registry(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "shot.png")
            edit_stale = root / "shot.png.edit-stale"
            comfy_stale = root / "shot.png.comfy-stale"
            edit_stale.write_bytes(b"a")
            comfy_stale.write_bytes(b"b")

            ctx = get_test_context()
            self.assertEqual(
                set(ctx.companions.publish_leftover_paths(media)), {edit_stale, comfy_stale}
            )
            delete_media_with_sidecars(media, changes=ctx.changes)
            self.assertFalse(edit_stale.exists())
            self.assertFalse(comfy_stale.exists())


class CompanionRenameAndReplaceTests(unittest.TestCase):
    def test_rename_repoints_candidate_sidecar_via_registry_callback(self) -> None:
        with TempMediaFolder() as root:
            source = write_image(root, "old.jpg")
            staging = root / STAGING_DIR_NAME
            staging.mkdir()
            candidate = write_image(staging, "old.png")
            ctx = get_test_context()
            write_candidate_sidecar(
                candidate,
                ComfyCandidateSidecar(
                    source_name="old.jpg",
                    preset="upscale",
                    prompt_id="p1",
                    created_at="2026-01-01T00:00:00Z",
                ),
                changes=ctx.changes,
            )

            target = root / "new.jpg"
            rename_media_group(source, target, companions=ctx.companions, db=ctx.db)

            moved_record = staging / "new.png.comfy.json"
            self.assertTrue(moved_record.is_file())
            data = json.loads(moved_record.read_text(encoding="utf-8"))
            self.assertEqual(data["source_name"], "new.jpg")

    def test_accept_candidate_carries_findings_unlinks_quality_and_trashes_snapshot(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.jpg")
            write_txt_caption(media, "Keep me.")
            issue = root / "photo.jpg.issue.json"
            issue.write_text('{"fixes":["check"]}', encoding="utf-8")
            dup = root / "photo.jpg.duplicate.json"
            dup.write_text('{"group":"g1","max_distance":0,"threshold":"exact"}', encoding="utf-8")
            qual = root / "photo.jpg.quality.json"
            qual.write_text('{"findings":[]}', encoding="utf-8")
            snap = root / f"photo.jpg{VIDEO_PROJECT_SUFFIX}"
            snap.write_text("{}", encoding="utf-8")

            staging = root / STAGING_DIR_NAME
            staging.mkdir()
            candidate = write_image(staging, "photo.png")
            ctx = get_test_context()
            write_candidate_sidecar(
                candidate,
                ComfyCandidateSidecar(
                    source_name="photo.jpg",
                    preset="upscale",
                    prompt_id="p1",
                    created_at="2026-01-01T00:00:00Z",
                ),
                changes=ctx.changes,
            )

            trashed: list[Path] = []

            def record_delete(path: Path, **_kw: object) -> bool:
                trashed.append(path)
                path.unlink(missing_ok=True)
                return True

            with patch("dataforge.assets.changes.delete_path", record_delete):
                accept_candidate(media, changes=ctx.changes)

            self.assertTrue((root / "photo.png").is_file())
            self.assertTrue((root / "photo.txt").is_file())
            self.assertTrue((root / "photo.png.issue.json").is_file())
            self.assertTrue((root / "photo.png.duplicate.json").is_file())
            self.assertFalse(issue.exists())
            self.assertFalse(dup.exists())
            # Quality finding is unlinked (not sent to trash); timeline snapshot goes to trash.
            self.assertFalse(qual.exists())
            self.assertNotIn(qual, trashed)
            self.assertFalse(snap.exists())
            self.assertIn(snap, trashed)


class CompanionFingerprintSlotStabilityTests(unittest.TestCase):
    def test_model_and_media_share_fixed_width_item_signature_without_caption_coupling(
        self,
    ) -> None:
        with TempMediaFolder() as root:
            write_media(root, "photo.png")
            write_mp4_video(root, "clip.mp4")
            write_safetensors(root, "lora.safetensors")

            ctx = create_test_context()
            service = SnapshotService(
                facets=ctx.facets,
                companions=ctx.companions,
                colors=ctx.colors,
                revisions=ctx.revisions,
            )
            before_snap = service.refresh(root)
            assert before_snap is not None
            before_stamp = before_snap.entries["lora.safetensors"].stamp

            # Adding a same-stem .txt next to a model must NOT invalidate the model or snapshot.
            (root / "lora.txt").write_text("Ignored for model.", encoding="utf-8")
            after_snap = service.refresh(root)
            assert after_snap is not None

            self.assertEqual(after_snap.revision, before_snap.revision)
            self.assertEqual(after_snap.entries["lora.safetensors"].stamp, before_stamp)


if __name__ == "__main__":
    unittest.main()
