from __future__ import annotations

from testing_fixtures import isolate_test_database

isolate_test_database()

import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image, ImageStat, PngImagePlugin
from pydantic import ValidationError

import edit_sidecars
import image_edit
import schemas
from automation.strip_metadata import iter_png_chunks, strip_file_metadata
from media_claims import claim
from schemas import (
    AutoAdjust,
    ColorAdjust,
    EditCropRect,
    ImageEditSpec,
    MaskRegion,
    SizeFit,
    StyleEffect,
)
from testing_fixtures import (
    TempMediaFolder,
    make_png_bytes,
    write_image,
    write_jpeg,
    write_media,
)

RED = (255, 0, 0)
GREEN = (0, 255, 0)
BLUE = (0, 0, 255)
YELLOW = (255, 255, 0)

WIDTH = 40
HEIGHT = 20


def corner_marked(width: int = WIDTH, height: int = HEIGHT) -> Image.Image:
    """Four identifiable corners; not square, so a shape-keeping rotation fails."""
    image = Image.new("RGB", (width, height), (10, 10, 10))
    image.putpixel((0, 0), RED)
    image.putpixel((width - 1, 0), GREEN)
    image.putpixel((width - 1, height - 1), BLUE)
    image.putpixel((0, height - 1), YELLOW)
    return image


def graded(width: int = WIDTH, height: int = HEIGHT) -> Image.Image:
    """Every pixel differs from its neighbours, so a blur or a mosaic flattens something visible."""
    image = Image.new("RGB", (width, height))
    for x in range(width):
        for y in range(height):
            image.putpixel((x, y), (x * 6 % 256, y * 12 % 256, (x + y) * 3 % 256))
    return image


def _rgb(pixels: Image.Image, xy: tuple[int, int]) -> tuple[int, ...]:
    """getpixel's width follows the mode, which the stub cannot read off the convert() above."""
    value = pixels.getpixel(xy)
    assert isinstance(value, tuple)
    return value


def columns(image: Image.Image, row: int = 0) -> list[tuple[int, ...]]:
    pixels = image.convert("RGB")
    return [_rgb(pixels, (x, row)) for x in range(image.width)]


def png_zlib_level(path: Path) -> int:
    """The FLEVEL bits of the first IDAT's zlib header; 3 means zlib's slowest levels."""
    data = path.read_bytes()
    offset = 8
    while offset < len(data):
        length = int.from_bytes(data[offset : offset + 4], "big")
        if data[offset + 4 : offset + 8] == b"IDAT":
            return data[offset + 9] >> 6
        offset += 12 + length
    raise AssertionError(f"{path.name} has no IDAT chunk")


ORIENTATION_TAG = 0x0112
ARTIST_TAG = 0x013B

WORKFLOW_TEXT = {"prompt": '{"1": {"class_type": "KSampler"}}', "workflow": '{"nodes": []}'}

#: Turned a quarter like the EXIF below, beside a field that has to survive.
TURNED_XMP = (
    b'<x:xmpmeta xmlns:x="adobe:ns:meta/">'
    b'<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
    b'<rdf:Description xmlns:tiff="http://ns.adobe.com/tiff/1.0/" '
    b'xmlns:dc="http://purl.org/dc/elements/1.1/" tiff:Orientation="6" dc:format="image/sample"/>'
    b"</rdf:RDF></x:xmpmeta>"
)


def turned_exif() -> Image.Exif:
    exif = Image.Exif()
    exif[ORIENTATION_TAG] = 6
    exif[ARTIST_TAG] = "Sample Artist"
    return exif


def png_text_chunks(path: Path) -> list[tuple[bytes, bytes]]:
    return [
        (chunk_type, chunk[8:-4])
        for chunk_type, chunk in iter_png_chunks(path.read_bytes())
        if chunk_type in {b"tEXt", b"zTXt", b"iTXt"}
    ]


def corners(image: Image.Image) -> tuple[tuple[int, ...], ...]:
    """Top-left, top-right, bottom-right, bottom-left - clockwise from the top-left."""
    width, height = image.size
    pixels = image.convert("RGB")
    return (
        _rgb(pixels, (0, 0)),
        _rgb(pixels, (width - 1, 0)),
        _rgb(pixels, (width - 1, height - 1)),
        _rgb(pixels, (0, height - 1)),
    )


class RenderRotationTests(unittest.TestCase):
    def test_no_rotation_leaves_every_corner_where_it_was(self) -> None:
        result = image_edit.render_image_edit(corner_marked(), ImageEditSpec())

        self.assertEqual(result.size, (WIDTH, HEIGHT))
        self.assertEqual(corners(result), (RED, GREEN, BLUE, YELLOW))

    def test_ninety_degrees_turns_clockwise_and_swaps_the_frame(self) -> None:
        """Pillow's ROTATE_90 turns the other way; the spec means what the arrow shows."""
        result = image_edit.render_image_edit(corner_marked(), ImageEditSpec(rotate=90))

        self.assertEqual(result.size, (HEIGHT, WIDTH))
        # The top-left corner swings round to the top-right.
        self.assertEqual(corners(result), (YELLOW, RED, GREEN, BLUE))

    def test_a_hundred_and_eighty_degrees_keeps_the_frame_and_opposes_every_corner(self) -> None:
        result = image_edit.render_image_edit(corner_marked(), ImageEditSpec(rotate=180))

        self.assertEqual(result.size, (WIDTH, HEIGHT))
        self.assertEqual(corners(result), (BLUE, YELLOW, RED, GREEN))

    def test_two_hundred_and_seventy_degrees_is_the_other_quarter_turn(self) -> None:
        result = image_edit.render_image_edit(corner_marked(), ImageEditSpec(rotate=270))

        self.assertEqual(result.size, (HEIGHT, WIDTH))
        self.assertEqual(corners(result), (GREEN, BLUE, YELLOW, RED))

    def test_four_quarter_turns_come_back_to_the_start(self) -> None:
        image = corner_marked()
        for _ in range(4):
            image = image_edit.render_image_edit(image, ImageEditSpec(rotate=90))

        self.assertEqual(image.size, (WIDTH, HEIGHT))
        self.assertEqual(corners(image), (RED, GREEN, BLUE, YELLOW))


