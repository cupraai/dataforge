from __future__ import annotations

import struct
import unittest
import wave
from pathlib import Path

from PIL import Image

from dataforge.assets.media_cache import MediaCache
from dataforge.modules.timeline.media import WAVEFORM_HEIGHT, waveform
from dataforge.platform.ffmpeg.binary import ffmpeg_path
from testing_fixtures import CacheFolderTestCase, TempMediaFolder, get_test_context


def write_left_only(root: Path, seconds: float) -> Path:
    """Stereo: a loud square wave on the left, silence on the right."""
    media = root / "left.wav"
    rate = 8000
    loud, quiet = struct.pack("<h", 12000), struct.pack("<h", -12000)
    silent = struct.pack("<h", 0)
    frames = b"".join(
        (loud if (index // 8) % 2 == 0 else quiet) + silent
        for index in range(round(rate * seconds))
    )
    with wave.open(str(media), "wb") as handle:
        handle.setnchannels(2)
        handle.setsampwidth(2)
        handle.setframerate(rate)
        handle.writeframes(frames)
    return media


def drawn(image: Image.Image, box: tuple[int, int, int, int]) -> bool:
    """Whether any of ``box`` is painted; the wave is white on a clear ground."""
    return image.convert("RGBA").getchannel("A").crop(box).getbbox() is not None


@unittest.skipUnless(ffmpeg_path(), "ffmpeg is not available")
class WaveformTileTests(CacheFolderTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.media_cache = MediaCache(settings=get_test_context().settings)

    def test_each_channel_has_its_own_lane(self) -> None:
        with TempMediaFolder() as root:
            media = write_left_only(root, seconds=2)

            # Asked at the pixel size the timeline draws it, so the browser never stretches it.
            tile = waveform(
                ffmpeg_path() or "", media, 0.5, 1.0, 128, 34, media_cache=self.media_cache
            )

            with Image.open(tile) as image:
                self.assertEqual(image.size, (128, 34))
                self.assertTrue(drawn(image, (0, 0, 128, 17)))
                self.assertFalse(drawn(image, (0, 19, 128, 34)))

    def test_channels_can_share_one_lane(self) -> None:
        with TempMediaFolder() as root:
            media = write_left_only(root, seconds=2)

            tile = waveform(
                ffmpeg_path() or "",
                media,
                0.5,
                1.0,
                128,
                34,
                combined=True,
                media_cache=self.media_cache,
            )

            with Image.open(tile) as image:
                self.assertTrue(drawn(image, (0, 0, 128, 16)))
                self.assertTrue(drawn(image, (0, 18, 128, 34)))

    def test_a_stretch_past_the_end_keeps_its_scale_and_is_silent_there(self) -> None:
        with TempMediaFolder() as root:
            media = write_left_only(root, seconds=1)

            # One second of a file that holds half a second from here: the left half only.
            tile = waveform(ffmpeg_path() or "", media, 0.5, 1.0, 128, media_cache=self.media_cache)

            with Image.open(tile) as image:
                self.assertTrue(drawn(image, (4, 0, 60, WAVEFORM_HEIGHT)))
                self.assertFalse(drawn(image, (70, 0, 128, WAVEFORM_HEIGHT)))


if __name__ == "__main__":
    unittest.main()
