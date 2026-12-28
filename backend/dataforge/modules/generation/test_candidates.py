import json
import random
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[3]))

from testing_fixtures import isolate_test_database

isolate_test_database()

from PIL import Image

from dataforge.assets.claims import MediaBusyError
from dataforge.assets.constants import COMFY_STALE_SUFFIX, MEDIA_EXTENSIONS, STAGING_DIR_NAME
from dataforge.assets.edit_state import backup_path_for, edit_spec_path
from dataforge.assets.stars import folder_star_times, set_star_times, star_name_key
from dataforge.modules.generation.candidates import (
    NoCandidateError,
    accept_candidate,
    candidate_sidecar_path,
    candidate_write_path,
    describe_candidate_state,
    difference_percent,
    read_candidate_sidecar,
    reject_candidate,
    staging_dir,
    sweep_comfy_temp_files,
    write_candidate_sidecar,
)
from dataforge.modules.generation.constants import COMFY_TEMP_SUFFIX
from dataforge.modules.generation.wire import ComfyCandidateSidecar
from testing_fixtures import (
    claimed_elsewhere,
    get_test_context,
    make_png_bytes,
    playable_video_bytes,
    write_jpeg,
    write_mp4_video,
)


def _changes():
    return get_test_context().changes


def write_image(path: Path, size: tuple[int, int], colour: str) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", size, colour).save(path)
    return path


def noise_image(seed: int, size: tuple[int, int] = (128, 128)) -> Image.Image:
    """Textured pixels, because a flat colour hashes to zero whatever colour it is."""
    rng = random.Random(seed)
    image = Image.new("RGB", size)
    image.putdata(
        [
            (rng.randrange(256), rng.randrange(256), rng.randrange(256))
            for _ in range(size[0] * size[1])
        ]
    )
    return image


def sidecar(**overrides: object) -> ComfyCandidateSidecar:
    values: dict[str, object] = {
        "source_name": "photo.png",
        "preset": "upscale-2x",
        "prompt_id": "abc123",
        "seed": 7,
        "created_at": "2026-01-01T00:00:00+00:00",
    }
    values.update(overrides)
    return ComfyCandidateSidecar.model_validate(values)


class CandidateFolder:
    """A dataset folder holding one image and, optionally, a candidate for it."""

    def __init__(self, *, staged: bool = True) -> None:
        self._temp = tempfile.TemporaryDirectory()
        self.folder = Path(self._temp.name)
        self.media = write_image(self.folder / "photo.png", (32, 32), "red")

        if staged:
            self.candidate = write_image(candidate_write_path(self.media), (64, 64), "blue")
            write_candidate_sidecar(self.candidate, sidecar(), changes=_changes())
        else:
            self.candidate = candidate_write_path(self.media)

    def __enter__(self) -> CandidateFolder:
        return self

    def __exit__(self, *_exc: object) -> None:
        self._temp.cleanup()


