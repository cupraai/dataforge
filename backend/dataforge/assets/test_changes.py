from __future__ import annotations

import errno
import json
import os
import shutil
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from testing_fixtures import get_test_context, isolate_test_database

isolate_test_database()

from PIL import Image

from dataforge.app.companions import create_companions
from dataforge.app.context import create_context
from dataforge.assets.changes import (
    Changes,
    FileStamp,
    _move_file_raw,
    os_volume_id,
    register_tables,
    stamp_file,
    stamps_match,
)
from dataforge.assets.claims import ClaimRegistry
from dataforge.assets.constants import STAGING_DIR_NAME
from dataforge.assets.delete import restore_media_with_sidecars
from dataforge.assets.edit_state import (
    backup_path_for,
    edit_spec_path,
    temp_path_for,
)
from dataforge.assets.rename import rename_media_file
from dataforge.assets.rename_journal import (
    RENAME_JOURNAL_NAME,
    RENAME_TEMP_PREFIX,
    write_rename_journal,
)
from dataforge.library.contents import build_folder_response_json
from dataforge.library.wire import FolderResponse
from dataforge.modules.editing.image import (
    apply_image_edit,
    read_image_edit_spec,
    revert_image_edit,
)
from dataforge.modules.editing.wire import ImageEditSpec
from dataforge.modules.generation.candidates import read_candidate_sidecar, write_candidate_sidecar
from dataforge.modules.generation.wire import ComfyCandidateSidecar
from dataforge.platform.db import Database
from dataforge.platform.files.trash import TrashService
from testing_fixtures import TempMediaFolder, write_image


def _isolated_changes(
    tmp: Path,
    *,
    volume_id_of=None,
    on_warning=None,
) -> tuple[Changes, Database]:
    db = Database(path=tmp / "changes.db")
    register_tables(db)
    db.init_db()
    changes = Changes(
        db=db,
        claims=ClaimRegistry(),
        companions=create_companions(),
        trash=TrashService(),
        volume_id_of=volume_id_of,
        on_warning=on_warning,
    )
    return changes, db


def _insert_crashed_row(
    changes: Changes,
    *,
    folder: Path,
    direction: str,
    steps: list[dict[str, object]],
    initial: dict[str, FileStamp],
    volumes: dict[str, str] | None = None,
    change_id: str = "crashed-1",
) -> None:
    resolved = folder.resolve()
    vol_map = (
        volumes
        if volumes is not None
        else {str(resolved): changes._volume_id(resolved) or "vol-default"}
    )
    primary_vol = next(iter(vol_map.values()))
    payload = {
        "folders": list(vol_map.keys()),
        "volumes": vol_map,
        "initial": {k: v.to_dict() for k, v in initial.items()},
        "steps": steps,
    }
    changes._insert_row(
        change_id,
        resolved,
        primary_vol,
        "render",
        direction,  # type: ignore[arg-type]
        None,
        payload,
    )


class ChangesCoreOperationsTests(unittest.TestCase):
    def test_create_refuses_overwrite_and_create_direction_keeps_finished_drops_unfinished(
        self,
    ) -> None:
        raw = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(raw).resolve()
        dataset = root / "dataset"
        dataset.mkdir()
        changes, db = _isolated_changes(root)
        self.addCleanup(db.close_all_connections)

        existing = dataset / "exists.txt"
        existing.write_bytes(b"original")
        staged = dataset / "exists.txt.tmp"
        staged.write_bytes(b"new")

        with self.assertRaises(FileExistsError):
            with changes.begin([existing], "render", direction="create") as change:
                change.create(existing, staged)
        self.assertEqual(existing.read_bytes(), b"original")

        # Crashed create change: file 1 finished, file 2 still staged -> keep 1, drop 2's temp.
        done_file = dataset / "clip_001.mp4"
        done_file.write_bytes(b"finished-clip")
        unfinished_staged = dataset / "clip_002.mp4.tmp"
        unfinished_staged.write_bytes(b"partial-clip")
        unfinished_target = dataset / "clip_002.mp4"

        _insert_crashed_row(
            changes,
            folder=dataset,
            direction="create",
            initial={
                str(done_file): FileStamp(exists=False),
                str(unfinished_target): FileStamp(exists=False),
            },
            steps=[
                {
                    "seq": 0,
                    "kind": "create",
                    "status": "done",
                    "target": str(done_file),
                    "staged": str(dataset / "clip_001.mp4.tmp"),
                    "after_target": stamp_file(done_file).to_dict(),
                },
                {
                    "seq": 1,
                    "kind": "create",
                    "status": "started",
                    "target": str(unfinished_target),
                    "staged": str(unfinished_staged),
                    "staged_stamp": stamp_file(unfinished_staged).to_dict(),
                    "after_target": None,
                },
            ],
        )

        changes.recover(wait=True)

        self.assertTrue(done_file.is_file())
        self.assertEqual(done_file.read_bytes(), b"finished-clip")
        self.assertFalse(unfinished_staged.exists())
        self.assertFalse(unfinished_target.exists())
        self.assertEqual(changes.list_rows(), [])

    def test_delete_direction_stops_where_it_was_without_deleting_rest(self) -> None:
        raw = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(raw).resolve()
        dataset = root / "dataset"
        dataset.mkdir()
        changes, db = _isolated_changes(root)
        self.addCleanup(db.close_all_connections)

        first = dataset / "one.png"
        second = dataset / "two.png"
        second.write_bytes(b"untouched")

        _insert_crashed_row(
            changes,
            folder=dataset,
            direction="delete",
            initial={
                str(first): FileStamp(exists=True, size=5, mtime_ns=100, sha256="abc"),
                str(second): stamp_file(second),
            },
            steps=[
                {
                    "seq": 0,
                    "kind": "trash",
                    "status": "done",
                    "target": str(first),
                    "after_target": FileStamp(exists=False).to_dict(),
                },
                {
                    "seq": 1,
                    "kind": "trash",
                    "status": "planned",
                    "target": str(second),
                    "after_target": FileStamp(exists=False).to_dict(),
                },
            ],
        )

        changes.recover(wait=True)

        self.assertFalse(first.exists())
        self.assertTrue(second.is_file())
        self.assertEqual(second.read_bytes(), b"untouched")
        self.assertEqual(changes.list_rows(), [])