class RenderMirrorTests(unittest.TestCase):
    def test_mirroring_horizontally_swaps_left_for_right(self) -> None:
        result = image_edit.render_image_edit(corner_marked(), ImageEditSpec(mirror_h=True))

        self.assertEqual(result.size, (WIDTH, HEIGHT))
        self.assertEqual(corners(result), (GREEN, RED, YELLOW, BLUE))

    def test_mirroring_vertically_swaps_top_for_bottom(self) -> None:
        result = image_edit.render_image_edit(corner_marked(), ImageEditSpec(mirror_v=True))

        self.assertEqual(result.size, (WIDTH, HEIGHT))
        self.assertEqual(corners(result), (YELLOW, BLUE, GREEN, RED))

    def test_both_mirrors_together_are_a_half_turn(self) -> None:
        both = image_edit.render_image_edit(
            corner_marked(), ImageEditSpec(mirror_h=True, mirror_v=True)
        )
        turned = image_edit.render_image_edit(corner_marked(), ImageEditSpec(rotate=180))

        self.assertEqual(corners(both), corners(turned))


class RenderCropTests(unittest.TestCase):
    def test_a_crop_keeps_only_the_region_it_names(self) -> None:
        result = image_edit.render_image_edit(
            corner_marked(),
            ImageEditSpec(crop=EditCropRect(x=0.5, y=0.0, width=0.5, height=0.5)),
        )

        self.assertEqual(result.size, (WIDTH // 2, HEIGHT // 2))
        # Only the top-right marker survives that quadrant.
        self.assertEqual(corners(result)[1], GREEN)
        self.assertNotIn(RED, corners(result))

    def test_a_crop_reaching_the_edge_in_fractions_reaches_it_in_pixels(self) -> None:
        box = image_edit.crop_box(
            (WIDTH, HEIGHT), EditCropRect(x=0.5, y=0.5, width=0.5, height=0.5)
        )

        self.assertEqual(box, (WIDTH // 2, HEIGHT // 2, WIDTH, HEIGHT))

    def test_a_crop_rounds_rather_than_truncating(self) -> None:
        """Video truncates to even for yuv420p; a still has no chroma plane to keep in step."""
        box = image_edit.crop_box((99, 99), EditCropRect(x=0.0, y=0.0, width=0.5, height=0.5))

        self.assertEqual(box, (0, 0, 50, 50))

    def test_a_crop_validated_to_within_an_epsilon_never_asks_for_a_row_that_is_not_there(
        self,
    ) -> None:
        box = image_edit.crop_box(
            (WIDTH, HEIGHT), EditCropRect(x=0.999999, y=0.999999, width=0.5, height=0.5)
        )
        left, top, right, bottom = box

        self.assertLess(left, right)
        self.assertLess(top, bottom)
        self.assertLessEqual(right, WIDTH)
        self.assertLessEqual(bottom, HEIGHT)


class RenderScaleTests(unittest.TestCase):
    def test_scaling_halves_both_axes(self) -> None:
        result = image_edit.render_image_edit(corner_marked(), ImageEditSpec(scale=0.5))

        self.assertEqual(result.size, (WIDTH // 2, HEIGHT // 2))

    def test_a_scale_of_one_leaves_the_size_alone(self) -> None:
        result = image_edit.render_image_edit(corner_marked(), ImageEditSpec(scale=1.0))

        self.assertEqual(result.size, (WIDTH, HEIGHT))

    def test_a_tiny_scale_still_leaves_a_pixel_on_each_axis(self) -> None:
        self.assertEqual(image_edit.scaled_size((8, 4), 0.05), (1, 1))


class RenderFitTests(unittest.TestCase):
    def test_a_fit_lands_both_sides_on_the_grid_and_crops_rather_than_stretches(self) -> None:
        # 400 x 150 at 0.02 MP is 236.5 x 88.7, which the grid rounds to 224 x 96.
        source = Image.new("RGB", (400, 150), BLUE)
        source.paste(RED, (0, 0, 20, 150))
        source.paste(RED, (380, 0, 400, 150))
        spec = ImageEditSpec(fit=SizeFit(megapixels=0.02, multiple=32))

        result = image_edit.render_image_edit(source, spec)

        self.assertEqual(result.size, (224, 96))
        # Covering 224 x 96 at the source aspect is 256 x 96; the red side bands are trimmed off.
        for x in (0, 223):
            self.assertLess(result.getpixel((x, 48))[0], 8)

    def test_a_frame_the_mode_does_not_scale_is_cropped_to_the_grid_without_resampling(
        self,
    ) -> None:
        # 100 x 50 on an 8 px grid is 96 x 48: both sides off the grid by the same share.
        source = Image.frombytes("RGB", (100, 50), (bytes(range(256)) * 59)[:15000])
        spec = ImageEditSpec(fit=SizeFit(megapixels=2.0, multiple=8))

        result = image_edit.render_image_edit(source, spec)

        self.assertEqual(result.tobytes(), source.crop((2, 1, 98, 49)).tobytes())

    def test_a_fit_is_measured_after_the_rotation(self) -> None:
        spec = ImageEditSpec(rotate=90, fit=SizeFit(megapixels=64.0, multiple=8))

        result = image_edit.render_image_edit(corner_marked(), spec)

        self.assertEqual(result.size, (16, 40))

    def test_a_fit_too_coarse_for_the_frame_leaves_its_size_alone(self) -> None:
        spec = ImageEditSpec(fit=SizeFit(megapixels=1.0, multiple=64))

        self.assertEqual(image_edit.render_image_edit(corner_marked(), spec).size, (WIDTH, HEIGHT))

    def test_the_fit_input_is_cropped_then_turned(self) -> None:
        spec = ImageEditSpec(crop=EditCropRect(x=0, y=0, width=0.5, height=1), rotate=270)

        self.assertEqual(image_edit.fit_input_size((40, 20), spec), (20, 20))
        self.assertEqual(image_edit.fit_input_size((40, 30), spec), (30, 20))


class RenderMaskTests(unittest.TestCase):
    def test_a_blur_changes_only_the_pixels_inside_the_region(self) -> None:
        source = graded()

        result = image_edit.render_image_edit(
            source,
            ImageEditSpec(masks=[MaskRegion(x=0.0, y=0.0, width=0.5, height=1.0)]),
        )

        self.assertNotEqual(columns(result)[:20], columns(source)[:20])
        self.assertEqual(columns(result)[20:], columns(source)[20:])

    def test_pixelating_leaves_flat_blocks_of_the_size_the_strength_asks_for(self) -> None:
        result = image_edit.render_image_edit(
            graded(),
            ImageEditSpec(
                masks=[
                    MaskRegion(x=0.0, y=0.0, width=1.0, height=1.0, mode="pixelate", strength=0.2)
                ]
            ),
        )

        # A fifth of the 20px height is a 4px block, so four columns share one value.
        self.assertEqual(len(set(columns(result)[:4])), 1)
        self.assertNotEqual(columns(result)[3], columns(result)[4])

    def test_a_smaller_region_keeps_the_block_size_of_the_frame(self) -> None:
        result = image_edit.render_image_edit(
            graded(),
            ImageEditSpec(
                masks=[
                    MaskRegion(x=0.0, y=0.0, width=0.5, height=0.5, mode="pixelate", strength=0.2)
                ]
            ),
        )

        # Still 4px: measured on the region's 10px side the same strength would give 2px blocks.
        self.assertEqual(len(set(columns(result)[:4])), 1)
        self.assertNotEqual(columns(result)[3], columns(result)[4])

    def test_a_blur_leaves_no_flat_blocks(self) -> None:
        result = image_edit.render_image_edit(
            graded(),
            ImageEditSpec(masks=[MaskRegion(x=0.0, y=0.0, width=1.0, height=1.0, strength=0.2)]),
        )

        self.assertNotEqual(columns(result)[0], columns(result)[1])

    def test_a_region_outside_the_crop_is_cropped_away(self) -> None:
        left_half = EditCropRect(x=0.0, y=0.0, width=0.5, height=1.0)
        right_half = MaskRegion(x=0.5, y=0.0, width=0.5, height=1.0)

        masked = image_edit.render_image_edit(
            graded(), ImageEditSpec(masks=[right_half], crop=left_half)
        )
        plain = image_edit.render_image_edit(graded(), ImageEditSpec(crop=left_half))

        self.assertEqual(masked.tobytes(), plain.tobytes())

    def test_the_region_is_measured_against_the_source_and_not_the_crop(self) -> None:
        """Read against the cropped frame, these fractions would leave its left half sharp."""
        spec = ImageEditSpec(
            masks=[MaskRegion(x=0.5, y=0.0, width=0.5, height=1.0, mode="pixelate", strength=0.2)],
            crop=EditCropRect(x=0.5, y=0.0, width=0.5, height=1.0),
        )

        result = image_edit.render_image_edit(graded(), spec)

        self.assertEqual(len(set(columns(result)[:4])), 1)

    def test_every_region_in_the_list_is_applied(self) -> None:
        source = graded()

        result = image_edit.render_image_edit(
            source,
            ImageEditSpec(
                masks=[
                    MaskRegion(x=0.0, y=0.0, width=0.25, height=1.0),
                    MaskRegion(x=0.75, y=0.0, width=0.25, height=1.0),
                ]
            ),
        )

        self.assertNotEqual(columns(result)[:10], columns(source)[:10])
        self.assertEqual(columns(result)[10:30], columns(source)[10:30])
        self.assertNotEqual(columns(result)[30:], columns(source)[30:])

    def test_a_region_smaller_than_one_blur_radius_still_renders(self) -> None:
        result = image_edit.render_image_edit(
            graded(),
            ImageEditSpec(masks=[MaskRegion(x=0.0, y=0.0, width=0.05, height=0.05, strength=0.02)]),
        )

        self.assertEqual(result.size, (WIDTH, HEIGHT))

    def test_a_blackout_fills_its_region_and_leaves_the_rest_untouched(self) -> None:
        source = graded()

        result = image_edit.render_image_edit(
            source,
            ImageEditSpec(masks=[MaskRegion(x=0.0, y=0.0, width=0.5, height=1.0, mode="blackout")]),
        )

        self.assertEqual(set(columns(result)[:20]), {(0, 0, 0)})
        self.assertEqual(columns(result)[20:], columns(source)[20:])

    def test_a_blackout_stays_opaque_over_a_transparent_source(self) -> None:
        source = graded().convert("RGBA")
        source.putalpha(0)

        result = image_edit.render_image_edit(
            source,
            ImageEditSpec(masks=[MaskRegion(x=0.0, y=0.0, width=1.0, height=1.0, mode="blackout")]),
        )

        self.assertEqual(result.getpixel((0, 0)), (0, 0, 0, 255))

    def test_a_blackout_runs_before_the_crop_like_the_other_modes(self) -> None:
        result = image_edit.render_image_edit(
            graded(),
            ImageEditSpec(
                masks=[MaskRegion(x=0.0, y=0.0, width=0.5, height=1.0, mode="blackout")],
                crop=EditCropRect(x=0.5, y=0.0, width=0.5, height=1.0),
            ),
        )

        self.assertNotIn((0, 0, 0), columns(result))

    def test_the_loaded_original_is_left_alone_for_the_next_render(self) -> None:
        source = graded()
        before = source.tobytes()

        image_edit.render_image_edit(
            source,
            ImageEditSpec(masks=[MaskRegion(x=0.0, y=0.0, width=1.0, height=1.0)]),
        )

        self.assertEqual(source.tobytes(), before)


class MaskSpecTests(unittest.TestCase):
    def test_a_full_frame_region_stands_where_a_full_frame_crop_would_be_dropped(self) -> None:
        spec = ImageEditSpec(masks=[MaskRegion(x=0.0, y=0.0, width=1.0, height=1.0)])

        self.assertEqual(len(spec.masks), 1)

    def test_a_region_reaching_past_an_edge_is_refused(self) -> None:
        for region in (
            MaskRegion(x=0.6, y=0.0, width=0.5, height=0.5),
            MaskRegion(x=0.0, y=0.6, width=0.5, height=0.5),
        ):
            with self.subTest(region=region), self.assertRaises(ValidationError):
                ImageEditSpec(masks=[region])

    def test_more_regions_than_the_cap_are_refused(self) -> None:
        region = MaskRegion(x=0.0, y=0.0, width=0.1, height=0.1)

        with self.assertRaises(ValidationError):
            ImageEditSpec(masks=[region] * (schemas.MAX_MASK_REGIONS + 1))

    def test_a_strength_outside_the_range_is_refused(self) -> None:
        for strength in (0.0, 1.0):
            with self.subTest(strength=strength), self.assertRaises(ValidationError):
                MaskRegion(x=0.0, y=0.0, width=0.5, height=0.5, strength=strength)

    def test_a_mode_that_is_not_a_known_one_is_refused(self) -> None:
        with self.assertRaises(ValidationError):
            MaskRegion(x=0.0, y=0.0, width=0.5, height=0.5, mode="swirl")


class RenderOrderTests(unittest.TestCase):
    def test_crop_then_mirror_then_rotate_then_scale(self) -> None:
        """The one test that pins the order down; each step alone would pass under others."""
        spec = ImageEditSpec(
            crop=EditCropRect(x=0.0, y=0.0, width=0.5, height=1.0),
            mirror_h=True,
            rotate=90,
            scale=0.5,
        )

        result = image_edit.render_image_edit(corner_marked(), spec)

        # Crop keeps the left half, the mirror swaps columns, the quarter turn swaps axes, then scale.
        self.assertEqual(result.size, (HEIGHT // 2, WIDTH // 4))

    def test_the_crop_is_measured_before_the_rotation(self) -> None:
        """A crop expressed against the rotated frame would keep the other half."""
        left_half = EditCropRect(x=0.0, y=0.0, width=0.5, height=1.0)

        result = image_edit.render_image_edit(
            corner_marked(), ImageEditSpec(crop=left_half, rotate=180)
        )

        # The left half holds the red and yellow markers; a half turn keeps both.
        self.assertIn(RED, corners(result))
        self.assertIn(YELLOW, corners(result))
        self.assertNotIn(GREEN, corners(result))


class IdentitySpecTests(unittest.TestCase):
    def test_an_untouched_spec_would_change_nothing(self) -> None:
        self.assertTrue(image_edit.is_identity_spec(ImageEditSpec()))

    def test_a_full_frame_crop_is_normalized_away_and_still_counts_as_nothing(self) -> None:
        spec = ImageEditSpec(crop=EditCropRect(x=0.0, y=0.0, width=1.0, height=1.0))

        self.assertIsNone(spec.crop)
        self.assertTrue(image_edit.is_identity_spec(spec))

    def test_each_field_on_its_own_is_a_real_edit(self) -> None:
        for spec in (
            ImageEditSpec(masks=[MaskRegion(x=0.1, y=0.1, width=0.8, height=0.8)]),
            ImageEditSpec(crop=EditCropRect(x=0.1, y=0.1, width=0.8, height=0.8)),
            ImageEditSpec(mirror_h=True),
            ImageEditSpec(mirror_v=True),
            ImageEditSpec(rotate=90),
            ImageEditSpec(scale=0.5),
            ImageEditSpec(fit=SizeFit(megapixels=1.0, multiple=8)),
            ImageEditSpec(effect=StyleEffect(preset="blue_hour", strength=0.99)),
        ):
            with self.subTest(spec=spec):
                self.assertFalse(image_edit.is_identity_spec(spec))


def channel_means(image: Image.Image) -> tuple[float, float, float]:
    red, green, blue = ImageStat.Stat(image.convert("RGB")).mean
    return red, green, blue


class RenderAdjustTests(unittest.TestCase):
    def test_exposure_lifts_and_drops_the_mean(self) -> None:
        source = graded()
        base = channel_means(source)

        lighter = channel_means(
            image_edit.render_image_edit(source, ImageEditSpec(adjust=ColorAdjust(exposure=0.5)))
        )
        darker = channel_means(
            image_edit.render_image_edit(source, ImageEditSpec(adjust=ColorAdjust(exposure=-0.5)))
        )

        self.assertGreater(sum(lighter), sum(base))
        self.assertLess(sum(darker), sum(base))

    def test_resting_tools_leave_the_bytes_alone(self) -> None:
        source = graded()

        result = image_edit.render_image_edit(source, ImageEditSpec(adjust=ColorAdjust()))

        self.assertEqual(result.convert("RGB").tobytes(), source.convert("RGB").tobytes())

    def test_contrast_widens_and_narrows_the_spread(self) -> None:
        source = graded()

        def spread(image: Image.Image) -> int:
            values = sorted(pixel[0] for pixel in image.convert("RGB").get_flattened_data())
            return values[-len(values) // 10] - values[len(values) // 10]

        harder = spread(
            image_edit.render_image_edit(source, ImageEditSpec(adjust=ColorAdjust(contrast=1.0)))
        )
        softer = spread(
            image_edit.render_image_edit(source, ImageEditSpec(adjust=ColorAdjust(contrast=-1.0)))
        )

        self.assertGreater(harder, spread(source))
        self.assertLess(softer, spread(source))

    def test_full_desaturation_flattens_the_channels_into_grey(self) -> None:
        desaturated = image_edit.render_image_edit(
            graded(), ImageEditSpec(adjust=ColorAdjust(saturation=-1.0))
        )

        for pixel in desaturated.convert("RGB").get_flattened_data():
            self.assertLessEqual(max(pixel) - min(pixel), 1)

    def test_warmth_pushes_red_up_and_blue_down(self) -> None:
        source = graded()

        warm = channel_means(
            image_edit.render_image_edit(source, ImageEditSpec(adjust=ColorAdjust(warmth=1.0)))
        )
        cool = channel_means(
            image_edit.render_image_edit(source, ImageEditSpec(adjust=ColorAdjust(warmth=-1.0)))
        )

        self.assertGreater(warm[0], cool[0])
        self.assertLess(warm[2], cool[2])

    def test_a_cool_effect_alone_raises_blue_against_red(self) -> None:
        source = graded()
        red, _, blue = channel_means(source)

        styled = image_edit.render_image_edit(
            source, ImageEditSpec(effect=StyleEffect(preset="blue_hour", strength=0.99))
        )
        styled_red, _, styled_blue = channel_means(styled)

        self.assertGreater(styled_blue - styled_red, blue - red + 10)

    def test_a_hue_turn_moves_red_toward_green(self) -> None:
        red = Image.new("RGB", (4, 4), (255, 0, 0))

        turned = image_edit.render_image_edit(red, ImageEditSpec(adjust=ColorAdjust(hue=120.0)))
        pixel = _rgb(turned.convert("RGB"), (0, 0))

        self.assertGreater(pixel[1], pixel[0])
        self.assertGreater(pixel[1], pixel[2])

    def test_adjusting_keeps_the_alpha_band(self) -> None:
        source = graded().convert("RGBA")
        source.putalpha(128)

        for adjust in (ColorAdjust(exposure=0.5), ColorAdjust(noise_reduction=0.5, definition=0.5)):
            with self.subTest(adjust=adjust):
                result = image_edit.render_image_edit(source, ImageEditSpec(adjust=adjust))

                self.assertEqual(result.mode, "RGBA")
                self.assertEqual(set(result.getchannel("A").get_flattened_data()), {128})

    def test_detail_keeps_the_icc_profile_and_dpi(self) -> None:
        source = graded().convert("RGBA")
        source.info.update({"icc_profile": b"profile", "dpi": (300, 300)})

        result = image_edit.render_image_edit(
            source, ImageEditSpec(adjust=ColorAdjust(noise_reduction=0.5, exposure=0.2))
        )

        self.assertEqual(result.info.get("icc_profile"), b"profile")
        self.assertEqual(result.info.get("dpi"), (300, 300))

    def test_noise_reduction_smooths_a_flat_patch(self) -> None:
        noisy = Image.effect_noise((WIDTH, HEIGHT), 8).convert("RGB")

        def roughness(image: Image.Image) -> float:
            values = [pixel[1] for pixel in image.convert("RGB").get_flattened_data()]
            mean = sum(values) / len(values)
            return sum((value - mean) ** 2 for value in values) / len(values)

        smoothed = image_edit.render_image_edit(
            noisy, ImageEditSpec(adjust=ColorAdjust(noise_reduction=1.0))
        )

        self.assertLess(roughness(smoothed), roughness(noisy) / 2)

    def test_adjusting_runs_last_and_changes_no_dimensions(self) -> None:
        result = image_edit.render_image_edit(
            corner_marked(),
            ImageEditSpec(
                crop=EditCropRect(x=0.0, y=0.0, width=0.5, height=1.0),
                adjust=ColorAdjust(exposure=0.3, definition=0.5),
            ),
        )

        self.assertEqual(result.size, (WIDTH // 2, HEIGHT))


class AdjustSpecTests(unittest.TestCase):
    def test_each_tool_on_its_own_is_a_real_edit(self) -> None:
        for field in ColorAdjust.model_fields:
            with self.subTest(field=field):
                spec = ImageEditSpec(adjust=ColorAdjust(**{field: 0.2}))
                self.assertFalse(image_edit.is_identity_spec(spec))

    def test_a_remembered_wand_reading_alone_changes_nothing(self) -> None:
        spec = ImageEditSpec(
            auto_adjust=AutoAdjust(amount=0.5, suggestion=ColorAdjust(exposure=0.3))
        )

        self.assertTrue(image_edit.is_identity_spec(spec))

    def test_a_value_outside_its_range_is_refused(self) -> None:
        for kwargs in (
            {"exposure": 1.5},
            {"black_point": -1.1},
            {"hue": 181.0},
            {"definition": -0.1},
            {"noise_reduction": 1.2},
        ):
            with self.subTest(kwargs=kwargs), self.assertRaises(ValidationError):
                ColorAdjust(**kwargs)


class ApplyImageEditTests(unittest.TestCase):
    def test_the_first_edit_stores_the_original_and_writes_the_result(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png", width=WIDTH, height=HEIGHT)
            original = media.read_bytes()

            result = image_edit.apply_image_edit(media, ImageEditSpec(rotate=90))

            self.assertEqual(edit_sidecars.backup_path_for(media).read_bytes(), original)
            self.assertTrue(result.has_backup)
            with Image.open(media) as written:
                self.assertEqual(written.size, (HEIGHT, WIDTH))
            self.assertEqual(result.width, HEIGHT)
            self.assertEqual(result.height, WIDTH)

    def test_every_render_reads_the_original_rather_than_the_last_result(self) -> None:
        """Two quarter turns applied one after the other leave the file at 90, not 180."""
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png", width=WIDTH, height=HEIGHT)

            image_edit.apply_image_edit(media, ImageEditSpec(rotate=90))
            image_edit.apply_image_edit(media, ImageEditSpec(rotate=90))

            with Image.open(media) as written:
                self.assertEqual(written.size, (HEIGHT, WIDTH))

    def test_the_spec_survives_for_the_next_time_the_editor_opens(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png")
            spec = ImageEditSpec(rotate=180, mirror_v=True, scale=0.5)

            image_edit.apply_image_edit(media, spec)

            self.assertEqual(image_edit.read_image_edit_spec(media), spec)

    def test_an_effect_alone_survives_for_the_next_time_the_editor_opens(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png")
            spec = ImageEditSpec(effect=StyleEffect(preset="blue_hour", strength=0.99))

            image_edit.apply_image_edit(media, spec)

            self.assertEqual(image_edit.read_image_edit_spec(media), spec)

    def test_a_failed_write_leaves_the_file_untouched(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png")
            original = media.read_bytes()

            with patch("image_edit.save_image_preserving_format", side_effect=OSError("denied")):
                with self.assertRaises(OSError):
                    image_edit.apply_image_edit(media, ImageEditSpec(rotate=90))

            self.assertEqual(media.read_bytes(), original)
            self.assertEqual(list(root.glob("*.edit-tmp")), [])
            self.assertIsNone(image_edit.read_image_edit_spec(media))

    def test_a_failed_write_keeps_the_backup_it_just_made(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png")

            with patch("image_edit.save_image_preserving_format", side_effect=OSError("denied")):
                with self.assertRaises(OSError):
                    image_edit.apply_image_edit(media, ImageEditSpec(rotate=90))

            self.assertTrue(edit_sidecars.backup_path_for(media).is_file())

    def test_leftovers_from_a_hard_kill_are_swept_first(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png")
            (root / "other.png.edit-tmp").write_bytes(b"junk")
            (root / "other.png.edit-stale").write_bytes(b"junk")

            image_edit.apply_image_edit(media, ImageEditSpec(rotate=90))

            self.assertEqual(list(root.glob("*.edit-tmp")), [])
            self.assertEqual(list(root.glob("*.edit-stale")), [])

    def test_a_format_that_cannot_be_edited_is_refused_before_anything_is_copied(self) -> None:
        with TempMediaFolder() as root:
            media = root / "loop.gif"
            media.write_bytes(b"GIF89a")

            with self.assertRaises(ValueError):
                image_edit.apply_image_edit(media, ImageEditSpec(rotate=90))

            self.assertFalse(edit_sidecars.backup_path_for(media).exists())


class FormatPreservationTests(unittest.TestCase):
    def test_each_format_is_written_back_as_itself(self) -> None:
        """The temp file carries no media suffix, so the format has to be named, not sniffed."""
        for name, expected in (
            ("photo.png", "PNG"),
            ("photo.jpg", "JPEG"),
            ("photo.jpeg", "JPEG"),
            ("photo.webp", "WEBP"),
            ("photo.bmp", "BMP"),
        ):
            with self.subTest(name=name):
                with TempMediaFolder() as root:
                    media = write_image(root, name, width=WIDTH, height=HEIGHT)

                    image_edit.apply_image_edit(media, ImageEditSpec(rotate=90))

                    with Image.open(media) as written:
                        self.assertEqual(written.format, expected)
                        self.assertEqual(written.size, (HEIGHT, WIDTH))

    def test_a_png_is_not_written_at_the_slowest_compression(self) -> None:
        """Level 9 took about 7x as long on a 25MP PNG for files only about 5% smaller."""
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png", width=WIDTH, height=HEIGHT)

            image_edit.apply_image_edit(media, ImageEditSpec(rotate=90))

            self.assertLess(png_zlib_level(media), 3)

    def test_transparency_survives_a_rotation(self) -> None:
        with TempMediaFolder() as root:
            media = root / "sprite.png"
            Image.new("RGBA", (WIDTH, HEIGHT), (255, 0, 0, 0)).save(media)

            image_edit.apply_image_edit(media, ImageEditSpec(rotate=90))

            with Image.open(media) as written:
                self.assertIn("A", written.getbands())
                self.assertEqual(written.convert("RGBA").getpixel((0, 0))[3], 0)

    def test_a_paletted_png_keeps_its_transparency(self) -> None:
        with TempMediaFolder() as root:
            media = root / "sprite.png"
            indexed = Image.new("P", (WIDTH, HEIGHT), 0)
            indexed.putpalette([255, 0, 0] + [0] * 765)
            indexed.save(media, transparency=0)

            image_edit.apply_image_edit(media, ImageEditSpec(rotate=90))

            with Image.open(media) as written:
                self.assertIn("A", written.getbands())
                self.assertEqual(written.convert("RGBA").getpixel((0, 0))[3], 0)

    def test_an_opaque_source_is_not_given_an_alpha_channel_it_never_had(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png", width=WIDTH, height=HEIGHT)

            image_edit.apply_image_edit(media, ImageEditSpec(rotate=90))

            with Image.open(media) as written:
                self.assertNotIn("A", written.getbands())


class MetadataTests(unittest.TestCase):
    def test_a_png_keeps_its_text_chunks_byte_for_byte_across_edits(self) -> None:
        for compressed in (False, True):
            with self.subTest(compressed=compressed), TempMediaFolder() as root:
                media = root / "photo.png"
                media.write_bytes(
                    make_png_bytes(text_chunks=WORKFLOW_TEXT, compressed_text=compressed)
                )
                before = png_text_chunks(media)

                image_edit.apply_image_edit(media, ImageEditSpec(rotate=90))
                # Read from the first result this time, which has to have kept them too.
                image_edit.apply_image_edit(media, ImageEditSpec(mirror_h=True))

                self.assertEqual(png_text_chunks(media), before)

    def test_an_edit_after_strip_metadata_keeps_the_file_stripped(self) -> None:
        """The original still has it, but the user removed it from the file they have."""
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png", text_chunks=WORKFLOW_TEXT)
            image_edit.apply_image_edit(media, ImageEditSpec(rotate=90))
            with claim([media], "strip"):
                strip_file_metadata(media)

            image_edit.apply_image_edit(media, ImageEditSpec(rotate=180))

            self.assertEqual(png_text_chunks(media), [])

    def test_a_jpeg_keeps_exif_xmp_and_comment_but_not_orientation(self) -> None:
        with TempMediaFolder() as root:
            media = root / "photo.jpg"
            Image.new("RGB", (WIDTH, HEIGHT)).save(
                media, exif=turned_exif(), xmp=TURNED_XMP, comment=b"shot one"
            )

            image_edit.apply_image_edit(media, ImageEditSpec(mirror_h=True))

            with Image.open(media) as written:
                exif = written.getexif()
                self.assertEqual(exif.get(ARTIST_TAG), "Sample Artist")
                # getexif falls back to XMP, so this proves both lost it.
                self.assertNotIn(ORIENTATION_TAG, exif)
                self.assertIn(b'dc:format="image/sample"', written.info["xmp"])
                self.assertEqual(written.info.get("comment"), b"shot one")
                self.assertEqual(written.size, (HEIGHT, WIDTH))

    def test_a_webp_keeps_exif_and_xmp_but_not_orientation(self) -> None:
        with TempMediaFolder() as root:
            media = root / "photo.webp"
            Image.new("RGB", (WIDTH, HEIGHT)).save(media, exif=turned_exif(), xmp=TURNED_XMP)

            image_edit.apply_image_edit(media, ImageEditSpec(mirror_h=True))

            with Image.open(media) as written:
                exif = written.getexif()
                self.assertEqual(exif.get(ARTIST_TAG), "Sample Artist")
                self.assertNotIn(ORIENTATION_TAG, exif)
                self.assertIn(b'dc:format="image/sample"', written.info["xmp"])
                self.assertEqual(written.size, (HEIGHT, WIDTH))

    def test_a_jpeg_named_png_still_edits_and_keeps_its_exif(self) -> None:
        """Pillow reads by content, so the metadata reader has to as well."""
        with TempMediaFolder() as root:
            media = root / "photo.png"
            Image.new("RGB", (WIDTH, HEIGHT)).save(media, format="JPEG", exif=turned_exif())

            image_edit.apply_image_edit(media, ImageEditSpec(mirror_h=True))

            with Image.open(media) as written:
                self.assertEqual(written.format, "PNG")
                self.assertEqual(written.getexif().get(ARTIST_TAG), "Sample Artist")
                self.assertEqual(written.size, (HEIGHT, WIDTH))

    def test_a_png_turned_by_its_xmp_is_not_turned_again(self) -> None:
        """Pillow turns a PNG by its XMP, so a kept Orientation would turn the result twice."""
        with TempMediaFolder() as root:
            media = root / "photo.png"
            text = PngImagePlugin.PngInfo()
            text.add_itxt("XML:com.adobe.xmp", TURNED_XMP.decode())
            Image.new("RGB", (WIDTH, HEIGHT)).save(media, pnginfo=text)

            image_edit.apply_image_edit(media, ImageEditSpec(mirror_h=True))

            with Image.open(media) as written:
                self.assertNotIn(ORIENTATION_TAG, written.getexif())
                self.assertIn('dc:format="image/sample"', written.text["XML:com.adobe.xmp"])
                self.assertEqual(written.size, (HEIGHT, WIDTH))


class ExifOrientationTests(unittest.TestCase):
    def test_a_rotated_camera_file_is_edited_as_the_viewer_sees_it(self) -> None:
        """Orientation 6 means "turn a quarter clockwise to display", so 64x48 shows as 48x64."""
        with TempMediaFolder() as root:
            media = write_jpeg(root, "photo.jpg", width=64, height=48, orientation=6)

            image_edit.apply_image_edit(media, ImageEditSpec(rotate=90))

            # Displayed 48x64, turned another quarter, lands at 64x48, not 48x64.
            with Image.open(media) as written:
                self.assertEqual(written.size, (64, 48))

    def test_the_orientation_tag_is_dropped_so_the_result_is_not_turned_twice(self) -> None:
        with TempMediaFolder() as root:
            media = write_jpeg(root, "photo.jpg", width=64, height=48, orientation=6)

            image_edit.apply_image_edit(media, ImageEditSpec(rotate=90))

            with Image.open(media) as written:
                self.assertNotIn(0x0112, written.getexif())


class RevertImageEditTests(unittest.TestCase):
    def test_reverting_restores_the_original_bytes_and_clears_the_spec(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png", width=WIDTH, height=HEIGHT)
            original = media.read_bytes()
            image_edit.apply_image_edit(media, ImageEditSpec(rotate=90))

            result = image_edit.revert_image_edit(media)

            self.assertEqual(media.read_bytes(), original)
            self.assertFalse(result.has_backup)
            self.assertFalse(edit_sidecars.backup_path_for(media).exists())
            self.assertIsNone(image_edit.read_image_edit_spec(media))

    def test_reverting_without_a_backup_is_rejected(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png")

            with self.assertRaises(ValueError):
                image_edit.revert_image_edit(media)


class ResolveImageFormatTests(unittest.TestCase):
    def test_every_editable_suffix_resolves(self) -> None:
        for suffix in (".jpg", ".jpeg", ".png", ".webp", ".bmp"):
            with self.subTest(suffix=suffix):
                self.assertEqual(image_edit.resolve_image_format(Path(f"photo{suffix}")), suffix)

    def test_a_suffix_is_matched_case_insensitively(self) -> None:
        self.assertEqual(image_edit.resolve_image_format(Path("PHOTO.JPG")), ".jpg")

    def test_a_gif_is_refused(self) -> None:
        with self.assertRaises(ValueError):
            image_edit.resolve_image_format(Path("loop.gif"))


class EditSpecCommitTests(unittest.TestCase):
    """The live file and its spec must agree, whichever of the two writes fails."""

    def test_a_failed_spec_write_leaves_the_live_file_untouched(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png", width=32, height=16)
            original = media.read_bytes()

            with patch("edit_sidecars.write_text_atomic", side_effect=OSError("disk full")):
                with self.assertRaises(OSError):
                    image_edit.apply_image_edit(media, ImageEditSpec(rotate=90))

            self.assertEqual(media.read_bytes(), original)

    def test_a_failed_publish_keeps_the_previous_spec(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png", width=32, height=16)
            image_edit.apply_image_edit(media, ImageEditSpec(rotate=90))

            with patch("edit_sidecars.publish_replacing", side_effect=OSError("denied")):
                with self.assertRaises(OSError):
                    image_edit.apply_image_edit(media, ImageEditSpec(rotate=180))

            saved = edit_sidecars.read_spec(media, ImageEditSpec)
            self.assertIsNotNone(saved)
            assert saved is not None
            self.assertEqual(saved.rotate, 90)

    def test_a_failed_first_publish_leaves_no_spec(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png", width=32, height=16)

            with patch("edit_sidecars.publish_replacing", side_effect=OSError("denied")):
                with self.assertRaises(OSError):
                    image_edit.apply_image_edit(media, ImageEditSpec(rotate=90))

            self.assertFalse(edit_sidecars.edit_spec_path(media).exists())


class SameStemSiblingTests(unittest.TestCase):
    """scene.jpg and scene.png keep separate specs, as they keep separate originals."""

    def test_editing_one_sibling_leaves_the_other_unedited(self) -> None:
        with TempMediaFolder() as root:
            jpg = write_image(root, "scene.jpg", width=WIDTH, height=HEIGHT)
            png = write_image(root, "scene.png", width=WIDTH, height=HEIGHT)

            image_edit.apply_image_edit(jpg, ImageEditSpec(scale=0.5))
            image_edit.apply_image_edit(png, ImageEditSpec(rotate=90))

            self.assertEqual(image_edit.read_image_edit_spec(jpg), ImageEditSpec(scale=0.5))
            self.assertEqual(image_edit.read_image_edit_spec(png), ImageEditSpec(rotate=90))

    def test_reverting_one_sibling_keeps_the_others_edit(self) -> None:
        with TempMediaFolder() as root:
            jpg = write_image(root, "scene.jpg", width=WIDTH, height=HEIGHT)
            png = write_image(root, "scene.png", width=WIDTH, height=HEIGHT)
            image_edit.apply_image_edit(jpg, ImageEditSpec(scale=0.5))
            image_edit.apply_image_edit(png, ImageEditSpec(rotate=90))

            image_edit.revert_image_edit(jpg)

            self.assertIsNone(image_edit.read_image_edit_spec(jpg))
            self.assertEqual(image_edit.read_image_edit_spec(png), ImageEditSpec(rotate=90))
            with Image.open(png) as rotated:
                self.assertEqual(rotated.size, (HEIGHT, WIDTH))


class ExternalReplacementTests(unittest.TestCase):
    """The next edit must not render from the old backup over an externally replaced file."""

    def _replace(self, media: Path, color: tuple[int, int, int]) -> None:
        Image.new("RGB", (WIDTH, HEIGHT), color).save(media)

    def test_the_next_edit_renders_the_replacement(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png", width=WIDTH, height=HEIGHT, color=RED)
            image_edit.apply_image_edit(media, ImageEditSpec(mirror_h=True))
            self._replace(media, BLUE)

            with patch("edit_sidecars.delete_path", lambda path: path.unlink()):
                response = image_edit.apply_image_edit(media, ImageEditSpec(mirror_v=True))

            self.assertTrue(response.replaced_externally)
            self.assertTrue(response.has_backup)
            with Image.open(media) as edited:
                self.assertEqual(edited.convert("RGB").getpixel((0, 0)), BLUE)
            with Image.open(edit_sidecars.backup_path_for(media)) as original:
                self.assertEqual(original.convert("RGB").getpixel((0, 0)), BLUE)

    def test_a_revert_keeps_the_replacement(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png", width=WIDTH, height=HEIGHT, color=RED)
            image_edit.apply_image_edit(media, ImageEditSpec(mirror_h=True))
            self._replace(media, BLUE)

            with patch("edit_sidecars.delete_path", lambda path: path.unlink()):
                response = image_edit.revert_image_edit(media)

            self.assertTrue(response.replaced_externally)
            self.assertFalse(response.has_backup)
            with Image.open(media) as kept:
                self.assertEqual(kept.convert("RGB").getpixel((0, 0)), BLUE)

    def test_an_edit_of_an_unchanged_file_still_starts_from_the_original(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png", width=WIDTH, height=HEIGHT, color=RED)
            image_edit.apply_image_edit(media, ImageEditSpec(scale=0.5))

            response = image_edit.apply_image_edit(media, ImageEditSpec(mirror_h=True))

            self.assertFalse(response.replaced_externally)
            with Image.open(media) as edited:
                self.assertEqual(edited.size, (WIDTH, HEIGHT))


if __name__ == "__main__":
    unittest.main()
