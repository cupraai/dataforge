from __future__ import annotations

from testing_fixtures import isolate_test_database

isolate_test_database()

import os
import unittest
from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from dataforge.assets.candidate_pairing import candidate_sidecar_path
from dataforge.assets.constants import STAGING_DIR_NAME, WATERMARK_DIR_NAME
from dataforge.assets.scan import (
    ScannedEntry,
    _entry_from_dir_entry,
    _is_hidden_dir,
    get_media_type,
    scan_folder,
)
from dataforge.assets.stars import star_name_key
from dataforge.assets.stat_cache import clear_caption_cache_for_tests
from dataforge.assets.wire import FolderCoverOrder
from dataforge.library.listing import (
    FOLDER_COVER_SIZE,
    folder_cover,
    list_media_from_scan,
    summarize_folder_contents,
)
from dataforge.library.snapshots import SnapshotService
from dataforge.modules.captions.files import (
    IssueSummary,
    caption_from_sidecar,
    issue_file_path,
    issue_summary_from_sidecar,
)
from dataforge.modules.generation.wire import ComfyCandidateSidecar
from dataforge.modules.review.duplicates import (
    DuplicateFinding,
    duplicate_file_path,
    duplicate_finding_from_sidecar,
    save_duplicate_finding,
)
from dataforge.platform.ffmpeg.binary import ffmpeg_path
from testing_fixtures import (
    TempMediaFolder,
    create_test_context,
    get_test_context,
    unreadable_files,
    write_flac,
    write_gif,
    write_issue_sidecar,
    write_media,
    write_mp3,
    write_mp4_video,
    write_safetensors,
    write_sysprompt,
    write_txt_caption,
    write_wav,
)


def _new_snapshots() -> SnapshotService:
    ctx = create_test_context()
    return SnapshotService(
        facets=ctx.facets,
        companions=ctx.companions,
        colors=ctx.colors,
        revisions=ctx.revisions,
    )


def set_windows_hidden(path: Path) -> None:
    import ctypes
    import stat

    attributes = os.lstat(path).st_file_attributes | stat.FILE_ATTRIBUTE_HIDDEN
    if not ctypes.windll.kernel32.SetFileAttributesW(str(path), attributes):
        raise OSError(f"Could not hide {path}")


class MediaTypeTests(unittest.TestCase):
    def test_classifies_every_image_format(self) -> None:
        with TempMediaFolder() as root:
            for name in (
                "photo.jpg",
                "photo.jpeg",
                "photo.png",
                "photo.webp",
                "photo.bmp",
                "photo.heic",
                "photo.avif",
                "photo.tif",
                "photo.tiff",
            ):
                with self.subTest(name=name):
                    self.assertEqual(get_media_type(root / name), "image")

    def test_classifies_every_video_container(self) -> None:
        with TempMediaFolder() as root:
            for name in (
                "clip.mp4",
                "clip.avi",
                "clip.mov",
                "clip.mkv",
                "clip.wmv",
                "clip.m4v",
                "clip.flv",
                "clip.webm",
            ):
                with self.subTest(name=name):
                    self.assertEqual(get_media_type(root / name), "video")

    def test_classification_ignores_case(self) -> None:
        with TempMediaFolder() as root:
            self.assertEqual(get_media_type(root / "loop.gif"), "gif")
            self.assertEqual(get_media_type(write_gif(root, "LOOP.GIF")), "gif")
            self.assertEqual(get_media_type(root / "CLIP.MKV"), "video")
            self.assertEqual(get_media_type(root / "PHOTO.WEBP"), "image")

    def test_returns_none_for_unsupported_extensions(self) -> None:
        with TempMediaFolder() as root:
            self.assertIsNone(get_media_type(root / "notes.md"))
            # Vector, so nothing that decodes pixels here could read it.
            self.assertIsNone(get_media_type(root / "logo.svg"))
            self.assertIsNone(get_media_type(root / "track.aiff"))

    def test_classifies_audio_formats(self) -> None:
        with TempMediaFolder() as root:
            for name in (
                "track.wav",
                "track.mp3",
                "TRACK.MP3",
                "track.flac",
                "TRACK.FLAC",
                "track.ogg",
                "track.m4a",
                "track.opus",
                "track.aac",
            ):
                with self.subTest(name=name):
                    self.assertEqual(get_media_type(root / name), "audio")

    def test_classifies_safetensors_as_a_model(self) -> None:
        with TempMediaFolder() as root:
            for name in ("adapter.safetensors", "ADAPTER.SAFETENSORS"):
                with self.subTest(name=name):
                    self.assertEqual(get_media_type(root / name), "model")
            self.assertIsNone(get_media_type(root / "adapter.ckpt"))