class ChangesEdgeCaseTests(unittest.TestCase):
    """Covers recovery failure-mode edge cases."""

    def test_1_failure_inside_recovery_preserves_files_and_row_and_does_not_block_others(
        self,
    ) -> None:
        raw = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(raw).resolve()
        dir_bad = root / "bad"
        dir_good = root / "good"
        dir_bad.mkdir()
        dir_good.mkdir()
        changes, db = _isolated_changes(root)
        self.addCleanup(db.close_all_connections)

        # Crashed undo move in dir_bad (a -> b) and dir_good (x -> y).
        a_src, b_dst = dir_bad / "a.txt", dir_bad / "b.txt"
        b_dst.write_bytes(b"payload-a")
        b_stamp = stamp_file(b_dst)
        _insert_crashed_row(
            changes,
            folder=dir_bad,
            direction="undo",
            change_id="bad-change",
            initial={str(a_src): b_stamp, str(b_dst): FileStamp(exists=False)},
            steps=[
                {
                    "seq": 0,
                    "kind": "move",
                    "status": "done",
                    "source": str(a_src),
                    "target": str(b_dst),
                    "cross_volume": False,
                    "after_target": b_stamp.to_dict(),
                }
            ],
        )

        x_src, y_dst = dir_good / "x.txt", dir_good / "y.txt"
        y_dst.write_bytes(b"payload-x")
        y_stamp = stamp_file(y_dst)
        _insert_crashed_row(
            changes,
            folder=dir_good,
            direction="undo",
            change_id="good-change",
            initial={str(x_src): y_stamp, str(y_dst): FileStamp(exists=False)},
            steps=[
                {
                    "seq": 0,
                    "kind": "move",
                    "status": "done",
                    "source": str(x_src),
                    "target": str(y_dst),
                    "cross_volume": False,
                    "after_target": y_stamp.to_dict(),
                }
            ],
        )

        def flaky_move(src: Path, dst: Path, *, overwrite: bool) -> None:
            if src == b_dst:
                raise PermissionError("transient recovery error")
            _move_file_raw(src, dst, overwrite=overwrite)

        with patch("dataforge.assets.changes._move_file_raw", side_effect=flaky_move):
            changes.recover(wait=True)

        # Good folder recovered cleanly; bad folder kept its file & open row intact.
        self.assertTrue(x_src.is_file())
        self.assertEqual(x_src.read_bytes(), b"payload-x")
        self.assertFalse(y_dst.exists())
        self.assertTrue(b_dst.is_file())
        self.assertEqual(b_dst.read_bytes(), b"payload-a")
        remaining = changes.list_rows(status="open")
        self.assertEqual([r["id"] for r in remaining], ["bad-change"])

        # Once the fault clears, the next recovery settles bad-change cleanly.
        changes.recover(wait=True)
        self.assertTrue(a_src.is_file())
        self.assertEqual(a_src.read_bytes(), b"payload-a")
        self.assertFalse(b_dst.exists())
        self.assertEqual(changes.list_rows(), [])

    def test_2_file_changed_by_another_program_after_crash_kept_and_notified_once(self) -> None:
        raw = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(raw).resolve()
        dataset = root / "dataset"
        dataset.mkdir()
        warnings: list[str] = []
        changes, db = _isolated_changes(root, on_warning=warnings.append)
        self.addCleanup(db.close_all_connections)

        photo = dataset / "photo.png"
        backup = dataset / "photo.png.bak"
        photo.write_bytes(b"original-photo-bytes")
        initial_photo = stamp_file(photo)
        shutil.copy2(photo, backup)
        bak_stamp = stamp_file(backup)
        bak_tmp = dataset / "photo.png.bak-tmp"
        bak_tmp.write_bytes(b"staged-backup")

        _insert_crashed_row(
            changes,
            folder=dataset,
            direction="replace",
            initial={str(photo): initial_photo, str(backup): FileStamp(exists=False)},
            steps=[
                {
                    "seq": 0,
                    "kind": "create",
                    "status": "done",
                    "target": str(backup),
                    "staged": str(bak_tmp),
                    "rollback_remove": True,
                    "after_target": bak_stamp.to_dict(),
                }
            ],
        )

        # Another program overwrites photo.png before DataForge restarts.
        photo.write_bytes(b"edited-by-external-app!!")

        changes.recover(wait=True)
        # Second recovery pass must not spam a second notification or touch files.
        changes.recover(wait=True)

        self.assertEqual(photo.read_bytes(), b"edited-by-external-app!!")
        self.assertTrue(backup.is_file())
        self.assertEqual(backup.read_bytes(), b"original-photo-bytes")
        self.assertTrue(bak_tmp.is_file())
        self.assertEqual(len(warnings), 1)
        rows = changes.list_rows(status="needs_attention")
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["notified"], 1)

    def test_3_missing_drive_slow_drive_and_different_drive_under_same_letter(self) -> None:
        raw = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(raw).resolve()
        missing_dir = root / "missing_drive"
        slow_dir = root / "slow_drive"
        fast_dir = root / "fast_drive"
        swapped_dir = root / "swapped_drive"
        for folder in (missing_dir, slow_dir, fast_dir, swapped_dir):
            folder.mkdir()

        # (a) Missing drive keeps its rows without notifying, then recovers when reconnected.
        missing_mounted = [False]
        missing_warnings: list[str] = []
        changes_m, db_m = _isolated_changes(
            root,
            volume_id_of=lambda _p: "win32:Z:\\:11111111" if missing_mounted[0] else None,
            on_warning=missing_warnings.append,
        )
        self.addCleanup(db_m.close_all_connections)
        m_src, m_dst = missing_dir / "a.txt", missing_dir / "b.txt"
        m_dst.write_bytes(b"on-usb")
        m_stamp = stamp_file(m_dst)
        _insert_crashed_row(
            changes_m,
            folder=missing_dir,
            direction="undo",
            volumes={str(missing_dir): "win32:Z:\\:11111111"},
            initial={str(m_src): m_stamp, str(m_dst): FileStamp(exists=False)},
            steps=[
                {
                    "seq": 0,
                    "kind": "move",
                    "status": "done",
                    "source": str(m_src),
                    "target": str(m_dst),
                    "after_target": m_stamp.to_dict(),
                }
            ],
        )
        changes_m.recover(wait=True)
        self.assertEqual(len(changes_m.list_rows(status="open")), 1)
        self.assertEqual(missing_warnings, [])
        self.assertTrue(m_dst.is_file())

        missing_mounted[0] = True
        changes_m.recover(wait=True)
        self.assertTrue(m_src.is_file())
        self.assertFalse(m_dst.exists())
        self.assertEqual(changes_m.list_rows(), [])

        # (b) Slow drive does not block startup or recovery of fast volumes.
        slow_entered = threading.Event()
        release_slow = threading.Event()

        def volume_slow_fast(path: Path) -> str:
            if str(path).startswith(str(slow_dir)):
                slow_entered.set()
                release_slow.wait(timeout=5.0)
                return "vol-slow"
            return "vol-fast"

        changes_sf, db_sf = _isolated_changes(root, volume_id_of=volume_slow_fast)
        self.addCleanup(db_sf.close_all_connections)

        s_src, s_dst = slow_dir / "s1.txt", slow_dir / "s2.txt"
        s_dst.write_bytes(b"slow-data")
        s_stamp = stamp_file(s_dst)
        _insert_crashed_row(
            changes_sf,
            folder=slow_dir,
            direction="undo",
            change_id="slow-row",
            volumes={str(slow_dir): "vol-slow"},
            initial={str(s_src): s_stamp, str(s_dst): FileStamp(exists=False)},
            steps=[
                {
                    "seq": 0,
                    "kind": "move",
                    "status": "done",
                    "source": str(s_src),
                    "target": str(s_dst),
                    "after_target": s_stamp.to_dict(),
                }
            ],
        )

        f_src, f_dst = fast_dir / "f1.txt", fast_dir / "f2.txt"
        f_dst.write_bytes(b"fast-data")
        f_stamp = stamp_file(f_dst)
        _insert_crashed_row(
            changes_sf,
            folder=fast_dir,
            direction="undo",
            change_id="fast-row",
            volumes={str(fast_dir): "vol-fast"},
            initial={str(f_src): f_stamp, str(f_dst): FileStamp(exists=False)},
            steps=[
                {
                    "seq": 0,
                    "kind": "move",
                    "status": "done",
                    "source": str(f_src),
                    "target": str(f_dst),
                    "after_target": f_stamp.to_dict(),
                }
            ],
        )

        started = time.perf_counter()
        threads = changes_sf.recover(wait=False)
        startup_elapsed = time.perf_counter() - started
        self.assertLess(startup_elapsed, 0.5)
        self.assertEqual(len(threads), 2)
        self.assertTrue(slow_entered.wait(timeout=2.0))

        # Fast volume finishes while slow volume is still blocked!
        deadline = time.perf_counter() + 2.0
        while not f_src.is_file() and time.perf_counter() < deadline:
            time.sleep(0.01)
        self.assertTrue(f_src.is_file())
        self.assertFalse(f_dst.exists())
        self.assertTrue(s_dst.is_file())

        release_slow.set()
        for thread in threads:
            thread.join(timeout=2.0)
        self.assertTrue(s_src.is_file())
        self.assertEqual(changes_sf.list_rows(), [])

        # (c) Another drive mounted under the same letter refuses recovery and notifies once.
        swap_warnings: list[str] = []
        changes_sw, db_sw = _isolated_changes(
            root,
            volume_id_of=lambda _p: "win32:E:\\:BBBB2222",
            on_warning=swap_warnings.append,
        )
        self.addCleanup(db_sw.close_all_connections)
        sw_src, sw_dst = swapped_dir / "doc.txt", swapped_dir / "moved.txt"
        sw_dst.write_bytes(b"different-usb-file")
        sw_stamp = stamp_file(sw_dst)
        _insert_crashed_row(
            changes_sw,
            folder=swapped_dir,
            direction="undo",
            volumes={str(swapped_dir): "win32:E:\\:AAAA1111"},
            initial={str(sw_src): sw_stamp, str(sw_dst): FileStamp(exists=False)},
            steps=[
                {
                    "seq": 0,
                    "kind": "move",
                    "status": "done",
                    "source": str(sw_src),
                    "target": str(sw_dst),
                    "after_target": sw_stamp.to_dict(),
                }
            ],
        )
        changes_sw.recover(wait=True)
        self.assertTrue(sw_dst.is_file())
        self.assertFalse(sw_src.exists())
        self.assertEqual(len(swap_warnings), 1)
        self.assertIn("different drive", swap_warnings[0])

    def test_4_lost_database_repairs_folder_from_disk_marks_alone(self) -> None:
        raw = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(raw).resolve()
        dataset = root / "dataset"
        dataset.mkdir()

        # Disk marks left after a crash with NO database row at all:
        # 1) .edit.json already names .edit-tmp (cut-off edit publish)
        media = write_image(dataset, "photo.png", width=16, height=16, color=(200, 10, 10))
        backup_path_for(media).write_bytes(media.read_bytes())
        temp = temp_path_for(media)
        Image.new("RGB", (16, 16), (10, 200, 10)).save(temp, format="PNG")
        st = temp.stat()
        edit_spec_path(media).write_text(
            json.dumps(
                {
                    "spec": ImageEditSpec(mirror_h=True).model_dump(),
                    "published": {"size": st.st_size, "modified_us": st.st_mtime_ns // 1000},
                }
            ),
            encoding="utf-8",
        )
        expected_edited = temp.read_bytes()

        # 2) orphan stale file (put_back), stray .write-*.tmp (discard), transfer backup (keep)
        orphan_stale = dataset / "lost.png.edit-stale"
        orphan_stale.write_bytes(b"restored-from-stale")
        write_tmp = dataset / ".write-orphan.tmp"
        write_tmp.write_bytes(b"partial")
        transfer_bak = dataset / ".transfer-backup-precious"
        transfer_bak.write_bytes(b"only-copy")

        # Brand-new empty DB (simulating a completely lost database).
        changes, db = _isolated_changes(root / "fresh_db")
        self.addCleanup(db.close_all_connections)

        outcome = changes.sweep(dataset)

        self.assertEqual(media.read_bytes(), expected_edited)
        self.assertEqual(outcome.finished_publishes, [media])
        self.assertFalse(temp.exists())
        self.assertEqual((dataset / "lost.png").read_bytes(), b"restored-from-stale")
        self.assertFalse(write_tmp.exists())
        self.assertTrue(transfer_bak.is_file())
        self.assertIn(transfer_bak, outcome.kept)

    def test_5_reused_name_renumbering_stopped_at_every_step_recovers_completely(self) -> None:
        # Both cyclic 2-pass renumbering (a->b->c->a via hops) AND direct reused-name chain
        # (c->d, b->c, a->b where b and c are used twice), stopped at EVERY step and BOTH
        # mark states ("done" vs "started" where the last SQLite mark was lost).
        scenarios: list[tuple[str, dict[str, bytes], list[tuple[str, str]]]] = [
            (
                "cyclic_two_pass",
                {"a.png": b"AAA", "b.png": b"BBB", "c.png": b"CCC"},
                [
                    ("a.png", ".hop_0.png"),
                    ("b.png", ".hop_1.png"),
                    ("c.png", ".hop_2.png"),
                    (".hop_0.png", "b.png"),
                    (".hop_1.png", "c.png"),
                    (".hop_2.png", "a.png"),
                ],
            ),
            (
                "direct_reused_chain",
                {"a.png": b"AAA", "b.png": b"BBB", "c.png": b"CCC"},
                [
                    ("c.png", "d.png"),
                    ("b.png", "c.png"),
                    ("a.png", "b.png"),
                ],
            ),
        ]

        for label, originals, moves in scenarios:
            for cut_after in range(1, len(moves) + 1):
                for last_mark_missing in (False, True):
                    with self.subTest(
                        scenario=label,
                        cut_after=cut_after,
                        last_mark_missing=last_mark_missing,
                    ):
                        raw = self.enterContext(tempfile.TemporaryDirectory())
                        root = Path(raw).resolve()
                        dataset = root / "dataset"
                        dataset.mkdir()
                        changes, db = _isolated_changes(root)
                        self.addCleanup(db.close_all_connections)

                        for name, body in originals.items():
                            (dataset / name).write_bytes(body)

                        # Snapshot initial state of every touched path before any move.
                        touched = {dataset / name for pair in moves for name in pair}
                        initial = {str(p): stamp_file(p) for p in touched}

                        steps: list[dict[str, object]] = []
                        for idx, (src_name, dst_name) in enumerate(moves[:cut_after]):
                            src_path = dataset / src_name
                            dst_path = dataset / dst_name
                            os.replace(src_path, dst_path)
                            is_last = idx == cut_after - 1
                            status = "started" if (is_last and last_mark_missing) else "done"
                            steps.append(
                                {
                                    "seq": idx,
                                    "kind": "move",
                                    "status": status,
                                    "source": str(src_path),
                                    "target": str(dst_path),
                                    "cross_volume": False,
                                    "after_target": None
                                    if status == "started"
                                    else stamp_file(dst_path).to_dict(),
                                }
                            )

                        _insert_crashed_row(
                            changes,
                            folder=dataset,
                            direction="undo",
                            initial=initial,
                            steps=steps,
                        )

                        changes.recover(wait=True)

                        present = {p.name: p.read_bytes() for p in dataset.iterdir() if p.is_file()}
                        self.assertEqual(present, originals)
                        self.assertEqual(changes.list_rows(), [])

    def test_6_cross_drive_move_by_content_and_two_second_rounding_drive(self) -> None:
        raw = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(raw).resolve()
        src_dir = root / "drive_a"
        dst_dir = root / "drive_b"
        src_dir.mkdir()
        dst_dir.mkdir()

        def two_volumes(path: Path) -> str:
            return "vol-B" if str(path).startswith(str(dst_dir)) else "vol-A"

        warnings: list[str] = []
        changes, db = _isolated_changes(root, volume_id_of=two_volumes, on_warning=warnings.append)
        self.addCleanup(db.close_all_connections)

        # (a) Cross-drive half-step: copy landed with a totally different mtime before unlink.
        src = src_dir / "clip.png"
        dst = dst_dir / "clip.png"
        src.write_bytes(b"cross-drive-content-12345")
        src_stamp = stamp_file(src, force_hash=True)
        dst.write_bytes(b"cross-drive-content-12345")
        # Shift destination mtime by 1 hour to prove mtime is ignored on cross-drive moves.
        os.utime(dst, ns=(1_600_000_000_000_000_000, 1_600_000_000_000_000_000))

        _insert_crashed_row(
            changes,
            folder=src_dir,
            direction="undo",
            change_id="cross-half",
            volumes={str(src_dir): "vol-A", str(dst_dir): "vol-B"},
            initial={str(src): src_stamp, str(dst): FileStamp(exists=False)},
            steps=[
                {
                    "seq": 0,
                    "kind": "move",
                    "status": "started",
                    "source": str(src),
                    "target": str(dst),
                    "cross_volume": True,
                    "before_source": src_stamp.to_dict(),
                    "after_target": None,
                }
            ],
        )
        changes.recover(wait=True)
        self.assertTrue(src.is_file())
        self.assertFalse(dst.exists())
        self.assertEqual(warnings, [])

        # (b) Cross-drive completed move with different mtime rolls back cleanly.
        os.replace(src, dst)
        os.utime(dst, ns=(1_600_003_600_000_000_000, 1_600_003_600_000_000_000))
        _insert_crashed_row(
            changes,
            folder=src_dir,
            direction="undo",
            change_id="cross-full",
            volumes={str(src_dir): "vol-A", str(dst_dir): "vol-B"},
            initial={str(src): src_stamp, str(dst): FileStamp(exists=False)},
            steps=[
                {
                    "seq": 0,
                    "kind": "move",
                    "status": "started",
                    "source": str(src),
                    "target": str(dst),
                    "cross_volume": True,
                    "before_source": src_stamp.to_dict(),
                    "after_target": None,
                }
            ],
        )
        changes.recover(wait=True)
        self.assertTrue(src.is_file())
        self.assertEqual(src.read_bytes(), b"cross-drive-content-12345")
        self.assertFalse(dst.exists())

        # (c) Two-second timestamp rounding drive (FAT32): 1.75s mtime drift still matches.
        fat_file = src_dir / "fat32.png"
        fat_file.write_bytes(b"fat32-image-bytes")
        os.utime(fat_file, ns=(1_700_000_001_750_000_000, 1_700_000_001_750_000_000))
        recorded = stamp_file(fat_file)
        os.utime(fat_file, ns=(1_700_000_000_000_000_000, 1_700_000_000_000_000_000))
        rounded = stamp_file(fat_file)
        self.assertTrue(stamps_match(rounded, recorded, cross_volume=False))

        # Same-length different content within 2s is still rejected.
        fat_file.write_bytes(b"FAT32-CHANGED-BYT")
        os.utime(fat_file, ns=(1_700_000_000_000_000_000, 1_700_000_000_000_000_000))
        self.assertFalse(stamps_match(stamp_file(fat_file), recorded, cross_volume=False))

    def test_7_begin_settles_open_rows_before_starting_new_change(self) -> None:
        raw = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(raw).resolve()
        dataset = root / "dataset"
        dataset.mkdir()
        changes, db = _isolated_changes(root)
        self.addCleanup(db.close_all_connections)

        media = write_image(dataset, "photo.png", width=16, height=16, color=(200, 0, 0))
        original_bytes = media.read_bytes()
        backup = backup_path_for(media)
        shutil.copy2(media, backup)
        stray_tmp = temp_path_for(media)
        stray_tmp.write_bytes(b"incomplete-render")

        _insert_crashed_row(
            changes,
            folder=dataset,
            direction="replace",
            change_id="prior-crash",
            initial={str(media): stamp_file(media), str(backup): FileStamp(exists=False)},
            steps=[
                {
                    "seq": 0,
                    "kind": "create",
                    "status": "done",
                    "target": str(backup),
                    "staged": str(dataset / "photo.png.bak-tmp"),
                    "rollback_remove": True,
                    "after_target": stamp_file(backup).to_dict(),
                }
            ],
        )

        # Starting a new change on this folder settles the open row BEFORE yielding!
        with changes.begin([media], "render", direction="replace") as change:
            self.assertFalse(backup.exists())
            self.assertFalse(stray_tmp.exists())
            self.assertEqual(media.read_bytes(), original_bytes)
            open_ids = [r["id"] for r in changes.list_rows(status="open")]
            self.assertEqual(open_ids, [change.id])

        self.assertEqual(changes.list_rows(), [])

    def test_8_old_version_running_in_between_and_opening_folder_afterwards(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png", width=24, height=16, color=(255, 0, 0))
            original_bytes = media.read_bytes()

            test_ctx = get_test_context()
            # 1. New version edits photo.png through Changes.
            apply_image_edit(media, ImageEditSpec(rotate=90), changes=test_ctx.changes)
            self.assertTrue(backup_path_for(media).is_file())
            self.assertEqual(read_image_edit_spec(media), ImageEditSpec(rotate=90))

            # 2. Old version runs in between (no file_changes rows) and edits again.
            Image.new("RGB", (24, 16), (0, 0, 255)).save(media, format="PNG")
            old_stat = media.stat()
            edit_spec_path(media).write_text(
                json.dumps(
                    {
                        "spec": ImageEditSpec(mirror_h=True).model_dump(),
                        "published": {
                            "size": old_stat.st_size,
                            "modified_us": old_stat.st_mtime_ns // 1000,
                        },
                    }
                ),
                encoding="utf-8",
            )

            # 3. Opening the folder in the new version sees the old version's edit intact.
            listing = FolderResponse.model_validate_json(
                build_folder_response_json(
                    root,
                    db=test_ctx.db,
                    changes=test_ctx.changes,
                    snapshots=test_ctx.snapshots,
                    remember_last=False,
                )
            )
            self.assertEqual(len(listing.items), 1)
            self.assertTrue(listing.items[0].edit.has_backup)
            self.assertEqual(read_image_edit_spec(media), ImageEditSpec(mirror_h=True))

            # 4. Old version crashes right after writing .edit.json (disk mark only, no DB row).
            temp = temp_path_for(media)
            Image.new("RGB", (24, 16), (0, 255, 0)).save(temp, format="PNG")
            st = temp.stat()
            edit_spec_path(media).write_text(
                json.dumps(
                    {
                        "spec": ImageEditSpec(mirror_v=True).model_dump(),
                        "published": {"size": st.st_size, "modified_us": st.st_mtime_ns // 1000},
                    }
                ),
                encoding="utf-8",
            )

            # New version finishes the cut-off publish instead of adopting it as external!
            reverted = revert_image_edit(media, changes=test_ctx.changes)
            self.assertFalse(reverted.replaced_externally)
            self.assertFalse(reverted.has_backup)
            self.assertEqual(media.read_bytes(), original_bytes)
            self.assertFalse(temp.exists())
            self.assertFalse(backup_path_for(media).exists())
            self.assertFalse(edit_spec_path(media).exists())

    def test_app_context_wires_changes_table_and_warning_notification(self) -> None:
        raw = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(raw).resolve()
        dataset = root / "dataset"
        dataset.mkdir()
        ctx = create_context(db_path=root / "app.db")
        self.addCleanup(ctx.db.close_all_connections)
        ctx.init_storage()

        ctx.notifications.clear()
        photo = dataset / "photo.png"
        backup = dataset / "photo.png.bak"
        photo.write_bytes(b"v1")
        initial_photo = stamp_file(photo)
        backup.write_bytes(b"v1")
        _insert_crashed_row(
            ctx.changes,
            folder=dataset,
            direction="replace",
            initial={str(photo): initial_photo, str(backup): FileStamp(exists=False)},
            steps=[
                {
                    "seq": 0,
                    "kind": "create",
                    "status": "done",
                    "target": str(backup),
                    "rollback_remove": True,
                    "after_target": stamp_file(backup).to_dict(),
                }
            ],
        )
        photo.write_bytes(b"external-change")

        ctx.changes.recover(wait=True)

        notes = ctx.notifications.list_all()
        self.assertEqual(len(notes), 1)
        self.assertEqual(notes[0].variant, "warning")
        self.assertEqual(notes[0].source, "job")
        self.assertIsNone(notes[0].job_id)
        self.assertIn("dataset", notes[0].message)

    def test_concurrent_settle_sweep_and_sibling_begin_preserve_live_edit_backup(self) -> None:
        raw = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(raw).resolve()
        dataset = root / "dataset"
        dataset.mkdir()
        ctx = create_context(db_path=root / "concurrent.db")
        self.addCleanup(ctx.db.close_all_connections)
        ctx.init_storage()

        photo_a = write_image(dataset, "a.png", width=24, height=16, color=(200, 10, 10))
        photo_b = write_image(dataset, "b.png", width=24, height=16, color=(10, 10, 200))
        orig_a = photo_a.read_bytes()
        orig_b = photo_b.read_bytes()

        entered_render = threading.Event()
        release_render = threading.Event()
        from dataforge.modules.editing.image import render_image_edit as real_render

        def paused_render(img, spec):
            if spec.mirror_h and not entered_render.is_set():
                entered_render.set()
                release_render.wait(timeout=5.0)
            return real_render(img, spec)

        errors: list[BaseException] = []

        def run_edit_a() -> None:
            try:
                apply_image_edit(photo_a, ImageEditSpec(mirror_h=True), changes=ctx.changes)
            except BaseException as exc:
                errors.append(exc)

        with patch("dataforge.modules.editing.image.render_image_edit", paused_render):
            t1 = threading.Thread(target=run_edit_a)
            t1.start()
            self.assertTrue(entered_render.wait(timeout=5.0))

            # Thread 1 now holds an open row with a newly created `.bak` (rollback_remove=True).
            self.assertTrue(backup_path_for(photo_a).is_file())
            self.assertEqual(len(ctx.changes.list_rows(status="open")), 1)

            # Concurrent folder open, sweep, AND sibling edit must NEVER destroy photo_a.bak!
            build_folder_response_json(
                dataset,
                db=ctx.db,
                changes=ctx.changes,
                snapshots=ctx.snapshots,
                remember_last=False,
            )
            ctx.changes.sweep(dataset)
            apply_image_edit(photo_b, ImageEditSpec(mirror_v=True), changes=ctx.changes)

            self.assertTrue(backup_path_for(photo_a).is_file())
            self.assertEqual(backup_path_for(photo_a).read_bytes(), orig_a)

            release_render.set()
            t1.join(timeout=5.0)

        self.assertEqual(errors, [])
        self.assertTrue(backup_path_for(photo_a).is_file())
        self.assertEqual(backup_path_for(photo_a).read_bytes(), orig_a)
        self.assertTrue(backup_path_for(photo_b).is_file())
        self.assertEqual(backup_path_for(photo_b).read_bytes(), orig_b)
        self.assertEqual(ctx.changes.list_rows(), [])

    def test_concurrent_recover_and_settle_folder_serialize_without_false_warning(self) -> None:
        raw = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(raw).resolve()
        dataset = root / "dataset"
        dataset.mkdir()
        warnings: list[str] = []
        changes, db = _isolated_changes(root, on_warning=warnings.append)
        self.addCleanup(db.close_all_connections)

        src = dataset / "orig.txt"
        dst = dataset / "moved.txt"
        dst.write_bytes(b"serialize-me")
        dst_stamp = stamp_file(dst)
        _insert_crashed_row(
            changes,
            folder=dataset,
            direction="undo",
            initial={str(src): dst_stamp, str(dst): FileStamp(exists=False)},
            steps=[
                {
                    "seq": 0,
                    "kind": "move",
                    "status": "done",
                    "source": str(src),
                    "target": str(dst),
                    "after_target": dst_stamp.to_dict(),
                }
            ],
        )

        move_started = threading.Event()
        release_move = threading.Event()

        def slow_move(s: Path, d: Path, *, overwrite: bool) -> None:
            move_started.set()
            release_move.wait(timeout=5.0)
            _move_file_raw(s, d, overwrite=overwrite)

        settle_finished = threading.Event()

        def run_settle() -> None:
            changes.settle_folder(dataset)
            settle_finished.set()

        with patch("dataforge.assets.changes._move_file_raw", side_effect=slow_move):
            threads = changes.recover(wait=False)
            self.assertTrue(move_started.wait(timeout=2.0))

            t_settle = threading.Thread(target=run_settle)
            t_settle.start()
            # settle_folder must wait on the folder lock rather than racing recovery.
            self.assertFalse(settle_finished.wait(timeout=0.08))

            release_move.set()
            for thread in threads:
                thread.join(timeout=2.0)
            t_settle.join(timeout=2.0)

        self.assertTrue(src.is_file())
        self.assertEqual(src.read_bytes(), b"serialize-me")
        self.assertFalse(dst.exists())
        self.assertEqual(warnings, [])
        self.assertEqual(changes.list_rows(), [])

    def test_post_replace_permission_error_keeps_row_open_and_recovery_finishes_revert(
        self,
    ) -> None:
        raw = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(raw).resolve()
        dataset = root / "dataset"
        dataset.mkdir()
        ctx = create_context(db_path=root / "revert_err.db")
        self.addCleanup(ctx.db.close_all_connections)
        ctx.init_storage()

        media = write_image(dataset, "photo.png", width=24, height=16, color=(200, 10, 10))
        original_bytes = media.read_bytes()

        apply_image_edit(media, ImageEditSpec(rotate=90), changes=ctx.changes)
        backup = backup_path_for(media)
        spec = edit_spec_path(media)
        self.assertTrue(backup.is_file())
        self.assertTrue(spec.is_file())

        orig_unlink = Path.unlink

        def fail_backup_unlink(path_obj: Path, *args, **kwargs):
            if path_obj.resolve(strict=False) == backup.resolve(strict=False):
                raise PermissionError("backup temporarily locked")
            return orig_unlink(path_obj, *args, **kwargs)

        with (
            patch("dataforge.platform.files.write.LOCKED_RETRY_DELAYS", ()),
            patch.object(Path, "unlink", fail_backup_unlink),
            self.assertRaises(PermissionError),
        ):
            revert_image_edit(media, changes=ctx.changes)

        # Live file was already reverted; row MUST stay open so recovery finishes cleanup!
        self.assertEqual(media.read_bytes(), original_bytes)
        self.assertTrue(backup.is_file())
        self.assertTrue(spec.is_file())
        self.assertEqual(len(ctx.changes.list_rows(status="open")), 1)

        # Once the lock clears, settle_folder finishes removing .bak and .edit.json.
        settled = ctx.changes.settle_folder(dataset)
        self.assertEqual(settled, 1)
        self.assertEqual(media.read_bytes(), original_bytes)
        self.assertFalse(backup.exists())
        self.assertFalse(spec.exists())
        self.assertEqual(ctx.changes.list_rows(), [])

    def test_move_registers_destination_folder_and_volume_not_passed_to_begin(self) -> None:
        raw = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(raw).resolve()
        src_dir = root / "src"
        dst_dir = root / "dst"
        src_dir.mkdir()
        dst_dir.mkdir()

        def two_volumes(path: Path) -> str:
            return "vol-DST" if str(path).startswith(str(dst_dir)) else "vol-SRC"

        changes, db = _isolated_changes(root, volume_id_of=two_volumes)
        self.addCleanup(db.close_all_connections)

        src = src_dir / "item.txt"
        dst = dst_dir / "item.txt"
        src.write_bytes(b"move-me")

        with self.assertRaises(RuntimeError):
            with changes.begin([src], "move", direction="undo") as change:
                change.move(src, dst)
                # Crash/exception after moving into dst_dir (which was NOT passed to begin!).
                raise RuntimeError("boom after move")

        # Row stayed open AND recorded dst_dir + vol-DST, so settle_folder(dst_dir) finds it!
        rows = changes.list_rows(status="open")
        self.assertEqual(len(rows), 1)
        payload = json.loads(rows[0]["payload"])
        self.assertIn(str(dst_dir), payload["folders"])
        self.assertEqual(payload["volumes"][str(dst_dir)], "vol-DST")

        settled = changes.settle_folder(dst_dir)
        self.assertEqual(settled, 1)
        self.assertTrue(src.is_file())
        self.assertEqual(src.read_bytes(), b"move-me")
        self.assertFalse(dst.exists())
        self.assertEqual(changes.list_rows(), [])

    def test_os_volume_id_returns_stable_identifier_for_existing_folder(self) -> None:
        with TempMediaFolder() as root:
            vol_a = os_volume_id(root)
            vol_b = os_volume_id(root / "not-yet-created" / "file.png")
            self.assertIsNotNone(vol_a)
            self.assertEqual(vol_a, vol_b)

    def test_move_without_overwrite_unlinks_source_on_posix_and_recovers(self) -> None:
        raw = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(raw).resolve()
        src_dir = root / "src"
        dst_dir = root / "dst"
        src_dir.mkdir()
        dst_dir.mkdir()

        changes, db = _isolated_changes(root, volume_id_of=lambda _p: "vol-1")
        self.addCleanup(db.close_all_connections)

        src = src_dir / "item.txt"
        dst = dst_dir / "item.txt"
        src.write_bytes(b"posix-move-body")

        def _posix_link_clone(source: Path, target: Path) -> None:
            # Simulates POSIX os.link (identical content + mtime_ns, leaving source on disk)
            # without requiring Windows hardlink privileges inside restricted sandboxes.
            stat = source.stat()
            shutil.copy2(source, target)
            os.utime(target, ns=(stat.st_atime_ns, stat.st_mtime_ns))

        def posix_link_publish(source: Path, target: Path) -> bool:
            if target.exists():
                return False
            _posix_link_clone(source, target)
            return True

        with (
            patch("dataforge.assets.changes.publish_new_file", side_effect=posix_link_publish),
            patch("dataforge.assets.changes.os.name", "posix"),
        ):
            with self.assertRaises(RuntimeError):
                with changes.begin([src], "move", direction="undo") as change:
                    change.move(src, dst, overwrite=False)
                    # Source must already be unlinked on POSIX right after move completes.
                    self.assertFalse(src.exists())
                    self.assertTrue(dst.is_file())
                    raise RuntimeError("boom after posix move")

        # Recovery recognizes k=1 (src absent, dst present) and restores src cleanly.
        settled = changes.settle_folder(dst_dir)
        self.assertEqual(settled, 1)
        self.assertTrue(src.is_file())
        self.assertEqual(src.read_bytes(), b"posix-move-body")
        self.assertFalse(dst.exists())
        self.assertEqual(changes.list_rows(), [])

    def test_same_volume_half_move_crash_recovers_by_unlinking_destination(self) -> None:
        raw = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(raw).resolve()
        dataset = root / "dataset"
        dataset.mkdir()

        changes, db = _isolated_changes(root, volume_id_of=lambda _p: "vol-1")
        self.addCleanup(db.close_all_connections)

        src = dataset / "old.txt"
        dst = dataset / "new.txt"
        src.write_bytes(b"half-linked")

        def crash_after_link(source: Path, target: Path) -> bool:
            stat = source.stat()
            shutil.copy2(source, target)
            os.utime(target, ns=(stat.st_atime_ns, stat.st_mtime_ns))
            raise SystemExit("simulated crash between os.link and source.unlink")

        with (
            patch("dataforge.assets.changes.publish_new_file", side_effect=crash_after_link),
            patch("dataforge.assets.changes.os.name", "posix"),
        ):
            with self.assertRaises(SystemExit):
                with changes.begin([src], "move", direction="undo") as change:
                    change.move(src, dst, overwrite=False)

        # Both src and dst exist on disk with identical stamps while step status is "started".
        self.assertTrue(src.is_file())
        self.assertTrue(dst.is_file())
        rows = changes.list_rows(status="open")
        self.assertEqual(len(rows), 1)

        settled = changes.settle_folder(dataset)
        self.assertEqual(settled, 1)
        self.assertTrue(src.is_file())
        self.assertEqual(src.read_bytes(), b"half-linked")
        self.assertFalse(dst.exists())
        self.assertEqual(changes.list_rows(), [])

    def test_create_crash_with_surviving_posix_hardlink_temp_recovers_and_rejects_tampering(
        self,
    ) -> None:
        raw = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(raw).resolve()
        dataset = root / "dataset"
        dataset.mkdir()

        warnings: list[str] = []
        changes, db = _isolated_changes(
            root, volume_id_of=lambda _p: "vol-1", on_warning=warnings.append
        )
        self.addCleanup(db.close_all_connections)

        media = dataset / "photo.png"
        backup = dataset / "photo.png.bak"
        pending = dataset / "photo.png.bak-tmp"
        media.write_bytes(b"original-image")
        pending.write_bytes(b"original-image")

        # Normal POSIX create unlinks the hard-linked temp before returning.
        normal_backup = dataset / "normal.png.bak"
        normal_pending = dataset / "normal.png.bak-tmp"
        normal_pending.write_bytes(b"original-image")

        def posix_link_publish(staged: Path, target: Path) -> bool:
            if target.exists():
                return False
            stat = staged.stat()
            shutil.copy2(staged, target)
            os.utime(target, ns=(stat.st_atime_ns, stat.st_mtime_ns))
            return True

        with (
            patch("dataforge.assets.changes.publish_new_file", side_effect=posix_link_publish),
            patch("dataforge.assets.changes.os.name", "posix"),
        ):
            with changes.begin([media], "edit", direction="replace") as change:
                change.create(normal_backup, normal_pending, rollback_on_abort=True)
                self.assertTrue(normal_backup.is_file())
                self.assertFalse(normal_pending.exists())
        normal_backup.unlink()

        def crash_after_link(staged: Path, target: Path) -> bool:
            stat = staged.stat()
            shutil.copy2(staged, target)
            os.utime(target, ns=(stat.st_atime_ns, stat.st_mtime_ns))
            raise SystemExit("simulated crash right after POSIX os.link")

        with (
            patch("dataforge.assets.changes.publish_new_file", side_effect=crash_after_link),
            patch("dataforge.assets.changes.os.name", "posix"),
        ):
            with self.assertRaises(SystemExit):
                with changes.begin([media], "edit", direction="replace") as change:
                    change.create(backup, pending, rollback_on_abort=True)

        # Both backup and pending survive on disk with staged_stamp.
        self.assertTrue(backup.is_file())
        self.assertTrue(pending.is_file())

        settled = changes.settle_folder(dataset)
        self.assertEqual(settled, 1)
        self.assertFalse(backup.exists())
        self.assertFalse(pending.exists())
        self.assertEqual(media.read_bytes(), b"original-image")
        self.assertEqual(changes.list_rows(), [])
        self.assertEqual(warnings, [])

        # If pending was externally tampered with after the crash, recovery refuses to touch it.
        pending.write_bytes(b"original-image")
        with (
            patch("dataforge.assets.changes.publish_new_file", side_effect=crash_after_link),
            patch("dataforge.assets.changes.os.name", "posix"),
        ):
            with self.assertRaises(SystemExit):
                with changes.begin([media], "edit", direction="replace") as change:
                    change.create(backup, pending, rollback_on_abort=True)

        # Break the hard link and overwrite pending with unexpected content.
        pending.unlink()
        pending.write_bytes(b"tampered-bytes!!")

        settled_tampered = changes.settle_folder(dataset)
        self.assertEqual(settled_tampered, 0)
        self.assertTrue(backup.is_file())
        self.assertTrue(pending.is_file())
        self.assertEqual(pending.read_bytes(), b"tampered-bytes!!")
        attention_rows = changes.list_rows(status="needs_attention")
        self.assertEqual(len(attention_rows), 1)
        self.assertEqual(len(warnings), 1)

    def test_sweep_repairs_interrupted_rename_journal_without_database_row(self) -> None:
        raw = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(raw).resolve()
        dataset = root / "dataset"
        dataset.mkdir()

        # Simulate an interrupted phase-2 batch rename with NO file_changes row in SQLite.
        orig_a = dataset / "alpha.png"
        orig_b = dataset / "beta.png"
        temp_a = dataset / f"{RENAME_TEMP_PREFIX}1.png"
        temp_b = dataset / f"{RENAME_TEMP_PREFIX}2.png"
        target_a = dataset / "shot_001.png"
        target_b = dataset / "shot_002.png"
        target_a.write_bytes(b"ALPHA")
        (dataset / "shot_001.txt").write_text("Alpha caption.", encoding="utf-8")
        temp_b.write_bytes(b"BETA")
        stray_tmp = dataset / ".write-orphan.tmp"
        stray_tmp.write_bytes(b"partial")

        write_rename_journal(
            dataset,
            [(orig_a, temp_a, target_a), (orig_b, temp_b, target_b)],
            phase=2,
        )

        changes, db = _isolated_changes(root / "fresh_db")
        self.addCleanup(db.close_all_connections)

        # While another thread holds a claim in Changes' own registry (not the global one),
        # sweep skips the journal without failing.
        held = threading.Event()
        release = threading.Event()

        def _hold_in_isolated_registry() -> None:
            with changes.claims.claim([target_a], "render"):
                held.set()
                release.wait(timeout=5.0)

        holder = threading.Thread(target=_hold_in_isolated_registry, daemon=True)
        holder.start()
        self.assertTrue(held.wait(timeout=5.0))
        try:
            changes.sweep(dataset)
            self.assertTrue((dataset / RENAME_JOURNAL_NAME).is_file())
        finally:
            release.set()
            holder.join(timeout=5.0)

        # Once idle, sweep restores all original names + sidecars and discards stray temps.
        changes.sweep(dataset)
        self.assertEqual(orig_a.read_bytes(), b"ALPHA")
        self.assertEqual((dataset / "alpha.txt").read_text(encoding="utf-8"), "Alpha caption.")
        self.assertEqual(orig_b.read_bytes(), b"BETA")
        self.assertFalse(target_a.exists())
        self.assertFalse(temp_b.exists())
        self.assertFalse((dataset / RENAME_JOURNAL_NAME).exists())
        self.assertFalse(stray_tmp.exists())

    def test_posix_no_hardlink_fallback_for_move_and_create(self) -> None:
        for err_no in (errno.EPERM, errno.EOPNOTSUPP):
            with self.subTest(errno=err_no):
                raw = self.enterContext(tempfile.TemporaryDirectory())
                root = Path(raw).resolve()
                dataset = root / "dataset"
                dataset.mkdir()
                changes, db = _isolated_changes(root, volume_id_of=lambda _p: "vol-exfat")
                self.addCleanup(db.close_all_connections)

                src = dataset / "src.txt"
                dst = dataset / "dst.txt"
                src.write_bytes(b"exfat-move-payload")
                os.utime(src, ns=(1_700_000_000_000_000_000, 1_700_000_000_000_000_000))
                expected_mtime = src.stat().st_mtime_ns

                no_links = OSError(err_no, "hard links unsupported")
                with (
                    patch("dataforge.assets.changes.publish_new_file", side_effect=no_links),
                    patch("dataforge.assets.changes.os.name", "posix"),
                ):
                    with changes.begin([src, dst], "move", direction="undo") as change:
                        change.move(src, dst, overwrite=False)
                    self.assertFalse(src.exists())
                    self.assertEqual(dst.read_bytes(), b"exfat-move-payload")
                    self.assertAlmostEqual(
                        dst.stat().st_mtime_ns / 1e9, expected_mtime / 1e9, places=2
                    )

                    # Existing destination must still raise FileExistsError without overwriting.
                    again = dataset / "again.txt"
                    again.write_bytes(b"do-not-clobber")
                    with self.assertRaises(FileExistsError):
                        with changes.begin([again, dst], "move", direction="undo") as change:
                            change.move(again, dst, overwrite=False)
                    self.assertEqual(dst.read_bytes(), b"exfat-move-payload")
                    self.assertTrue(again.is_file())

                    # FileChange.create also falls back to exclusive copy on EPERM/EOPNOTSUPP.
                    staged = dataset / ".staged.tmp"
                    created = dataset / "created.txt"
                    staged.write_bytes(b"exfat-create-payload")
                    with changes.begin([created], "import", direction="undo") as change:
                        change.create(created, staged)
                    self.assertEqual(created.read_bytes(), b"exfat-create-payload")
                    self.assertFalse(staged.exists())

    def test_copy_transfer_rollback_and_post_commit_cleanup_recovery(self) -> None:
        raw = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(raw).resolve()
        src_dir = root / "src"
        dst_dir = root / "dst"
        src_dir.mkdir()
        dst_dir.mkdir()
        changes, db = _isolated_changes(root, volume_id_of=lambda _p: "vol-1")
        self.addCleanup(db.close_all_connections)

        # (a) Copy undo removes copied files and empty created subdirectories.
        src = src_dir / "photo.png"
        src.write_bytes(b"photo-bytes")
        sub = dst_dir / "captions_backup"
        copied = sub / "photo.txt"
        src_bak = src_dir / "photo.txt"
        src_bak.write_bytes(b"caption-bytes")

        with self.assertRaises(SystemExit):
            with changes.begin(
                [src, dst_dir / "photo.png", copied], "move", direction="undo"
            ) as change:
                sub.mkdir()
                change.record_created_dir(sub)
                change.copy(src_bak, copied)
                raise SystemExit("crash after copy into new subdir")

        self.assertEqual(changes.settle_folder(dst_dir), 1)
        self.assertFalse(copied.exists())
        self.assertFalse(sub.exists())
        self.assertTrue(src_bak.is_file())

        # (b) Once a commit_point cleanup starts removing backups, recovery finishes forward.
        bak1 = dst_dir / ".transfer-backup-1"
        bak2 = dst_dir / ".transfer-backup-2"
        bak1.write_bytes(b"old-1")
        bak2.write_bytes(b"old-2")
        with self.assertRaises(SystemExit):
            with changes.begin([dst_dir / "photo.png"], "move", direction="undo") as change:
                change.plan_remove(bak1, bak2, commit_point=True)
                change.remove(bak1, commit_point=True)
                raise SystemExit("crash after removing first backup")

        self.assertFalse(bak1.exists())
        self.assertTrue(bak2.is_file())
        self.assertEqual(changes.settle_folder(dst_dir), 1)
        self.assertFalse(bak2.exists())
        self.assertEqual(changes.list_rows(), [])

    def test_restore_recovery_finishes_forward_and_rejects_foreign_files(self) -> None:
        raw = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(raw).resolve()
        dataset = root / "dataset"
        dataset.mkdir()
        ctx = create_context(db_path=root / "restore.db")
        self.addCleanup(ctx.db.close_all_connections)
        ctx.init_storage()

        media = dataset / "photo.png"
        caption = dataset / "photo.txt"
        foreign = dataset / "other.png"
        trashed: dict[str, bytes] = {
            os.path.normcase(str(media)): b"IMG",
            os.path.normcase(str(caption)): b"CAP",
            os.path.normcase(str(foreign)): b"FOREIGN",
        }
        returned_to_trash: list[str] = []

        def fake_restore(path: Path, **_kw) -> bool:
            key = os.path.normcase(str(path.resolve(strict=False)))
            body = trashed.pop(key, None)
            if body is None:
                return False
            path.write_bytes(body)
            return True

        def fake_delete(path: Path, **_kw) -> bool:
            key = os.path.normcase(str(path.resolve(strict=False)))
            trashed[key] = path.read_bytes()
            path.unlink()
            returned_to_trash.append(path.name)
            return True

        def crash_after_media(path: Path, **_kw) -> bool:
            ok = fake_restore(path)
            if path.name == "photo.png":
                raise SystemExit("crash right after primary media restored")
            return ok

        with (
            patch("dataforge.assets.changes.restore_from_trash", side_effect=crash_after_media),
            patch("dataforge.assets.changes.delete_path", side_effect=fake_delete),
        ):
            with self.assertRaises(SystemExit):
                restore_media_with_sidecars(media, [caption, foreign], changes=ctx.changes)

            # Primary media landed while companions stayed in trash and row stayed open.
            self.assertTrue(media.is_file())
            self.assertFalse(caption.exists())
            self.assertFalse(foreign.exists())
            self.assertEqual(len(ctx.changes.list_rows(status="open")), 1)

            # Recovery finishes restoring owned caption and returns foreign file to trash.
            with patch("dataforge.assets.changes.restore_from_trash", side_effect=fake_restore):
                ctx.changes.recover(wait=True)
            self.assertEqual(media.read_bytes(), b"IMG")
            self.assertEqual(caption.read_bytes(), b"CAP")
            self.assertFalse(foreign.exists())
            self.assertEqual(returned_to_trash, ["other.png"])
            self.assertEqual(ctx.changes.list_rows(), [])

    def test_single_rename_with_staged_candidate_and_case_only_crash_recovery(self) -> None:
        raw = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(raw).resolve()
        dataset = root / "dataset"
        dataset.mkdir()
        ctx = create_context(db_path=root / "rename_cand.db")
        self.addCleanup(ctx.db.close_all_connections)
        ctx.init_storage()

        media = write_image(dataset, "photo.jpg", width=16, height=16, color=(20, 40, 60))
        staging = dataset / STAGING_DIR_NAME
        staging.mkdir()
        candidate = write_image(staging, "photo.png", width=16, height=16, color=(60, 40, 20))
        write_candidate_sidecar(
            candidate,
            ComfyCandidateSidecar(source_name="photo.jpg", preset="upscale", created_at="now"),
            changes=ctx.changes,
        )

        # Crash mid-rename right before repointing: rolls back cleanly with original source.
        with (
            patch.object(
                ctx.companions,
                "repoint_updates",
                side_effect=SystemExit("crash before repoint"),
            ),
            self.assertRaises(SystemExit),
        ):
            rename_media_file(media, "sunset", changes=ctx.changes)

        self.assertEqual(ctx.changes.settle_folder(dataset), 1)
        self.assertTrue(media.is_file())
        self.assertFalse((dataset / "sunset.jpg").exists())
        rec = read_candidate_sidecar(candidate)
        assert rec is not None
        self.assertEqual(rec.source_name, "photo.jpg")

        # Normal rename repoints the candidate cleanly and closes the row.
        rename_media_file(media, "sunset", changes=ctx.changes)
        self.assertTrue((dataset / "sunset.jpg").is_file())
        rec_after = read_candidate_sidecar(staging / "sunset.png")
        assert rec_after is not None
        self.assertEqual(rec_after.source_name, "sunset.jpg")
        self.assertEqual(ctx.changes.list_rows(), [])

        # Case-only rename does not mutate .comfy.json on the intermediate hop.
        if (dataset / "SUNSET.jpg").exists():
            rename_media_file(dataset / "sunset.jpg", "Sunset", changes=ctx.changes)
            rec_case = read_candidate_sidecar(staging / "Sunset.png")
            assert rec_case is not None
            self.assertEqual(rec_case.source_name, "Sunset.jpg")
            self.assertEqual(ctx.changes.list_rows(), [])

    def test_case_only_rename_crash_mid_hop2_rolls_back_cleanly(self) -> None:
        raw = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(raw).resolve()
        dataset = root / "dataset"
        dataset.mkdir()
        warnings: list[str] = []
        changes, db = _isolated_changes(
            root, volume_id_of=lambda _p: "vol-1", on_warning=warnings.append
        )
        self.addCleanup(db.close_all_connections)

        media = write_image(dataset, "sunset.jpg", width=16, height=16, color=(10, 20, 30))
        caption = dataset / "sunset.txt"
        caption.write_text("Golden hour.", encoding="utf-8")
        media_bytes = media.read_bytes()

        if (dataset / "SUNSET.jpg").exists():
            # Native case-insensitive path: drive real rename_media_file() through
            # _rename_by_case_only and crash right after Sunset.jpg lands, before Sunset.txt.
            ctx = create_context(db_path=root / "case_only.db")
            self.addCleanup(ctx.db.close_all_connections)
            ctx.init_storage()
            from dataforge.assets.changes import FileChange

            real_move = FileChange.move

            def crash_before_hop2_txt(self_change, source, target, **kwargs):
                if Path(target).name == "Sunset.txt":
                    raise SystemExit("crash mid-hop2 before sidecar moves")
                return real_move(self_change, source, target, **kwargs)

            with (
                patch.object(FileChange, "move", crash_before_hop2_txt),
                self.assertRaises(SystemExit),
            ):
                rename_media_file(media, "Sunset", changes=ctx.changes)

            # Disk is half-renamed: Sunset.jpg landed while caption is still at hop name.
            self.assertIn("Sunset.jpg", os.listdir(dataset))
            self.assertIn(f"{RENAME_TEMP_PREFIX}sunset.txt", os.listdir(dataset))
            self.assertEqual(len(ctx.changes.list_rows(status="open")), 1)

            self.assertEqual(ctx.changes.settle_folder(dataset), 1)
            self.assertEqual(ctx.changes.list_rows(), [])
            self.assertEqual(sorted(os.listdir(dataset)), ["sunset.jpg", "sunset.txt"])
            self.assertEqual((dataset / "sunset.jpg").read_bytes(), media_bytes)
            self.assertEqual((dataset / "sunset.txt").read_text(encoding="utf-8"), "Golden hour.")
        else:
            # Case-sensitive POSIX: exercise the same normalized slot merging via _norm_key.
            hop_jpg = dataset / f"{RENAME_TEMP_PREFIX}sunset.jpg"
            hop_txt = dataset / f"{RENAME_TEMP_PREFIX}sunset.txt"
            target_jpg = dataset / "Sunset.jpg"
            with (
                patch("dataforge.assets.changes.os.path.normcase", side_effect=str.lower),
                self.assertRaises(SystemExit),
            ):
                with changes.begin(
                    [media, caption, target_jpg], "rename", direction="undo"
                ) as change:
                    change.move(media, hop_jpg, overwrite=False)
                    change.move(caption, hop_txt, overwrite=False)
                    change.move(hop_jpg, target_jpg, overwrite=False)
                    raise SystemExit("crash mid-hop2 before sidecar moves")

            with patch("dataforge.assets.changes.os.path.normcase", side_effect=str.lower):
                self.assertEqual(changes.settle_folder(dataset), 1)
            self.assertEqual(warnings, [])
            self.assertEqual(changes.list_rows(), [])
            self.assertEqual(sorted(os.listdir(dataset)), ["sunset.jpg", "sunset.txt"])

    def test_post_commit_planned_writes_replay_forward_in_undo_recovery(self) -> None:
        raw = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(raw).resolve()
        dataset = root / "dataset"
        dataset.mkdir()
        warnings: list[str] = []
        changes, db = _isolated_changes(
            root, volume_id_of=lambda _p: "vol-1", on_warning=warnings.append
        )
        self.addCleanup(db.close_all_connections)

        src = dataset / "photo.jpg"
        dst = dataset / "sunset.jpg"
        sidecar_a = dataset / "a.meta.json"
        sidecar_b = dataset / "b.meta.json"
        src.write_bytes(b"PHOTO")
        sidecar_a.write_bytes(b'{"source": "photo.jpg"}')
        sidecar_b.write_bytes(b'{"owner": "photo.jpg"}')
        updated_a = b'{"source": "sunset.jpg"}'
        updated_b = b'{"owner": "sunset.jpg"}'

        with self.assertRaises(SystemExit):
            with changes.begin(
                [src, dst, sidecar_a, sidecar_b], "rename", direction="undo"
            ) as change:
                change.move(src, dst, overwrite=False)
                change.plan_write(sidecar_a, updated_a, commit_point=True)
                change.plan_write(sidecar_b, updated_b, commit_point=True)
                change.write(sidecar_a, updated_a, commit_point=True)
                raise SystemExit("crash between write_1 and write_2")

        self.assertEqual(sidecar_a.read_bytes(), updated_a)
        self.assertEqual(sidecar_b.read_bytes(), b'{"owner": "photo.jpg"}')

        self.assertEqual(changes.settle_folder(dataset), 1)
        self.assertEqual(warnings, [])
        self.assertEqual(changes.list_rows(), [])
        self.assertTrue(dst.is_file())
        self.assertFalse(src.exists())
        self.assertEqual(sidecar_a.read_bytes(), updated_a)
        self.assertEqual(sidecar_b.read_bytes(), updated_b)

    def test_steady_state_changes_reuse_connection_and_skip_open_row_queries(self) -> None:
        import sqlite3

        from dataforge.platform import db as db_mod

        real_connect = sqlite3.connect
        connect_calls = 0
        commit_calls = 0
        executed_sql: list[str] = []

        class TracingConnection(sqlite3.Connection):
            def execute(self, sql, parameters=(), /):
                executed_sql.append(str(sql))
                return super().execute(sql, parameters)

            def executescript(self, sql_script, /):
                executed_sql.append(str(sql_script))
                return super().executescript(sql_script)

            def commit(self, /):
                nonlocal commit_calls
                commit_calls += 1
                return super().commit()

        def tracing_connect(*args, **kwargs):
            nonlocal connect_calls
            connect_calls += 1
            kwargs.setdefault("factory", TracingConnection)
            return real_connect(*args, **kwargs)

        raw = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(raw).resolve()
        dataset = root / "dataset"
        dataset.mkdir()
        with patch.object(db_mod.sqlite3, "connect", side_effect=tracing_connect):
            changes, db = _isolated_changes(root, volume_id_of=lambda _p: "vol-1")
            self.addCleanup(db.close_all_connections)
            # Warm open-row cache once (as startup recover() does).
            changes.recover(wait=True)
            connect_before = connect_calls
            commit_before = commit_calls
            executed_sql.clear()

            for index in range(10):
                target = dataset / f"item_{index:02d}.txt"
                payload = f"caption {index}".encode()
                with changes.begin([target], "caption") as change:
                    change.write(target, payload)

            self.assertLessEqual(connect_calls - connect_before, 0)
            self.assertLessEqual(connect_calls, 1)
            # Exact crash-safe journal cadence: INSERT, pre-write UPDATE, post-write UPDATE, DELETE.
            self.assertEqual(commit_calls - commit_before, 40)
            self.assertEqual(
                [sql for sql in executed_sql if "CREATE TABLE" in sql.upper()],
                [],
            )
            self.assertEqual(
                [
                    sql
                    for sql in executed_sql
                    if "SELECT" in sql.upper() and "FILE_CHANGES" in sql.upper()
                ],
                [],
            )
            for index in range(10):
                self.assertEqual(
                    (dataset / f"item_{index:02d}.txt").read_text(encoding="utf-8"),
                    f"caption {index}",
                )

    def test_transient_error_loading_open_rows_does_not_poison_cache(self) -> None:
        raw = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(raw).resolve()
        dataset = root / "dataset"
        dataset.mkdir()
        changes, db = _isolated_changes(root, volume_id_of=lambda _p: "vol-1")
        self.addCleanup(db.close_all_connections)

        target = dataset / "photo.png"
        staged = dataset / ".photo.png.tmp"
        target.write_bytes(b"OLD")
        staged.write_bytes(b"NEW")
        _insert_crashed_row(
            changes,
            folder=dataset,
            direction="undo",
            initial={str(target): stamp_file(target)},
            steps=[
                {
                    "seq": 0,
                    "kind": "replace",
                    "status": "started",
                    "target": str(target),
                    "staged": str(staged),
                    "before_target": stamp_file(target).to_dict(),
                    "staged_stamp": stamp_file(staged).to_dict(),
                    "after_target": None,
                }
            ],
        )
        # Simulate a fresh restart whose first SQLite read hits a transient OperationalError.
        fresh = Changes(
            db=db,
            claims=ClaimRegistry(),
            companions=create_companions(),
            trash=TrashService(),
            volume_id_of=lambda _p: "vol-1",
        )
        with patch.object(db, "get_connection", side_effect=RuntimeError("database is locked")):
            self.assertEqual(fresh.settle_folder(dataset), 0)
        self.assertIsNone(fresh._open_row_folders)
        self.assertEqual(fresh.settle_folder(dataset), 1)
        self.assertEqual(changes.list_rows(), [])
        self.assertEqual(target.read_bytes(), b"OLD")
        self.assertFalse(staged.exists())


class NeedsAttentionLifecycleTests(unittest.TestCase):
    def _insert_attention_row(
        self,
        changes: Changes,
        db,
        *,
        change_id: str,
        folder: Path,
        staged: Path,
        stale: Path | None = None,
        target: Path,
        updated_at: str,
    ) -> None:
        step: dict[str, object] = {
            "seq": 0,
            "kind": "replace",
            "status": "started",
            "target": str(target),
            "staged": str(staged),
            "before_target": stamp_file(target).to_dict(),
            "staged_stamp": stamp_file(staged).to_dict(),
            "after_target": None,
        }
        if stale is not None:
            step["stale"] = str(stale)
        payload = {
            "folders": [str(folder)],
            "volumes": {str(folder): "vol-1"},
            "initial": {str(target): stamp_file(target).to_dict()},
            "steps": [step],
            "created_dirs": [],
        }
        with db.get_connection() as conn:
            conn.execute(
                """
                INSERT INTO file_changes (
                    id, folder, volume_id, activity, direction, run_id,
                    status, notified, warning, payload, created_at, updated_at
                ) VALUES (?, ?, 'vol-1', 'render', 'replace', NULL, 'needs_attention', 1, 'w', ?, ?, ?)
                """,
                (change_id, str(folder), json.dumps(payload), updated_at, updated_at),
            )
            conn.commit()

    def test_recover_prunes_attention_row_when_staged_files_are_gone(self) -> None:
        from datetime import UTC, datetime

        raw = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(raw).resolve()
        dataset = root / "dataset"
        dataset.mkdir()
        changes, db = _isolated_changes(root, volume_id_of=lambda _p: "vol-1")
        self.addCleanup(db.close_all_connections)

        target = dataset / "photo.png"
        staged = dataset / "photo.png.edit-tmp"
        target.write_bytes(b"user-media")
        now = datetime.now(tz=UTC).isoformat()
        self._insert_attention_row(
            changes,
            db,
            change_id="att-gone",
            folder=dataset,
            staged=staged,
            target=target,
            updated_at=now,
        )

        changes.recover(wait=True)

        self.assertEqual(changes.list_rows(), [])
        self.assertEqual(target.read_bytes(), b"user-media")

    def test_recover_expires_old_attention_row_without_touching_media_or_backup(self) -> None:
        from datetime import UTC, datetime, timedelta

        raw = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(raw).resolve()
        dataset = root / "dataset"
        dataset.mkdir()
        changes, db = _isolated_changes(root, volume_id_of=lambda _p: "vol-1")
        self.addCleanup(db.close_all_connections)

        target = dataset / "photo.png"
        backup = dataset / "photo.png.bak"
        staged = dataset / "photo.png.edit-tmp"
        stale = dataset / "photo.png.edit-stale"
        target.write_bytes(b"user-media")
        backup.write_bytes(b"original-backup")
        staged.write_bytes(b"old-staged")
        stale.write_bytes(b"old-stale")
        old_ts = (datetime.now(tz=UTC) - timedelta(days=31)).isoformat()
        self._insert_attention_row(
            changes,
            db,
            change_id="att-expired",
            folder=dataset,
            staged=staged,
            stale=stale,
            target=target,
            updated_at=old_ts,
        )

        changes.recover(wait=True)

        self.assertEqual(changes.list_rows(), [])
        self.assertFalse(staged.exists())
        self.assertFalse(stale.exists())
        self.assertEqual(target.read_bytes(), b"user-media")
        self.assertEqual(backup.read_bytes(), b"original-backup")

    def test_recover_keeps_fresh_attention_row_with_existing_staged_file(self) -> None:
        from datetime import UTC, datetime

        raw = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(raw).resolve()
        dataset = root / "dataset"
        dataset.mkdir()
        changes, db = _isolated_changes(root, volume_id_of=lambda _p: "vol-1")
        self.addCleanup(db.close_all_connections)

        target = dataset / "photo.png"
        staged = dataset / "photo.png.edit-tmp"
        target.write_bytes(b"user-media")
        staged.write_bytes(b"keep-staged")
        now = datetime.now(tz=UTC).isoformat()
        self._insert_attention_row(
            changes,
            db,
            change_id="att-fresh",
            folder=dataset,
            staged=staged,
            target=target,
            updated_at=now,
        )

        changes.recover(wait=True)

        rows = changes.list_rows(status="needs_attention")
        self.assertEqual([r["id"] for r in rows], ["att-fresh"])
        self.assertEqual(staged.read_bytes(), b"keep-staged")

    def test_dismiss_attention_discard_and_keep_staged(self) -> None:
        from datetime import UTC, datetime

        raw = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(raw).resolve()
        dataset = root / "dataset"
        dataset.mkdir()
        changes, db = _isolated_changes(root, volume_id_of=lambda _p: "vol-1")
        self.addCleanup(db.close_all_connections)

        now = datetime.now(tz=UTC).isoformat()
        target_a = dataset / "a.png"
        staged_a = dataset / "a.png.edit-tmp"
        stale_a = dataset / "a.png.edit-stale"
        target_a.write_bytes(b"media-a")
        staged_a.write_bytes(b"staged-a")
        stale_a.write_bytes(b"stale-a")
        self._insert_attention_row(
            changes,
            db,
            change_id="att-discard",
            folder=dataset,
            staged=staged_a,
            stale=stale_a,
            target=target_a,
            updated_at=now,
        )

        self.assertTrue(changes.dismiss_attention("att-discard", discard_staged=True))
        self.assertFalse(changes.dismiss_attention("att-discard", discard_staged=True))
        self.assertFalse(staged_a.exists())
        self.assertFalse(stale_a.exists())
        self.assertEqual(target_a.read_bytes(), b"media-a")

        target_b = dataset / "b.png"
        staged_b = dataset / "b.png.edit-tmp"
        target_b.write_bytes(b"media-b")
        staged_b.write_bytes(b"staged-b")
        self._insert_attention_row(
            changes,
            db,
            change_id="att-keep",
            folder=dataset,
            staged=staged_b,
            target=target_b,
            updated_at=now,
        )

        self.assertTrue(changes.dismiss_attention("att-keep", discard_staged=False))
        self.assertFalse(changes.list_rows())
        self.assertEqual(target_b.read_bytes(), b"media-b")
        self.assertTrue(staged_b.exists())

        self.assertFalse(changes.dismiss_attention("does-not-exist"))

    def test_dismiss_attention_volume_mismatch_deletes_row_without_touching_disk(self) -> None:
        from datetime import UTC, datetime

        raw = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(raw).resolve()
        dataset = root / "dataset"
        dataset.mkdir()
        changes, db = _isolated_changes(root, volume_id_of=lambda _p: "vol-other")
        self.addCleanup(db.close_all_connections)

        target = dataset / "photo.png"
        staged = dataset / "photo.png.edit-tmp"
        stale = dataset / "photo.png.edit-stale"
        target.write_bytes(b"user-media")
        staged.write_bytes(b"other-drive-staged")
        stale.write_bytes(b"other-drive-stale")
        now = datetime.now(tz=UTC).isoformat()
        self._insert_attention_row(
            changes,
            db,
            change_id="att-vol-mismatch",
            folder=dataset,
            staged=staged,
            stale=stale,
            target=target,
            updated_at=now,
        )

        self.assertTrue(changes.dismiss_attention("att-vol-mismatch", discard_staged=True))
        self.assertEqual(changes.list_rows(), [])
        self.assertEqual(staged.read_bytes(), b"other-drive-staged")
        self.assertEqual(stale.read_bytes(), b"other-drive-stale")
        self.assertEqual(target.read_bytes(), b"user-media")

    def test_dismiss_attention_protects_staged_path_held_by_other_row_or_claim(self) -> None:
        from datetime import UTC, datetime

        raw = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(raw).resolve()
        dataset = root / "dataset"
        dataset.mkdir()
        changes, db = _isolated_changes(root, volume_id_of=lambda _p: "vol-1")
        self.addCleanup(db.close_all_connections)

        now = datetime.now(tz=UTC).isoformat()
        target_shared = dataset / "shared.png"
        staged_shared = dataset / "shared.png.edit-tmp"
        target_shared.write_bytes(b"media-shared")
        staged_shared.write_bytes(b"shared-staged")
        self._insert_attention_row(
            changes,
            db,
            change_id="att-old-shared",
            folder=dataset,
            staged=staged_shared,
            target=target_shared,
            updated_at=now,
        )
        self._insert_attention_row(
            changes,
            db,
            change_id="att-other-shared",
            folder=dataset,
            staged=staged_shared,
            target=target_shared,
            updated_at=now,
        )

        self.assertTrue(changes.dismiss_attention("att-old-shared", discard_staged=True))
        self.assertEqual([r["id"] for r in changes.list_rows()], ["att-other-shared"])
        self.assertEqual(staged_shared.read_bytes(), b"shared-staged")

        target_claimed = dataset / "claimed.png"
        staged_claimed = dataset / "claimed.png.edit-tmp"
        target_claimed.write_bytes(b"media-claimed")
        staged_claimed.write_bytes(b"claimed-staged")
        self._insert_attention_row(
            changes,
            db,
            change_id="att-claimed",
            folder=dataset,
            staged=staged_claimed,
            target=target_claimed,
            updated_at=now,
        )
        with changes.claims.claim([staged_claimed], "render"):
            self.assertTrue(changes.dismiss_attention("att-claimed", discard_staged=True))
        self.assertEqual(staged_claimed.read_bytes(), b"claimed-staged")


if __name__ == "__main__":
    unittest.main()
