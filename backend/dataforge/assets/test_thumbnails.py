from __future__ import annotations

from testing_fixtures import isolate_test_database

isolate_test_database()

import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image

from dataforge.assets.media_cache import (
    ADTS_PLAYBACK_SUFFIX,
    PARTIAL_SUFFIX,
    MediaCache,
    ThumbnailError,
    ThumbnailUnavailableError,
    get_thumbnail_cache_dir,
    prune_thumbnail_cache,
)
from dataforge.assets.thumbnails import (
    _GENERATION_LOCK_STRIPES,
    WAVEFORM_ASPECT,
    ThumbnailService,
    _render_display_image,
    _render_image_thumbnail,
    _video_thumbnail_commands,
    clear_thumbnail_cache,
    thumbnail_cache_path,
    thumbnail_cache_stats,
)
from dataforge.platform.ffmpeg.binary import ffmpeg_path
from testing_fixtures import (
    CacheFolderTestCase,
    TempMediaFolder,
    get_test_context,
    make_png_bytes,
    write_flac,
    write_gif,
    write_image,
    write_media,
    write_mp3,
    write_mp4_video,
    write_safetensors,
    write_wav,
)


def _thumbs() -> ThumbnailService:
    return get_test_context().thumbnails


class ThumbnailGenerationTests(CacheFolderTestCase):
    def test_generates_webp_thumbnail_for_images(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, width=640, height=480)

            thumbnail = _thumbs().get_or_create_thumbnail(media, 200)

            self.assertTrue(thumbnail.is_file())
            with Image.open(thumbnail) as image:
                self.assertEqual(image.format, "WEBP")
                self.assertLessEqual(image.width, 200)

    def test_preserves_alpha_in_transparent_image_thumbnails(self) -> None:
        with TempMediaFolder() as root:
            media = root / "sticker.png"
            source = Image.new("RGBA", (128, 128), (0, 0, 0, 0))
            for x in range(32, 96):
                for y in range(32, 96):
                    source.putpixel((x, y), (40, 180, 220, 255))
            source.save(media, format="PNG")

            thumbnail = _thumbs().get_or_create_thumbnail(media, 64)

            with Image.open(thumbnail) as image:
                self.assertEqual(image.format, "WEBP")
                self.assertEqual(image.mode, "RGBA")
                self.assertEqual(image.getchannel("A").getextrema(), (0, 255))

    def test_generation_locks_stay_bounded_across_many_keys(self) -> None:
        thumbnails = ThumbnailService(media_cache=MediaCache(settings=get_test_context().settings))
        locks = {id(thumbnails._generation_lock(f"key-{index}")) for index in range(1000)}
        self.assertLessEqual(len(locks), _GENERATION_LOCK_STRIPES)

    def test_reuses_cached_thumbnail_until_source_changes(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, width=320, height=240)
            first = _thumbs().get_or_create_thumbnail(media, 160)
            second = _thumbs().get_or_create_thumbnail(media, 160)

            self.assertEqual(first, second)
            self.assertEqual(first, thumbnail_cache_path(media, 160))

            media.write_bytes(make_png_bytes(width=128, height=96))
            third = _thumbs().get_or_create_thumbnail(media, 160)

            self.assertNotEqual(first, third)

    def test_creates_cache_directory_on_first_thumbnail(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root)
            cache_dir = get_thumbnail_cache_dir()
            if cache_dir.exists():
                for child in cache_dir.rglob("*"):
                    if child.is_file():
                        child.unlink()
                for child in sorted(cache_dir.rglob("*"), reverse=True):
                    if child.is_dir():
                        child.rmdir()

            thumbnail = _thumbs().get_or_create_thumbnail(media, 200)

            self.assertTrue(cache_dir.is_dir())
            self.assertTrue(thumbnail.is_file())
            self.assertEqual(thumbnail, thumbnail_cache_path(media, 200))
            self.assertEqual(thumbnail.parent.parent, cache_dir)

    def test_gif_thumbnail_uses_pillow_rather_than_ffmpeg(self) -> None:
        with TempMediaFolder() as root:
            media = write_gif(root, "loop.gif", frames=8)

            # If a GIF ever reached the video branch this would raise instead.
            with patch("dataforge.assets.thumbnails.ffmpeg_path", return_value=None):
                thumbnail = _thumbs().get_or_create_thumbnail(media, 200)

            self.assertEqual(thumbnail.suffix, ".webp")
            self.assertGreater(thumbnail.stat().st_size, 0)

    def test_webp_and_bmp_thumbnails_use_pillow_rather_than_ffmpeg(self) -> None:
        with TempMediaFolder() as root:
            for name in ("photo.webp", "photo.bmp"):
                with self.subTest(name=name):
                    media = write_image(root, name, width=640, height=480)

                    # Reaching the video branch would raise without ffmpeg.
                    with patch("dataforge.assets.thumbnails.ffmpeg_path", return_value=None):
                        thumbnail = _thumbs().get_or_create_thumbnail(media, 200)

                    with Image.open(thumbnail) as image:
                        self.assertEqual(image.format, "WEBP")
                        self.assertLessEqual(image.width, 200)

    def test_every_video_container_takes_the_ffmpeg_branch(self) -> None:
        with TempMediaFolder() as root:
            for name in ("clip.mp4", "clip.avi", "clip.mov", "clip.mkv", "clip.wmv", "clip.flv"):
                with self.subTest(name=name):
                    video = write_mp4_video(root, name)

                    with patch("dataforge.assets.thumbnails.ffmpeg_path", return_value=None):
                        with self.assertRaisesRegex(Exception, "ffmpeg"):
                            _thumbs().get_or_create_thumbnail(video, 200)

    def test_video_thumbnail_targets_first_frame(self) -> None:
        commands = _video_thumbnail_commands(Path("clip.mp4"), Path("thumb.webp"), 200)

        self.assertEqual(commands[0][:2], ["-i", "clip.mp4"])
        for command in commands:
            for index, arg in enumerate(command):
                if arg == "-ss":
                    self.assertEqual(command[index + 1], "0", command)

    def test_video_thumbnail_publishes_extracted_frame(self) -> None:
        with TempMediaFolder() as root:
            video = write_mp4_video(root)

            def _fake_render(_source: Path, destination: Path, _width: int) -> None:
                destination.write_bytes(b"\xff\xd8" + b"\x00" * 64)

            with patch(
                "dataforge.assets.thumbnails._render_video_thumbnail", side_effect=_fake_render
            ):
                thumbnail = _thumbs().get_or_create_thumbnail(video, 200)

            self.assertTrue(thumbnail.is_file())
            self.assertGreater(thumbnail.stat().st_size, 0)


