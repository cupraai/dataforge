from __future__ import annotations

from testing_fixtures import isolate_test_database

isolate_test_database()

import struct
import unittest
from unittest.mock import patch

from PIL import Image

from dataforge.assets.probe.dimensions import (
    _image_dimensions,
    _track_dimensions,
    media_dimensions,
    media_info,
)
from testing_fixtures import (
    TempMediaFolder,
    clear_stat_cache,
    unreadable_files,
    write_gif,
    write_image,
    write_jpeg,
    write_media,
    write_mp4_video,
    write_sysprompt,
    write_wav,
)


def _stat_args(path):
    stat = path.stat()
    return stat.st_mtime_ns, stat.st_size


def _info(path, media_type: str):
    return media_info(path, media_type, *_stat_args(path))


def _dimensions(path, media_type: str):
    return media_dimensions(path, media_type, *_stat_args(path))


class ImageDimensionTests(unittest.TestCase):
    def setUp(self) -> None:
        clear_stat_cache()

    def test_reads_png_jpeg_and_gif(self) -> None:
        with TempMediaFolder() as root:
            png = write_media(root, "photo.png", width=800, height=600)
            jpeg = write_jpeg(root, "beach.jpg", width=320, height=240)
            gif = write_gif(root, "loop.gif", width=120, height=90)

            self.assertEqual(_dimensions(png, "image"), (800, 600))
            self.assertEqual(_dimensions(jpeg, "image"), (320, 240))
            self.assertEqual(_dimensions(gif, "gif"), (120, 90))
            info = _info(png, "image")
            self.assertIsNone(info.duration)
            self.assertIsNone(info.has_audio)

    def test_reads_webp_and_bmp(self) -> None:
        with TempMediaFolder() as root:
            webp = write_image(root, "photo.webp", width=640, height=360)
            bmp = write_image(root, "photo.bmp", width=200, height=100)

            self.assertEqual(_dimensions(webp, "image"), (640, 360))
            self.assertEqual(_dimensions(bmp, "image"), (200, 100))

    def test_returns_none_for_a_malformed_image(self) -> None:
        with TempMediaFolder() as root:
            truncated = root / "truncated.png"
            truncated.write_bytes(b"\x89PNG\r\n\x1a\n")

            self.assertIsNone(_dimensions(truncated, "image"))

    def test_returns_none_for_a_missing_file(self) -> None:
        with TempMediaFolder() as root:
            missing = root / "gone.png"

            self.assertIsNone(media_dimensions(missing, "image", 0, 0))

    def test_returns_none_for_a_type_without_pixels(self) -> None:
        with TempMediaFolder() as root:
            sysprompt = write_sysprompt(root, "# A system prompt.")

            self.assertIsNone(_dimensions(sysprompt, "sysprompt"))


class VideoDimensionTests(unittest.TestCase):
    def setUp(self) -> None:
        clear_stat_cache()

    def test_reads_the_track_header(self) -> None:
        with TempMediaFolder() as root:
            video = write_mp4_video(root, width=1920, height=1080)

            self.assertEqual(_dimensions(video, "video"), (1920, 1080))

    def test_reads_a_64_bit_track_header(self) -> None:
        with TempMediaFolder() as root:
            video = write_mp4_video(root, width=1280, height=720, tkhd_version=1)

            self.assertEqual(_dimensions(video, "video"), (1280, 720))

    def test_finds_a_header_written_after_the_sample_data(self) -> None:
        with TempMediaFolder() as root:
            video = write_mp4_video(root, width=720, height=1280, trailing_moov=True)

            self.assertEqual(_dimensions(video, "video"), (720, 1280))

    def test_reads_the_rest_of_the_mp4_family(self) -> None:
        with TempMediaFolder() as root:
            mov = write_mp4_video(root, "clip.mov", width=1440, height=1080)
            m4v = write_mp4_video(root, "clip.m4v", width=640, height=480)

            self.assertEqual(_dimensions(mov, "video"), (1440, 1080))
            self.assertEqual(_dimensions(m4v, "video"), (640, 480))

    def test_returns_none_for_a_container_that_is_not_isobmff(self) -> None:
        """A matroska or avi file has no box structure to walk, so it is not opened."""
        with TempMediaFolder() as root:
            for name in ("clip.mkv", "clip.avi", "clip.wmv", "clip.flv"):
                with self.subTest(name=name):
                    # Only the suffix decides, so MP4 bytes under another name come back empty.
                    disguised = write_mp4_video(
                        root,
                        name,
                        width=1920,
                        height=1080,
                        sample_count=54,
                        timescale=10,
                        sample_delta=1,
                        audio=True,
                    )
                    self.assertIsNone(_dimensions(disguised, "video"))
                    info = _info(disguised, "video")
                    self.assertIsNone(info.duration)
                    self.assertIsNone(info.has_audio)

    def test_returns_none_when_the_file_carries_no_header(self) -> None:
        with TempMediaFolder() as root:
            headerless = root / "headerless.mp4"
            headerless.write_bytes(b"\x00\x00\x00\x10ftypisom\x00\x00\x02\x00")

            self.assertIsNone(_dimensions(headerless, "video"))

    def test_returns_none_for_a_truncated_file(self) -> None:
        with TempMediaFolder() as root:
            video = write_mp4_video(root)
            video.write_bytes(video.read_bytes()[:12])

            self.assertIsNone(_dimensions(video, "video"))

    def test_rejects_extended_64_bit_moov_box_shorter_than_its_header(self) -> None:
        """A 64-bit box with length 8..15 must not compute a negative read size."""
        from dataforge.assets.probe.dimensions import _iter_boxes, _read_moov

        with TempMediaFolder() as root:
            for extended_size in (8, 15):
                with self.subTest(extended_size=extended_size):
                    crafted = root / f"crafted-{extended_size}.mp4"
                    # size=1 (64-bit), type=moov, extended_size < 16 header bytes, trailing data.
                    raw = b"\x00\x00\x00\x01moov" + extended_size.to_bytes(8, "big") + b"\x00" * 64
                    crafted.write_bytes(raw)

                    with crafted.open("rb") as handle:
                        self.assertIsNone(_read_moov(handle, len(raw)))
                    self.assertEqual(list(_iter_boxes(raw, 0, len(raw))), [])
                    self.assertIsNone(_dimensions(crafted, "video"))