class CandidatePathTests(unittest.TestCase):
    def test_a_candidate_keeps_the_source_stem_and_is_staged_as_png(self) -> None:
        media = Path("photos") / "holiday.jpg"

        self.assertEqual(
            candidate_write_path(media),
            Path("photos") / STAGING_DIR_NAME / "holiday.png",
        )

    def test_accepting_replaces_a_jpeg_source_with_the_png_candidate(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            folder = Path(raw)
            media = write_image(folder / "photo.jpg", (32, 32), "red")
            write_image(folder / STAGING_DIR_NAME / "photo.png", (64, 64), "blue")

            response = accept_candidate(media, changes=_changes())

            published = folder / "photo.png"
            self.assertFalse(media.exists())
            self.assertTrue(published.is_file())
            self.assertEqual(response.path, str(published))
            with Image.open(published) as opened:
                self.assertEqual(opened.format, "PNG")
                self.assertEqual(opened.size, (64, 64))

    def test_accepting_under_a_new_suffix_keeps_the_star(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            folder = Path(raw)
            media = write_image(folder / "photo.jpg", (32, 32), "red")
            write_image(folder / STAGING_DIR_NAME / "photo.png", (64, 64), "blue")
            starred_us = 1_700_000_000_000_000
            set_star_times(get_test_context().db, {media: starred_us})

            accept_candidate(media, changes=_changes())

            self.assertEqual(
                folder_star_times(get_test_context().db, folder),
                {star_name_key("photo.png"): starred_us},
            )

    def test_accepting_carries_findings_onto_the_new_filename(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            folder = Path(raw)
            media = write_image(folder / "photo.jpg", (32, 32), "red")
            (folder / "photo.txt").write_text("A caption for this photo.", encoding="utf-8")
            (folder / "photo.jpg.issue.json").write_text("{}", encoding="utf-8")
            (folder / "photo.jpg.duplicate.json").write_text("{}", encoding="utf-8")
            write_image(folder / STAGING_DIR_NAME / "photo.png", (64, 64), "blue")

            accept_candidate(media, changes=_changes())

            # Caption is stem-based, so it already belongs to photo.png untouched.
            self.assertTrue((folder / "photo.txt").is_file())
            self.assertTrue((folder / "photo.png.issue.json").is_file())
            self.assertTrue((folder / "photo.png.duplicate.json").is_file())
            self.assertFalse((folder / "photo.jpg.issue.json").exists())
            self.assertFalse((folder / "photo.jpg.duplicate.json").exists())

    def test_accepting_with_keep_metadata_publishes_the_originals_metadata(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            folder = Path(raw)
            exif = Image.Exif()
            exif[0x010E] = "A lake at dawn"
            media = folder / "photo.jpg"
            Image.new("RGB", (32, 32), "red").save(media, "JPEG", exif=exif)
            staging = staging_dir(folder)
            staging.mkdir()
            (staging / "photo.png").write_bytes(
                make_png_bytes(text_chunks={"prompt": '{"1": {"class_type": "Upscale"}}'})
            )

            accept_candidate(media, keep_metadata=True, changes=_changes())

            with Image.open(folder / "photo.png") as opened:
                self.assertEqual(opened.getexif()[0x010E], "A lake at dawn")
                self.assertNotIn("prompt", opened.info)

    def test_accepting_without_keep_metadata_publishes_the_candidate_verbatim(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            folder = Path(raw)
            write_jpeg(folder, orientation=6)
            staging = staging_dir(folder)
            staging.mkdir()
            candidate = staging / "photo.png"
            candidate.write_bytes(make_png_bytes(text_chunks={"prompt": "{}"}))
            expected = candidate.read_bytes()

            accept_candidate(folder / "photo.jpg", changes=_changes())

            self.assertEqual((folder / "photo.png").read_bytes(), expected)

    def test_a_failed_metadata_transfer_leaves_source_and_candidate_in_place(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            folder = Path(raw)
            media = folder / "photo.jpg"
            media.write_bytes(b"not really a jpeg")
            candidate = write_image(folder / STAGING_DIR_NAME / "photo.png", (64, 64), "blue")

            with self.assertRaisesRegex(ValueError, "Keep original metadata"):
                accept_candidate(media, keep_metadata=True, changes=_changes())

            self.assertEqual(media.read_bytes(), b"not really a jpeg")
            self.assertTrue(candidate.is_file())
            self.assertFalse((folder / "photo.png").exists())
            self.assertFalse(list(folder.glob(f"*{COMFY_TEMP_SUFFIX}")))

    def test_none_of_the_markers_end_in_a_media_suffix(self) -> None:
        # folder_scan classifies on the last suffix, so a media suffix would show a phantom item.
        for marker in (COMFY_TEMP_SUFFIX, COMFY_STALE_SUFFIX):
            with self.subTest(marker=marker):
                self.assertNotIn(Path(f"photo.png{marker}").suffix, MEDIA_EXTENSIONS)


def _zero_mdat_tail(data: bytes, fraction: float = 0.1) -> bytes:
    """Zero the end of the media payload, leaving the header and the opening frames decodable."""
    index = 0
    while index + 8 <= len(data):
        size = int.from_bytes(data[index : index + 4], "big")
        if data[index + 4 : index + 8] == b"mdat":
            end = index + size
            start = end - int((size - 8) * fraction)
            return data[:start] + bytes(end - start) + data[end:]
        index += size
    raise AssertionError("No mdat box")


class VideoCandidateTests(unittest.TestCase):
    def test_accepting_a_clip_publishes_it_under_the_candidates_container(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp)
            source = write_mp4_video(folder, "clip.mov")
            staging = staging_dir(folder)
            staging.mkdir()
            candidate = staging / "clip.mp4"
            candidate.write_bytes(playable_video_bytes())
            write_candidate_sidecar(candidate, sidecar(source_name="clip.mov"), changes=_changes())

            response = accept_candidate(source, changes=_changes())

            self.assertTrue(response.accepted)
            self.assertFalse(source.exists())
            published = folder / "clip.mp4"
            self.assertTrue(published.is_file())
            self.assertEqual((response.width, response.height), (64, 48))
            self.assertEqual(response.duration, 1.0)

    def test_accepting_replaces_the_original_whatever_its_container(self) -> None:
        """Accept follows the candidate's format, so the source's own extension never decides."""
        for source_name, published_name in (
            ("clip.gif", "clip.mp4"),
            ("clip.mkv", "clip.mp4"),
            ("clip.avi", "clip.mp4"),
        ):
            with self.subTest(source=source_name), tempfile.TemporaryDirectory() as temp:
                folder = Path(temp)
                source = folder / source_name
                source.write_bytes(playable_video_bytes(suffix=".mp4"))
                staging = staging_dir(folder)
                staging.mkdir()
                candidate = staging / "clip.mp4"
                candidate.write_bytes(playable_video_bytes())
                write_candidate_sidecar(
                    candidate, sidecar(source_name=source_name), changes=_changes()
                )

                accept_candidate(source, changes=_changes())

                self.assertFalse(source.exists())
                self.assertTrue((folder / published_name).is_file())
                self.assertFalse(candidate.exists())

    def test_a_clip_corrupt_after_its_first_frame_is_refused(self) -> None:
        """Accept keeps no backup, so a candidate must decode fully before it replaces a clip."""
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp)
            source = folder / "clip.mp4"
            source.write_bytes(playable_video_bytes())
            original = source.read_bytes()
            staging = staging_dir(folder)
            staging.mkdir()
            candidate = staging / "clip.mp4"
            candidate.write_bytes(_zero_mdat_tail(playable_video_bytes(duration=10)))
            write_candidate_sidecar(candidate, sidecar(source_name="clip.mp4"), changes=_changes())

            with self.assertRaises(ValueError):
                accept_candidate(source, changes=_changes())

            self.assertEqual(source.read_bytes(), original)
            self.assertTrue(candidate.is_file())

    def test_accepting_a_clip_is_refused_while_an_editor_backup_exists(self) -> None:
        """video_edit renders from the .bak, so publishing over it would throw this pass away."""
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp)
            source = write_mp4_video(folder, "clip.mp4")
            (folder / "clip.mp4.bak").write_bytes(b"original")
            staging = staging_dir(folder)
            staging.mkdir()
            write_mp4_video(staging, "clip.mp4")

            with self.assertRaises(ValueError) as caught:
                accept_candidate(source, changes=_changes())

            self.assertIn("unreverted edit", str(caught.exception))


class DiscardEditOnAcceptTests(unittest.TestCase):
    """Accepting over an edit is offered, not silent: the edit record goes, the candidate stays."""

    def test_discarding_publishes_the_candidate_and_clears_the_edit(self) -> None:
        with CandidateFolder() as fixture:
            backup_path_for(fixture.media).write_bytes(b"pre-edit original")
            edit_spec_path(fixture.media).write_text("{}", encoding="utf-8")

            response = accept_candidate(fixture.media, discard_edit=True, changes=_changes())

            self.assertTrue(response.accepted)
            self.assertFalse(backup_path_for(fixture.media).exists())
            self.assertFalse(edit_spec_path(fixture.media).exists())
            with Image.open(fixture.media) as opened:
                self.assertEqual(opened.size, (64, 64))

    def test_discarding_is_harmless_when_there_is_no_edit(self) -> None:
        with CandidateFolder() as fixture:
            response = accept_candidate(fixture.media, discard_edit=True, changes=_changes())

            self.assertTrue(response.accepted)

    def test_an_undecodable_candidate_is_still_refused_before_the_edit_goes(self) -> None:
        """Order matters: a failure here must leave the file and its edit record intact."""
        with CandidateFolder() as fixture:
            fixture.candidate.write_bytes(b"not an image")
            backup = backup_path_for(fixture.media)
            backup.write_bytes(b"pre-edit original")

            with self.assertRaises(ValueError):
                accept_candidate(fixture.media, discard_edit=True, changes=_changes())

            self.assertTrue(backup.is_file())

    def test_a_failed_metadata_transfer_keeps_the_edit_record(self) -> None:
        with CandidateFolder() as fixture:
            backup = backup_path_for(fixture.media)
            backup.write_bytes(b"pre-edit original")
            spec = edit_spec_path(fixture.media)
            spec.write_text("{}", encoding="utf-8")
            live = fixture.media.read_bytes()

            with patch(
                "dataforge.modules.generation.candidates.write_with_source_metadata",
                side_effect=ValueError("Could not keep the original metadata"),
            ):
                with self.assertRaises(ValueError):
                    accept_candidate(
                        fixture.media, discard_edit=True, keep_metadata=True, changes=_changes()
                    )

            self.assertEqual(backup.read_bytes(), b"pre-edit original")
            self.assertTrue(spec.is_file())
            self.assertEqual(fixture.media.read_bytes(), live)
            self.assertTrue(fixture.candidate.is_file())


class AcceptCandidateTests(unittest.TestCase):
    def test_accepting_publishes_the_candidate_over_the_original(self) -> None:
        with CandidateFolder() as fixture:
            response = accept_candidate(fixture.media, changes=_changes())

            self.assertTrue(response.accepted)
            # The candidate's pixels are now the file's, with no copy or temp files left behind.
            with Image.open(fixture.media) as opened:
                self.assertEqual(opened.size, (64, 64))
            siblings = sorted(entry.name for entry in fixture.folder.iterdir())
            self.assertEqual(siblings, ["photo.png", STAGING_DIR_NAME])
            self.assertFalse(fixture.candidate.is_file())
            self.assertFalse(candidate_sidecar_path(fixture.candidate).is_file())

    def test_a_second_accept_publishes_over_the_first(self) -> None:
        with CandidateFolder() as fixture:
            accept_candidate(fixture.media, changes=_changes())

            write_image(fixture.candidate, (128, 128), "green")
            write_candidate_sidecar(fixture.candidate, sidecar(), changes=_changes())
            accept_candidate(fixture.media, changes=_changes())

            with Image.open(fixture.media) as opened:
                self.assertEqual(opened.size, (128, 128))

    def test_accepting_is_refused_while_an_editor_backup_exists(self) -> None:
        # image_edit renders every crop from the .bak, so the accept would be silently discarded.
        with CandidateFolder() as fixture:
            # Contents are irrelevant: the refusal is on the backup existing at all.
            backup_path_for(fixture.media).write_bytes(b"the untouched original")

            with self.assertRaises(ValueError) as caught:
                accept_candidate(fixture.media, changes=_changes())

            self.assertIn("in the editor", str(caught.exception))
            # Nothing moved.
            self.assertTrue(fixture.candidate.is_file())
            with Image.open(fixture.media) as opened:
                self.assertEqual(opened.size, (32, 32))

    def test_accepting_without_a_candidate_is_a_missing_candidate(self) -> None:
        with CandidateFolder(staged=False) as fixture:
            with self.assertRaises(NoCandidateError):
                accept_candidate(fixture.media, changes=_changes())


class RejectCandidateTests(unittest.TestCase):
    def test_rejecting_discards_the_candidate_and_leaves_the_image_alone(self) -> None:
        with CandidateFolder() as fixture:
            response = reject_candidate(fixture.media, changes=_changes())

            self.assertFalse(response.accepted)
            self.assertFalse(fixture.candidate.is_file())
            self.assertFalse(candidate_sidecar_path(fixture.candidate).is_file())
            with Image.open(fixture.media) as opened:
                self.assertEqual(opened.size, (32, 32))

    def test_rejecting_nothing_is_a_missing_candidate(self) -> None:
        with CandidateFolder(staged=False) as fixture:
            with self.assertRaises(NoCandidateError):
                reject_candidate(fixture.media, changes=_changes())

    def test_rejecting_discards_a_candidate_whose_source_is_gone(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            folder = Path(raw)
            media = write_image(folder / "photo.jpg", (32, 32), "red")
            candidate = write_image(folder / STAGING_DIR_NAME / "photo.png", (64, 64), "blue")
            write_candidate_sidecar(candidate, sidecar(), changes=_changes())
            media.unlink()

            # The review queue keys orphans by the staged name: the jpg is gone.
            reconstructed = folder / "photo.png"
            response = reject_candidate(reconstructed, changes=_changes())

            self.assertFalse(response.accepted)
            self.assertEqual(response.path, str(reconstructed))
            self.assertFalse(candidate.is_file())
            self.assertFalse(candidate_sidecar_path(candidate).is_file())

    def test_rejecting_an_orphan_by_the_deleted_source_path_still_finds_it(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            folder = Path(raw)
            media = write_image(folder / "photo.jpg", (32, 32), "red")
            candidate = write_image(folder / STAGING_DIR_NAME / "photo.png", (64, 64), "blue")
            media.unlink()

            response = reject_candidate(media, changes=_changes())

            self.assertFalse(response.accepted)
            self.assertFalse(candidate.is_file())


class SettleClaimTests(unittest.TestCase):
    def test_a_second_settle_on_the_same_file_is_refused(self) -> None:
        # An "accept all" batch and a single accept can otherwise publish over each other.
        with CandidateFolder() as fixture:
            with claimed_elsewhere(fixture.media, activity="settle"):
                with self.assertRaises(MediaBusyError):
                    accept_candidate(fixture.media, changes=_changes())

    def test_reject_refuses_when_candidate_is_claimed_and_closes_journal(self) -> None:
        with CandidateFolder() as fixture:
            with claimed_elsewhere(fixture.candidate, activity="stage"):
                with self.assertRaises(MediaBusyError):
                    reject_candidate(fixture.media, changes=_changes())

            reject_candidate(fixture.media, changes=_changes())
            self.assertFalse(fixture.candidate.exists())
            self.assertEqual(_changes().list_rows(folder=fixture.media.parent), [])

    def test_same_extension_accept_crash_with_stale_finishes_forward(self) -> None:
        from dataforge.assets.changes import FileStamp, os_volume_id, stamp_file

        with CandidateFolder() as fixture:
            folder = fixture.folder.resolve()
            staging = (folder / STAGING_DIR_NAME).resolve()
            media = (folder / "photo.png").resolve()
            candidate = (staging / "photo.png").resolve()
            sidecar_path = candidate_sidecar_path(candidate)
            temp_path = media.with_name(f"{media.name}{COMFY_TEMP_SUFFIX}")
            stale_path = media.with_name(f"{media.name}{COMFY_STALE_SUFFIX}")

            expected_new = candidate.read_bytes()
            before_media = stamp_file(media)
            before_cand = stamp_file(candidate)
            before_sidecar = stamp_file(sidecar_path)
            temp_path.write_bytes(expected_new)
            staged_stamp = stamp_file(temp_path)
            # Simulate crash right after moving live file to stale before placing staged file.
            media.replace(stale_path)

            changes = _changes()
            vol_folder = os_volume_id(folder) or "unknown"
            vol_staging = os_volume_id(staging) or "unknown"
            changes._ensure_table()
            changes._insert_row(
                "test-accept-stale",
                folder,
                vol_folder,
                "settle",
                "replace",
                None,
                {
                    "folders": [str(folder), str(staging)],
                    "volumes": {str(folder): vol_folder, str(staging): vol_staging},
                    "initial": {
                        str(media): before_media.to_dict(),
                        str(candidate): before_cand.to_dict(),
                        str(sidecar_path): before_sidecar.to_dict(),
                    },
                    "steps": [
                        {
                            "seq": 0,
                            "kind": "replace",
                            "status": "started",
                            "target": str(media),
                            "staged": str(temp_path),
                            "stale": str(stale_path),
                            "keep_created": False,
                            "before_target": before_media.to_dict(),
                            "staged_stamp": staged_stamp.to_dict(),
                            "after_target": None,
                        },
                        {
                            "seq": 1,
                            "kind": "trash",
                            "status": "planned",
                            "target": str(candidate),
                            "before_target": before_cand.to_dict(),
                            "after_target": FileStamp(exists=False).to_dict(),
                        },
                        {
                            "seq": 2,
                            "kind": "trash",
                            "status": "planned",
                            "target": str(sidecar_path),
                            "before_target": before_sidecar.to_dict(),
                            "after_target": FileStamp(exists=False).to_dict(),
                        },
                    ],
                    "created_dirs": [],
                },
            )

            changes.recover(wait=True)

            self.assertEqual(media.read_bytes(), expected_new)
            self.assertFalse(temp_path.exists())
            self.assertFalse(stale_path.exists())
            self.assertFalse(candidate.exists())
            self.assertFalse(sidecar_path.exists())
            self.assertEqual(changes.list_rows(folder=candidate.parent), [])


class CandidateStateTests(unittest.TestCase):
    def test_state_reports_the_record_that_produced_the_candidate(self) -> None:
        with CandidateFolder() as fixture:
            write_candidate_sidecar(
                fixture.candidate, sidecar(difference_percent=41.5), changes=_changes()
            )
            state = describe_candidate_state(fixture.media)

            self.assertTrue(state.has_candidate)
            self.assertEqual(state.candidate_path, str(fixture.candidate))
            self.assertEqual(state.preset, "upscale-2x")
            self.assertEqual(state.prompt_id, "abc123")
            self.assertEqual(state.seed, 7)
            self.assertEqual(state.difference_percent, 41.5)
            stored = read_candidate_sidecar(fixture.candidate)
            self.assertIsNotNone(stored)
            assert stored is not None
            self.assertEqual(stored.source_name, "photo.png")
            self.assertEqual(
                json.loads(candidate_sidecar_path(fixture.candidate).read_text(encoding="utf-8"))[
                    "preset"
                ],
                "upscale-2x",
            )

    def test_state_is_empty_where_nothing_is_staged(self) -> None:
        with CandidateFolder(staged=False) as fixture:
            state = describe_candidate_state(fixture.media)

            self.assertFalse(state.has_candidate)
            self.assertIsNone(state.candidate_path)
            self.assertIsNone(state.preset)

    def test_an_unreadable_record_is_ignored_rather_than_raised(self) -> None:
        with CandidateFolder() as fixture:
            candidate_sidecar_path(fixture.candidate).write_text("{not json", encoding="utf-8")

            self.assertIsNone(read_candidate_sidecar(fixture.candidate))
            # The candidate itself is still reviewable; only its provenance is lost.
            self.assertTrue(describe_candidate_state(fixture.media).has_candidate)


class DifferenceScoreTests(unittest.TestCase):
    def test_an_image_against_itself_scores_zero(self) -> None:
        image = noise_image(1)

        self.assertEqual(difference_percent(image, image), 0.0)

    def test_an_upscale_of_the_same_content_barely_registers(self) -> None:
        # A run that only added pixels must score near nothing.
        original = noise_image(1)
        upscaled = original.resize((512, 512), Image.Resampling.LANCZOS)

        self.assertLess(difference_percent(original, upscaled), 5.0)

    def test_unrelated_images_score_far_higher_than_a_upscale(self) -> None:
        original = noise_image(1)

        self.assertGreater(difference_percent(original, noise_image(2)), 25.0)


class SweepTests(unittest.TestCase):
    def test_the_sweep_drops_leftovers_a_hard_kill_left(self) -> None:
        with CandidateFolder() as fixture:
            temp = fixture.folder / f"photo.png{COMFY_TEMP_SUFFIX}"
            stale = fixture.folder / f"photo.png{COMFY_STALE_SUFFIX}"
            temp.write_bytes(b"partial")
            stale.write_bytes(b"displaced")

            sweep_comfy_temp_files(fixture.folder, changes=_changes())

            self.assertFalse(temp.exists())
            self.assertFalse(stale.exists())
            # The real files are untouched.
            self.assertTrue(fixture.media.is_file())


if __name__ == "__main__":
    unittest.main()