class NewImageFormatTests(CacheFolderTestCase):
    def test_thumbnails_every_pillow_only_format(self) -> None:
        for name, image_format in (("a.heic", "HEIF"), ("a.avif", "AVIF"), ("a.tiff", "TIFF")):
            with self.subTest(name=name), TempMediaFolder() as root:
                media = root / name
                Image.new("RGB", (320, 240), (10, 120, 200)).save(media, format=image_format)

                with Image.open(_thumbs().get_or_create_thumbnail(media, 160)) as image:
                    self.assertEqual((image.format, image.size), ("WEBP", (160, 120)))

    def test_display_rendition_keeps_transparency_and_applies_orientation(self) -> None:
        with TempMediaFolder() as root:
            media = root / "turned.tiff"
            # 274 is Orientation; 6 turns the stored frame a quarter turn.
            Image.new("RGBA", (40, 20), (0, 200, 0, 128)).save(
                media, format="TIFF", tiffinfo={274: 6}, compression="tiff_lzw"
            )

            with Image.open(_thumbs().get_or_create_display_image(media)) as image:
                self.assertEqual((image.size, image.mode), ((20, 40), "RGBA"))
                self.assertEqual(image.getpixel((5, 5))[3], 128)

    def test_sixteen_bit_grey_is_scaled_not_clipped(self) -> None:
        with TempMediaFolder() as root:
            media = root / "deep.tiff"
            Image.new("I;16", (16, 16), 32768).save(media, format="TIFF")

            with Image.open(_thumbs().get_or_create_display_image(media)) as image:
                red, green, blue = image.convert("RGB").getpixel((8, 8))
            self.assertTrue(all(120 <= channel <= 136 for channel in (red, green, blue)))

    def test_display_rendition_is_cached_and_evicted_with_thumbnails(self) -> None:
        with TempMediaFolder() as root:
            media = root / "scan.tiff"
            Image.new("RGB", (32, 32)).save(media, format="TIFF")

            rendition = _thumbs().get_or_create_display_image(media)

            self.assertEqual(rendition, _thumbs().get_or_create_display_image(media))
            self.assertNotEqual(rendition, _thumbs().get_or_create_thumbnail(media, 64))
            clear_thumbnail_cache()
            self.assertFalse(rendition.exists())


class ModelThumbnailTests(CacheFolderTestCase):
    def test_a_model_has_no_thumbnail_and_never_reaches_ffmpeg(self) -> None:
        with TempMediaFolder() as root:
            model = write_safetensors(root)
            with patch("dataforge.assets.thumbnails._render_video_thumbnail") as render:
                with self.assertRaises(ThumbnailUnavailableError):
                    _thumbs().get_or_create_thumbnail(model, 200)

            render.assert_not_called()


