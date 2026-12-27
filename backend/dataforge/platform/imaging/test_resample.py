from __future__ import annotations

import unittest

import numpy as np
from PIL import Image

from dataforge.platform.imaging.resample import fitted_image


def striped(width: int = 64, height: int = 16) -> Image.Image:
    """One-pixel black and white columns: the pattern gamma-space averaging darkens most."""
    pixels = np.zeros((height, width, 4), dtype=np.uint8)
    pixels[:, ::2, :3] = 255
    pixels[..., 3] = 255
    return Image.fromarray(pixels)


class ShrinkTests(unittest.TestCase):
    def test_averages_light_not_sRGB_values(self) -> None:
        shrunk = fitted_image(striped(), (32, 8))

        # Half of the light is sRGB 188; averaging the encoded values would give 128.
        red, green, blue, alpha = shrunk.getpixel((16, 4))
        self.assertAlmostEqual(red, 188, delta=2)
        self.assertEqual((red, alpha), (blue, 255))
        self.assertEqual(green, red)

    def test_a_transparent_pixel_lends_no_colour_to_its_neighbour(self) -> None:
        pixels = np.zeros((16, 64, 4), dtype=np.uint8)
        pixels[:, :32] = (255, 0, 0, 0)
        pixels[:, 32:] = (0, 0, 255, 255)

        shrunk = np.asarray(fitted_image(Image.fromarray(pixels), (32, 8)))

        visible = shrunk[..., 3] > 0
        self.assertTrue(visible.any())
        self.assertEqual(int(shrunk[..., 0][visible].max()), 0)

    def test_alpha_is_resampled_as_coverage_not_as_light(self) -> None:
        image = Image.new("RGBA", (64, 32), (200, 100, 50, 128))

        shrunk = fitted_image(image, (32, 16))

        self.assertEqual(shrunk.getpixel((16, 8)), (200, 100, 50, 128))

    def test_covers_the_target_and_trims_the_overhang_from_the_centre(self) -> None:
        pixels = np.zeros((150, 400, 4), dtype=np.uint8)
        pixels[..., 3] = 255
        pixels[:, :20, 0] = 255

        shrunk = fitted_image(Image.fromarray(pixels), (224, 96))

        self.assertEqual(shrunk.size, (224, 96))
        # 25 px are trimmed from each side, so the 20 px red band is gone.
        self.assertLess(shrunk.getpixel((0, 48))[0], 8)

    def test_keeps_the_profile_and_density(self) -> None:
        image = striped()
        image.info.update({"icc_profile": b"profile", "dpi": (300, 300)})

        shrunk = fitted_image(image, (32, 8))

        self.assertEqual((shrunk.info["icc_profile"], shrunk.info["dpi"]), (b"profile", (300, 300)))


class EnlargeTests(unittest.TestCase):
    def test_enlarges_to_the_target(self) -> None:
        enlarged = fitted_image(striped(32, 8), (96, 24))

        self.assertEqual((enlarged.size, enlarged.mode), ((96, 24), "RGBA"))

    def test_keeps_the_profile(self) -> None:
        image = striped(32, 8)
        image.info["icc_profile"] = b"profile"

        self.assertEqual(fitted_image(image, (64, 16)).info["icc_profile"], b"profile")


class OtherModeTests(unittest.TestCase):
    def test_an_rgb_image_keeps_its_mode(self) -> None:
        shrunk = fitted_image(Image.new("RGB", (64, 32), (10, 20, 30)), (32, 16))

        self.assertEqual((shrunk.size, shrunk.mode), ((32, 16), "RGB"))


if __name__ == "__main__":
    unittest.main()