class VideoDurationTests(unittest.TestCase):
    def setUp(self) -> None:
        clear_stat_cache()

    def test_reads_seconds_from_the_media_header(self) -> None:
        with TempMediaFolder() as root:
            video = write_mp4_video(root, sample_count=54, timescale=10, sample_delta=1)

            info = _info(video, "video")
            self.assertEqual(info.duration, 5.4)
            self.assertEqual(info.frame_rate, 10.0)

    def test_reads_ntsc_frame_rate_from_stts(self) -> None:
        with TempMediaFolder() as root:
            video = write_mp4_video(root, sample_count=120, timescale=30_000, sample_delta=1_001)

            self.assertAlmostEqual(_info(video, "video").frame_rate or 0, 30_000 / 1_001, places=5)


class AudioTrackTests(unittest.TestCase):
    def setUp(self) -> None:
        clear_stat_cache()

    def test_a_sound_track_is_found_beside_the_picture_track(self) -> None:
        with TempMediaFolder() as root:
            video = write_mp4_video(root, "loud.mp4", audio=True)

            self.assertTrue(_info(video, "video").has_audio)

    def test_a_picture_only_clip_reports_no_audio(self) -> None:
        with TempMediaFolder() as root:
            video = write_mp4_video(root, "silent.mp4")

            self.assertIs(_info(video, "video").has_audio, False)


class DimensionCacheTests(unittest.TestCase):
    def setUp(self) -> None:
        clear_stat_cache()

    def tearDown(self) -> None:
        clear_stat_cache()

    def test_rereads_only_after_the_file_changes(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png", width=800, height=600)
            stat = media.stat()

            self.assertEqual(_dimensions(media, "image"), (800, 600))

            # Same stat, different bytes: the memo answers, keeping repeat listings off the disk.
            media.write_bytes(write_media(root, "other.png", width=64, height=48).read_bytes())
            self.assertEqual(
                media_dimensions(media, "image", stat.st_mtime_ns, stat.st_size),
                (800, 600),
            )

            self.assertEqual(_dimensions(media, "image"), (64, 48))

    def test_a_file_that_could_not_be_read_is_read_again(self) -> None:
        # Unchanged stat, readable again: a locked file must not be remembered as headerless.
        with TempMediaFolder() as root:
            files = {
                "image": write_media(root, "photo.png", width=800, height=600),
                "video": write_mp4_video(root, "clip.mp4"),
                "audio": write_wav(root, "voice.wav", seconds=2.0),
            }

            for media_type, path in files.items():
                with self.subTest(media_type):
                    with unreadable_files():
                        locked = _info(path, media_type)
                    recovered = _info(path, media_type)

                    self.assertNotEqual(recovered, locked)

    def test_mp4_tkhd_rotation_matrix_swaps_quarter_turn_dimensions(self) -> None:
        def build_tkhd(a: int, b: int, c: int, d: int, width: int, height: int) -> bytes:
            header = b"\x00\x00\x00\x03" + b"\x00" * 20 + b"\x00" * 16
            matrix = struct.pack(">iiiiiiiii", a, b, 0, c, d, 0, 0, 0, 0x40000000)
            dims = struct.pack(">II", width << 16, height << 16)
            return header + matrix + dims

        one = 0x00010000
        upright = build_tkhd(one, 0, 0, one, 1920, 1080)
        rot90 = build_tkhd(0, one, -one, 0, 1920, 1080)
        rot270 = build_tkhd(0, -one, one, 0, 1920, 1080)

        self.assertEqual(_track_dimensions(upright, 0, len(upright)), (1920, 1080))
        self.assertEqual(_track_dimensions(rot90, 0, len(rot90)), (1080, 1920))
        self.assertEqual(_track_dimensions(rot270, 0, len(rot270)), (1080, 1920))

    def test_decompression_bomb_returns_none_for_image_dimensions(self) -> None:
        with TempMediaFolder() as root:
            img = write_image(root, "bomb.png", width=8, height=8)
            with patch(
                "dataforge.assets.probe.dimensions.Image.open",
                side_effect=Image.DecompressionBombError("bomb"),
            ):
                self.assertIsNone(_image_dimensions(img))


if __name__ == "__main__":
    unittest.main()