class AudioWaveformThumbnailTests(CacheFolderTestCase):
    def test_audio_thumbnail_requires_ffmpeg(self) -> None:
        with TempMediaFolder() as root:
            for media in (write_wav(root), write_mp3(root)):
                with self.subTest(name=media.name):
                    with patch("dataforge.assets.thumbnails.ffmpeg_path", return_value=None):
                        with self.assertRaisesRegex(Exception, "ffmpeg"):
                            _thumbs().get_or_create_thumbnail(media, 200)

    @unittest.skipUnless(ffmpeg_path(), "ffmpeg is not available")
    def test_audio_renders_a_tintable_waveform(self) -> None:
        with TempMediaFolder() as root:
            for media in (write_wav(root), write_flac(root)):
                with self.subTest(name=media.name):
                    thumbnail = _thumbs().get_or_create_thumbnail(media, 200)

                    with Image.open(thumbnail) as image:
                        self.assertEqual(image.format, "WEBP")
                        self.assertEqual(image.size, (200, round(200 / WAVEFORM_ASPECT)))
                        # The frontend masks with alpha; the wave needs a clear ground.
                        alpha = image.convert("RGBA").getchannel("A")
                        self.assertEqual(alpha.getextrema(), (0, 255))


class ThumbnailCachePruneTests(CacheFolderTestCase):
    def test_keeps_everything_while_the_cache_fits(self) -> None:
        kept = self.write_thumbnail("aa" * 8, 100, used_at=1_000)

        self.assertEqual(prune_thumbnail_cache(budget_bytes=1000), 0)
        self.assertTrue(kept.is_file())

    def test_evicts_least_recently_used_until_the_budget_is_met(self) -> None:
        oldest = self.write_thumbnail("aa" * 8, 100, used_at=1_000)
        middle = self.write_thumbnail("bb" * 8, 100, used_at=2_000)
        newest = self.write_thumbnail("cc" * 8, 100, used_at=3_000)

        reclaimed = prune_thumbnail_cache(budget_bytes=150)

        self.assertEqual(reclaimed, 200)
        self.assertFalse(oldest.is_file())
        self.assertFalse(middle.is_file())
        self.assertTrue(newest.is_file())

    def test_a_budget_of_zero_turns_pruning_off(self) -> None:
        """An explicit 0 means "never delete my thumbnails", not "delete them all"."""
        kept = self.write_thumbnail("aa" * 8, 100, used_at=1_000)

        self.assertEqual(prune_thumbnail_cache(budget_bytes=0), 0)
        self.assertTrue(kept.is_file())

    def test_pruning_an_empty_cache_is_harmless(self) -> None:
        self.assertEqual(prune_thumbnail_cache(budget_bytes=10), 0)


class ThumbnailCacheClearTests(CacheFolderTestCase):
    def test_stats_count_every_thumbnail(self) -> None:
        self.write_thumbnail("aa" * 8, 100, used_at=1_000)
        self.write_thumbnail("bb" * 8, 50, used_at=2_000)

        stats = thumbnail_cache_stats()

        self.assertEqual((stats.file_count, stats.size_bytes), (2, 150))
        self.assertEqual(stats.directory, str(get_thumbnail_cache_dir()))

    def test_clearing_removes_every_thumbnail_but_keeps_the_folder(self) -> None:
        first = self.write_thumbnail("aa" * 8, 100, used_at=1_000)
        second = self.write_thumbnail("bb" * 8, 50, used_at=2_000)
        adts = self.write_thumbnail("cc" * 8, 75, used_at=3_000, suffix=ADTS_PLAYBACK_SUFFIX)

        cleared = clear_thumbnail_cache()

        self.assertEqual((cleared.removed_files, cleared.freed_bytes), (3, 225))
        self.assertFalse(first.exists())
        self.assertFalse(second.exists())
        self.assertFalse(adts.exists())
        self.assertTrue(get_thumbnail_cache_dir().is_dir())

    def test_clearing_leaves_a_render_in_progress_alone(self) -> None:
        partial = self.write_thumbnail("render", 100, used_at=1_000, suffix=PARTIAL_SUFFIX)

        cleared = clear_thumbnail_cache()

        self.assertEqual(cleared.removed_files, 0)
        self.assertTrue(partial.is_file())

    def test_a_thumbnail_that_cannot_be_deleted_is_not_counted(self) -> None:
        self.write_thumbnail("aa" * 8, 100, used_at=1_000)

        with patch.object(Path, "unlink", side_effect=FileNotFoundError):
            cleared = clear_thumbnail_cache()

        self.assertEqual((cleared.removed_files, cleared.freed_bytes), (0, 0))

    def test_a_missing_cache_folder_reads_as_empty(self) -> None:
        with patch.dict("os.environ", {"DATAFORGE_THUMBNAIL_CACHE": str(self.cache_dir / "gone")}):
            self.assertEqual(thumbnail_cache_stats().file_count, 0)
            self.assertEqual(clear_thumbnail_cache().removed_files, 0)

    def test_decompression_bomb_raises_thumbnail_error(self) -> None:
        with TempMediaFolder() as root:
            img = write_image(root, "bomb.png", width=8, height=8)
            with patch(
                "dataforge.assets.thumbnails.Image.open",
                side_effect=Image.DecompressionBombError("bomb"),
            ):
                with self.assertRaises(ThumbnailError):
                    _render_image_thumbnail(img, root / "thumb.webp", 64)
                with self.assertRaises(ThumbnailError):
                    _render_display_image(img, root / "disp.webp")


if __name__ == "__main__":
    unittest.main()