class FolderScanTests(unittest.TestCase):
    def test_scan_preserves_filesystem_creation_time(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")

            scan = scan_folder(root)

            assert scan is not None
            self.assertEqual(scan.media[0].birthtime, getattr(media.stat(), "st_birthtime", None))

    def test_scan_does_not_use_ctime_when_birthtime_is_unavailable(self) -> None:
        entry = Mock(spec=os.DirEntry)
        entry.name = "photo.png"
        entry.stat.return_value = SimpleNamespace(
            st_mtime=2000.0, st_mtime_ns=2_000_000_000_000, st_size=100, st_ctime=3000.0
        )

        scanned = _entry_from_dir_entry(entry, Path("media"))

        assert scanned is not None
        self.assertIsNone(scanned.birthtime)

    def test_flags_dot_folders_as_hidden_but_not_dot_files(self) -> None:
        with TempMediaFolder() as root:
            (root / ".cache").mkdir()
            (root / "album").mkdir()
            write_media(root, ".preview.png")

            scan = scan_folder(root)

            assert scan is not None
            self.assertEqual(
                {entry.name: entry.hidden for entry in scan.dirs}, {".cache": True, "album": False}
            )
            self.assertFalse(scan.media[0].hidden)

    def test_flags_folders_the_hidden_file_lists(self) -> None:
        with TempMediaFolder() as root:
            for name in ("album", "drafts", "old copies"):
                (root / name).mkdir()
            (root / ".hidden").write_bytes(b"drafts\r\nold copies\nmissing\n")

            scan = scan_folder(root)

            assert scan is not None
            self.assertEqual(
                {entry.name: entry.hidden for entry in scan.dirs},
                {"album": False, "drafts": True, "old copies": True},
            )

    def test_listing_a_folder_in_the_hidden_file_changes_the_revision(self) -> None:
        with TempMediaFolder() as root:
            (root / "album").mkdir()
            service = _new_snapshots()
            before = service.refresh(root)
            assert before is not None

            (root / ".hidden").write_text("album\n", encoding="utf-8")
            after = service.refresh(root)
            assert after is not None

            self.assertNotEqual(after.revision, before.revision)

    def test_flags_folders_finder_marks_hidden(self) -> None:
        import stat

        for flags, hidden in ((stat.UF_HIDDEN, True), (0, False)):
            with (
                self.subTest(flags=flags),
                patch("dataforge.assets.scan.sys.platform", "darwin"),
                patch(
                    "dataforge.assets.scan.os.lstat", return_value=SimpleNamespace(st_flags=flags)
                ),
            ):
                self.assertIs(_is_hidden_dir("/Volumes/Data/album", "album"), hidden)

    def test_never_lists_a_volume_trash(self) -> None:
        with TempMediaFolder() as root:
            for name in (".Trash", ".Trashes", ".Trash-1000", "album"):
                (root / name).mkdir()

            scan = scan_folder(root)

            assert scan is not None
            self.assertEqual([entry.name for entry in scan.dirs], ["album"])

    @unittest.skipUnless(os.name == "nt", "Windows hidden attribute")
    def test_flags_folders_windows_marks_hidden(self) -> None:
        with TempMediaFolder() as root:
            folder = root / "album"
            folder.mkdir()
            set_windows_hidden(folder)

            scan = scan_folder(root)

            assert scan is not None
            self.assertTrue(scan.dirs[0].hidden)

    @unittest.skipUnless(os.name == "nt", "Windows junctions")
    def test_a_hidden_junction_is_hidden_though_its_target_is_not(self) -> None:
        import _winapi

        with TempMediaFolder() as root:
            target = root / "target"
            target.mkdir()
            link = root / "link"
            _winapi.CreateJunction(str(target), str(link))
            set_windows_hidden(link)

            scan = scan_folder(root)

            assert scan is not None
            self.assertEqual(
                {entry.name: entry.hidden for entry in scan.dirs}, {"link": True, "target": False}
            )

    @unittest.skipUnless(os.name == "nt", "Windows hidden attribute")
    def test_hiding_a_folder_changes_the_revision(self) -> None:
        with TempMediaFolder() as root:
            folder = root / "album"
            folder.mkdir()
            service = _new_snapshots()
            before = service.refresh(root)
            assert before is not None

            set_windows_hidden(folder)
            after = service.refresh(root)
            assert after is not None

            self.assertNotEqual(after.revision, before.revision)

    def test_returns_none_for_unreadable_folder(self) -> None:
        with TempMediaFolder() as root:
            self.assertIsNone(scan_folder(root / "does-not-exist"))

    def test_separates_media_dirs_sidecars_and_sysprompt(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "alpha.png")
            write_txt_caption(media, "A caption.")
            write_sysprompt(root, "# Describe scenes.")
            (root / "Album").mkdir()
            (root / ".git").mkdir()
            (root / "notes.md").write_text("ignore", encoding="utf-8")

            scan = scan_folder(root)

            assert scan is not None
            self.assertEqual([entry.name for entry in scan.media], ["alpha.png"])
            self.assertEqual([entry.name for entry in scan.dirs], ["Album"])
            self.assertIsNotNone(scan.sysprompt)
            self.assertIn("alpha.txt", scan.files)
            self.assertIn("notes.md", scan.files)
            self.assertEqual(scan.candidates, {})

    def test_media_is_sorted_case_insensitively(self) -> None:
        with TempMediaFolder() as root:
            for name in ("Zebra.png", "apple.png", "Mango.png"):
                write_media(root, name)

            scan = scan_folder(root)

            assert scan is not None
            self.assertEqual(
                [entry.name for entry in scan.media],
                ["apple.png", "Mango.png", "Zebra.png"],
            )

    def test_staging_files_are_candidates_not_parent_media(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "photo.png")
            staging = root / STAGING_DIR_NAME
            staging.mkdir()
            write_media(staging, "photo.png")
            write_media(staging, "orphan.png")

            scan = scan_folder(root)

            assert scan is not None
            self.assertEqual([entry.name for entry in scan.media], ["photo.png"])
            self.assertEqual(sorted(scan.candidates), ["orphan.png", "photo.png"])
            self.assertEqual(scan.candidates["photo.png"].path, staging / "photo.png")

    def test_sidecar_lookup_matches_stat_on_disk(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "alpha.png")
            caption = write_txt_caption(media, "A caption.")

            scan = scan_folder(root)

            assert scan is not None
            entry = scan.sidecar("alpha", ".txt")
            self.assertIsNotNone(entry)
            assert entry is not None
            self.assertEqual(entry.size, caption.stat().st_size)
            self.assertEqual(entry.mtime_ns, caption.stat().st_mtime_ns)
            self.assertIsNone(scan.sidecar("alpha", ".json"))


def _listing(root: Path) -> list[dict]:
    scan = scan_folder(root)
    assert scan is not None
    return list_media_from_scan(scan, snapshots=get_test_context().snapshots)


class ScanBackedListingTests(unittest.TestCase):
    def test_listing_uses_creation_time_independently_of_modification_time(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "photo.png")
            scan = scan_folder(root)
            assert scan is not None
            created = datetime(2025, 1, 2, tzinfo=UTC)
            modified = datetime(2026, 6, 15, tzinfo=UTC)
            for birthtime in (created.timestamp(), None):
                with self.subTest(birthtime=birthtime):
                    media = replace(scan.media[0], birthtime=birthtime, mtime=modified.timestamp())
                    item = list_media_from_scan(
                        replace(scan, media=[media]), snapshots=get_test_context().snapshots
                    )[0]

                    self.assertEqual(
                        item["file"]["created_at"],
                        created.isoformat() if birthtime is not None else None,
                    )
                    self.assertEqual(item["file"]["modified_at"], modified.isoformat())

    def test_listing_reports_caption_and_issue_metadata(self) -> None:
        with TempMediaFolder() as root:
            captioned = write_media(root, "captioned.png")
            write_txt_caption(captioned, "Has text.")
            write_issue_sidecar(captioned, 'Replace "a" with "b".')
            write_media(root, "plain.png")

            by_name = {item["file"]["name"]: item for item in _listing(root)}

            self.assertEqual(sorted(by_name), ["captioned.png", "plain.png"])
            self.assertEqual(by_name["captioned.png"]["caption"]["description"], "Has text.")
            self.assertEqual(by_name["captioned.png"]["caption"]["status"], "text")
            self.assertTrue(by_name["captioned.png"]["review"]["has_issue_file"])
            self.assertEqual(
                by_name["captioned.png"]["review"]["issue_fixes"],
                ['Replace "a" with "b".'],
            )
            self.assertFalse(by_name["plain.png"]["caption"]["has_description"])
            self.assertEqual(by_name["plain.png"]["caption"]["status"], "none")
            self.assertFalse(by_name["plain.png"]["review"]["has_issue_file"])
            self.assertEqual(
                by_name["plain.png"]["file"]["size"], (root / "plain.png").stat().st_size
            )
            self.assertTrue(by_name["plain.png"]["file"]["modified_at"])

    def test_listing_reports_whether_a_file_has_a_candidate(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "upscaled.png")
            write_media(root, "plain.png")
            staging = root / STAGING_DIR_NAME
            staging.mkdir()
            write_media(staging, "upscaled.png")

            by_name = {item["file"]["name"]: item for item in _listing(root)}

            self.assertTrue(by_name["upscaled.png"]["candidate"]["has_candidate"])
            self.assertFalse(by_name["plain.png"]["candidate"]["has_candidate"])
            self.assertEqual(sorted(by_name), ["plain.png", "upscaled.png"])

    def test_listing_names_the_preset_a_candidate_came_from(self) -> None:
        with TempMediaFolder() as root:
            for name in ("upscaled.png", "older.png"):
                write_media(root, name)
            staging = root / STAGING_DIR_NAME
            staging.mkdir()
            for name in ("upscaled.png", "older.png"):
                write_media(staging, name)
            record = ComfyCandidateSidecar(
                source_name="upscaled.png",
                preset="Upscale",
                prompt_id="1",
                created_at="2026-03-10T10:00:00+00:00",
            )
            candidate_sidecar_path(staging / "upscaled.png").write_text(
                record.model_dump_json(), encoding="utf-8"
            )

            by_name = {item["file"]["name"]: item for item in _listing(root)}

            self.assertEqual(by_name["upscaled.png"]["candidate"]["preset"], "Upscale")
            # A candidate without a readable record still counts, only unnamed.
            self.assertTrue(by_name["older.png"]["candidate"]["has_candidate"])
            self.assertIsNone(by_name["older.png"]["candidate"]["preset"])

    def test_listing_reports_whether_a_file_has_a_watermarked_copy(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "marked.png")
            write_media(root, "plain.png")
            watermarked = root / WATERMARK_DIR_NAME
            watermarked.mkdir()
            write_media(watermarked, "marked.png")
            # Copies pair by exact name, never by stem.
            write_media(watermarked, "plain.jpg")

            by_name = {item["file"]["name"]: item for item in _listing(root)}

            self.assertTrue(by_name["marked.png"]["edit"]["has_watermarked_copy"])
            self.assertFalse(by_name["plain.png"]["edit"]["has_watermarked_copy"])
            self.assertEqual(sorted(by_name), ["marked.png", "plain.png"])

    def test_listing_carries_dimensions_for_every_media_type(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "alpha.png", width=800, height=600)
            write_gif(root, "loop.gif", width=320, height=240)
            write_mp4_video(root, "clip.mp4", width=1920, height=1080)

            by_name = {item["file"]["name"]: item for item in _listing(root)}
            sizes = {
                name: (item["file"]["width"], item["file"]["height"])
                for name, item in by_name.items()
            }

            self.assertEqual(sizes["alpha.png"], (800, 600))
            self.assertEqual(sizes["loop.gif"], (320, 240))
            self.assertEqual(sizes["clip.mp4"], (1920, 1080))
            self.assertIsNone(by_name["alpha.png"]["file"]["duration"])
            self.assertIsNone(by_name["loop.gif"]["file"]["duration"])
            self.assertEqual(by_name["clip.mp4"]["file"]["duration"], 10.0)

    def test_listing_carries_audio_duration_without_dimensions(self) -> None:
        with TempMediaFolder() as root:
            write_wav(root, "voice.wav", seconds=2.0)
            write_mp3(root, "song.mp3", frames=100)

            by_name = {item["file"]["name"]: item for item in _listing(root)}

            self.assertEqual(by_name["voice.wav"]["file"]["media_type"], "audio")
            self.assertEqual(by_name["voice.wav"]["file"]["duration"], 2.0)
            self.assertEqual(by_name["song.mp3"]["file"]["media_type"], "audio")
            # 100 frames of 1152 samples at 44.1 kHz.
            self.assertAlmostEqual(by_name["song.mp3"]["file"]["duration"], 2.6, delta=0.05)
            for item in by_name.values():
                self.assertIsNone(item["file"]["width"])
                self.assertIsNone(item["file"]["height"])

    @unittest.skipUnless(ffmpeg_path(), "ffmpeg is not available")
    def test_listing_carries_flac_duration_without_dimensions(self) -> None:
        with TempMediaFolder() as root:
            write_flac(root, "track.FLAC", seconds=2.0)

            item = _listing(root)[0]

            self.assertEqual(item["file"]["media_type"], "audio")
            self.assertEqual(item["file"]["duration"], 2.0)
            self.assertIsNone(item["file"]["width"])
            self.assertIsNone(item["file"]["height"])

    def test_listing_leaves_audio_duration_empty_when_unreadable(self) -> None:
        with TempMediaFolder() as root:
            (root / "broken.mp3").write_bytes(b"not an mp3")

            item = _listing(root)[0]

            self.assertEqual(item["file"]["media_type"], "audio")
            self.assertIsNone(item["file"]["duration"])

    def test_listing_leaves_dimensions_empty_when_they_cannot_be_read(self) -> None:
        with TempMediaFolder() as root:
            (root / "headerless.mp4").write_bytes(b"\x00\x00\x00\x10ftypisom\x00\x00\x02\x00")
            (root / "truncated.png").write_bytes(b"\x89PNG\r\n\x1a\n")

            by_name = {item["file"]["name"]: item for item in _listing(root)}

            for name in ("headerless.mp4", "truncated.png"):
                self.assertIsNone(by_name[name]["file"]["width"])
                self.assertIsNone(by_name[name]["file"]["height"])

    def test_a_model_is_listed_without_the_same_stem_caption(self) -> None:
        with TempMediaFolder() as root:
            write_safetensors(root, "subject.safetensors")
            image = write_media(root, "subject.png")
            write_txt_caption(image, "A caption for the image.")

            by_name = {item["file"]["name"]: item for item in _listing(root)}

            model = by_name["subject.safetensors"]
            self.assertEqual(model["file"]["media_type"], "model")
            self.assertEqual(model["caption"]["status"], "none")
            self.assertIsNone(model["caption"]["description"])
            self.assertEqual(model["file"]["size"], (root / "subject.safetensors").stat().st_size)
            self.assertEqual(
                by_name["subject.png"]["caption"]["description"], "A caption for the image."
            )

    def test_a_model_is_listed_with_its_kind(self) -> None:
        lora = {"blocks.0.attn.lora_A.weight": ("BF16", [16, 64])}
        with TempMediaFolder() as root:
            write_safetensors(root, "subject.safetensors", lora)
            write_safetensors(root, "unknown.safetensors")
            (root / "broken.safetensors").write_bytes(bytes(8))

            by_name = {item["file"]["name"]: item for item in _listing(root)}

            self.assertEqual(by_name["subject.safetensors"]["model"]["kind"], "lora")
            self.assertIsNone(by_name["unknown.safetensors"]["model"]["kind"])
            self.assertIsNone(by_name["broken.safetensors"]["model"]["kind"])

    def test_folder_counts_leave_models_out_of_caption_coverage(self) -> None:
        snapshots = _new_snapshots()
        with TempMediaFolder() as root:
            write_safetensors(root, "adapter.safetensors")
            write_txt_caption(write_media(root, "photo.png"), "Captioned.")

            summary = summarize_folder_contents(root, snapshots=snapshots)

            self.assertEqual(summary["file_count"], 1)
            self.assertEqual(summary["captioned_count"], 1)


def _cover_names(
    media: list[ScannedEntry],
    order: FolderCoverOrder = "oldest",
    stars: dict[str, int] | None = None,
) -> list[str]:
    return [Path(entry["path"]).name for entry in folder_cover(media, order, stars)]


def _scanned(name: str, *, birthtime: float | None, mtime: float) -> ScannedEntry:
    return ScannedEntry(
        name=name,
        path=Path("data") / name,
        mtime=mtime,
        mtime_ns=int(mtime * 1_000_000_000),
        size=10,
        birthtime=birthtime,
    )


class FolderCoverTests(unittest.TestCase):
    def test_picks_the_four_oldest_pictured_files_by_creation_time(self) -> None:
        media = [
            _scanned("e.png", birthtime=5, mtime=50),
            _scanned("a.png", birthtime=1, mtime=90),
            _scanned("song.mp3", birthtime=0, mtime=0),
            _scanned("adapter.safetensors", birthtime=0, mtime=0),
            _scanned("d.mp4", birthtime=4, mtime=10),
            _scanned("b.gif", birthtime=2, mtime=80),
            _scanned("c.jpg", birthtime=3, mtime=70),
        ]

        self.assertEqual(_cover_names(media), ["a.png", "b.gif", "c.jpg", "d.mp4"])

    def test_newest_picks_the_latest_created_first(self) -> None:
        media = [_scanned(f"{index}.png", birthtime=index, mtime=0) for index in range(6)]

        self.assertEqual(_cover_names(media, "newest"), ["5.png", "4.png", "3.png", "2.png"])

    def test_starred_shows_only_starred_files_the_latest_starred_first(self) -> None:
        media = [_scanned(f"{index}.png", birthtime=index, mtime=0) for index in range(6)]
        stars = {star_name_key("4.png"): 100, star_name_key("2.png"): 200}

        self.assertEqual(_cover_names(media, "starred", stars), ["2.png", "4.png"])

    def test_starred_keeps_at_most_a_mosaic_of_starred_files(self) -> None:
        media = [_scanned(f"{index}.png", birthtime=index, mtime=0) for index in range(6)]
        stars = {star_name_key(f"{index}.png"): 1 for index in range(6)}

        self.assertEqual(
            _cover_names(media, "starred", stars),
            [f"{index}.png" for index in range(FOLDER_COVER_SIZE)],
        )

    def test_starred_without_stars_has_no_cover(self) -> None:
        media = [_scanned(f"{index}.png", birthtime=index, mtime=0) for index in range(3)]

        self.assertEqual(_cover_names(media, "starred", {}), [])

    def test_falls_back_to_the_modified_time_without_a_birthtime(self) -> None:
        media = [
            _scanned("new.png", birthtime=None, mtime=20),
            _scanned("old.png", birthtime=None, mtime=10),
        ]

        self.assertEqual(_cover_names(media), ["old.png", "new.png"])

    def test_carries_the_fields_of_the_thumbnail_cache_key(self) -> None:
        entry = folder_cover([_scanned("a.png", birthtime=None, mtime=0)])[0]

        self.assertEqual(entry["modified_at"], datetime.fromtimestamp(0, tz=UTC).isoformat())
        self.assertEqual(entry["size"], 10)

    def test_a_cached_summary_keeps_its_cover_when_a_caller_changes_it(self) -> None:
        snapshots = _new_snapshots()
        with TempMediaFolder() as root:
            write_media(root, "photo.png")
            write_mp3(root, "song.mp3")
            first = summarize_folder_contents(root, snapshots=snapshots)
            first["cover"].clear()
            second = summarize_folder_contents(root, snapshots=snapshots)

        self.assertEqual([Path(entry["path"]).name for entry in second["cover"]], ["photo.png"])


class CaptionCacheTests(unittest.TestCase):
    def setUp(self) -> None:
        clear_caption_cache_for_tests()

    def tearDown(self) -> None:
        clear_caption_cache_for_tests()

    def test_reuses_parsed_caption_while_stat_is_unchanged(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "alpha.png")
            caption = write_txt_caption(media, "First caption.")
            stat = caption.stat()

            first = caption_from_sidecar(caption, stat.st_mtime_ns, stat.st_size)
            # The cache may only be stale while the stat signature matches.
            caption.write_text("Second caption.", encoding="utf-8")
            os.utime(caption, ns=(stat.st_mtime_ns, stat.st_mtime_ns))
            second = caption_from_sidecar(caption, stat.st_mtime_ns, stat.st_size)

            self.assertEqual(first.text, "First caption.")
            self.assertEqual(second, first)

    def test_new_mtime_busts_the_cache(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "alpha.png")
            caption = write_txt_caption(media, "First caption.")
            first_stat = caption.stat()
            caption_from_sidecar(caption, first_stat.st_mtime_ns, first_stat.st_size)

            write_txt_caption(media, "A rather different caption.")
            second_stat = caption.stat()
            second = caption_from_sidecar(caption, second_stat.st_mtime_ns, second_stat.st_size)

            self.assertEqual(second.text, "A rather different caption.")

    def test_a_sidecar_that_could_not_be_read_is_read_again(self) -> None:
        # Unchanged stat, readable again: a locked file must not be remembered as an empty one.
        with TempMediaFolder() as root:
            media = write_media(root, "alpha.png")
            caption = write_txt_caption(media, "First caption.")
            write_issue_sidecar(media, 'Replace "a" with "b".')
            save_duplicate_finding(
                media, DuplicateFinding("group-1", 0, "exact"), changes=get_test_context().changes
            )
            sidecars = {
                "caption": (caption_from_sidecar, caption),
                "issue": (issue_summary_from_sidecar, issue_file_path(media)),
                "duplicate": (duplicate_finding_from_sidecar, duplicate_file_path(media)),
            }

            for name, (read, path) in sidecars.items():
                with self.subTest(name):
                    stat = path.stat()
                    with unreadable_files():
                        locked = read(path, stat.st_mtime_ns, stat.st_size)
                    recovered = read(path, stat.st_mtime_ns, stat.st_size)

                    self.assertNotEqual(recovered, locked)

            stat = caption.stat()
            self.assertEqual(
                caption_from_sidecar(caption, stat.st_mtime_ns, stat.st_size).text,
                "First caption.",
            )

    def test_issue_fixes_are_copied_per_call(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "alpha.png")
            write_issue_sidecar(media, 'Replace "a" with "b".')
            issue_path = issue_file_path(media)
            stat = issue_path.stat()

            first = issue_summary_from_sidecar(issue_path, stat.st_mtime_ns, stat.st_size)
            first.fixes.append("mutated")
            first.rules.append("mutated")
            second = issue_summary_from_sidecar(issue_path, stat.st_mtime_ns, stat.st_size)

            self.assertEqual(second, IssueSummary(['Replace "a" with "b".'], [], True))


if __name__ == "__main__":
    unittest.main()
