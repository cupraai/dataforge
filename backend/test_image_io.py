from __future__ import annotations

import unittest

from PIL import Image

from image_io import AnimatedImageError, is_animated_webp, refuse_animated_webp
from testing_fixtures import TempMediaFolder, write_animated_webp


class AnimatedWebpDetectionTests(unittest.TestCase):
    def test_an_animated_webp_is_told_from_still_ones(self) -> None:
        with TempMediaFolder() as root:
            animated = write_animated_webp(root)
            simple = root / "simple.webp"
            Image.new("RGB", (16, 16), (1, 2, 3)).save(simple)
            # Alpha makes Pillow write an extended (VP8X) file, without the animation flag.
            extended = root / "extended.webp"
            Image.new("RGBA", (16, 16), (1, 2, 3, 100)).save(extended)

            self.assertTrue(is_animated_webp(animated))
            self.assertFalse(is_animated_webp(simple))
            self.assertFalse(is_animated_webp(extended))

    def test_the_content_decides_not_the_name(self) -> None:
        """Edits read the backup, whose suffix is not .webp."""
        with TempMediaFolder() as root:
            backup = write_animated_webp(root).rename(root / "loop.webp.bak")

            self.assertTrue(is_animated_webp(backup))

    def test_a_short_missing_or_foreign_file_is_not_animated(self) -> None:
        with TempMediaFolder() as root:
            short = root / "short.webp"
            short.write_bytes(b"RIFF\x00\x00\x00\x00WEBPVP8X")
            png = root / "photo.png"
            Image.new("RGB", (8, 8)).save(png)

            self.assertFalse(is_animated_webp(short))
            self.assertFalse(is_animated_webp(root / "missing.webp"))
            self.assertFalse(is_animated_webp(png))

    def test_refusing_names_the_way_out(self) -> None:
        with TempMediaFolder() as root:
            with self.assertRaisesRegex(AnimatedImageError, "Convert it to MP4"):
                refuse_animated_webp(write_animated_webp(root))


if __name__ == "__main__":
    unittest.main()
