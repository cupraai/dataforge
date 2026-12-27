from __future__ import annotations

import subprocess
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import numpy as np
from PIL import Image

from dataforge.modules.editing.color.adjust import (
    adjust_pixels,
    linear_to_srgb,
    srgb_to_linear,
    to_oklab,
)
from dataforge.modules.editing.color.auto import (
    FLAT_SPREAD,
    SKIN_CHROMA_MAX,
    SKIN_CHROMA_TARGET,
    NothingToAnalyseError,
    image_analysis_pixels,
    suggest_adjust,
    suggest_image_adjust,
    suggest_video_adjust,
    video_analysis_pixels,
    with_auto,
    without_auto,
)
from dataforge.modules.editing.wire import AutoAdjust, ColorAdjust, EditCropRect, MaskRegion
from dataforge.platform.compute import InlineComputePool, use_compute_pool
from dataforge.platform.ffmpeg.binary import ffmpeg_path


def scene(seed: int = 7, size: int = 96) -> np.ndarray:
    """A believable frame: soft gradients, grey surfaces and a few colors, full tonal range."""
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:size, 0:size] / size
    grey = 0.98 * (0.6 * x + 0.4 * y)
    rgb = np.repeat(grey[..., None], 3, axis=-1)
    rgb[: size // 2, : size // 2] *= [1.0, 0.45, 0.25]
    rgb[-size // 3 :, size // 4 : -size // 4] *= [0.3, 0.6, 0.95]
    return np.clip(rgb + rng.normal(0, 0.01, rgb.shape), 0, 1)


#: Light skin in daylight.
SKIN = np.array([0.86, 0.64, 0.53])
#: A red dress: one channel pinned, meant to be that loud.
VIVID_RED = np.array([1.0, 0.1, 0.08])


def portrait(
    background: np.ndarray, skin_rgb: np.ndarray | list[float], share: float = 0.1
) -> tuple[np.ndarray, np.ndarray]:
    """A square of skin in the middle of ``background``, and the map that marks it as a face."""
    rgb = background.copy()
    size = rgb.shape[0]
    side = round(size * share**0.5)
    top = (size - side) // 2
    noise = np.random.default_rng(3).normal(0, 0.01, (side, side, 3))
    rgb[top : top + side, top : top + side] = np.clip(np.asarray(skin_rgb) + noise, 0, 1)
    skin = np.zeros(rgb.shape[:2])
    skin[top : top + side, top : top + side] = 1.0
    return rgb, skin


def suggest(rgb: np.ndarray, skin: np.ndarray | None = None) -> ColorAdjust:
    pixels = rgb.reshape(-1, 3)
    return suggest_adjust(pixels, np.ones(len(pixels)), None if skin is None else skin.reshape(-1))


def lit(gains: list[float]) -> np.ndarray:
    """The test scene under coloured light."""
    return linear_to_srgb(srgb_to_linear(scene()) * gains)


def median_chroma(rgb: np.ndarray) -> float:
    lab = to_oklab(srgb_to_linear(rgb))
    return float(np.median(np.hypot(lab[:, 1], lab[:, 2])))


def dressed(rgb: np.ndarray) -> np.ndarray:
    """``rgb`` with a vivid red garment over its top third; returns the garment's pixels."""
    rgb[: rgb.shape[0] // 3] = VIVID_RED
    return rgb[: rgb.shape[0] // 3].reshape(-1, 3)


def spread(rgb: np.ndarray) -> float:
    luma = linear_to_srgb(srgb_to_linear(rgb.reshape(-1, 3)) @ np.array([0.2126, 0.7152, 0.0722]))
    return float(np.percentile(luma, 95) - np.percentile(luma, 5))


def clipped_share(rgb: np.ndarray) -> float:
    """Pixels with a channel pushed to white."""
    return float((rgb.reshape(-1, 3).max(axis=-1) > 0.985).mean())


def magnitude(adjust: ColorAdjust) -> float:
    return sum(abs(value) for value in adjust.model_dump().values())


class SuggestionTests(unittest.TestCase):
    def test_a_balanced_frame_needs_almost_nothing(self) -> None:
        self.assertLess(magnitude(suggest(scene())), 0.25)

    def test_an_underexposed_frame_is_brightened(self) -> None:
        self.assertGreater(suggest(scene() * 0.45).exposure, 0.1)

    def test_a_frame_a_stop_under_is_brightened(self) -> None:
        self.assertGreater(suggest(scene() * 0.7).exposure, 0.1)

    def test_an_overexposed_frame_is_darkened_and_keeps_its_white(self) -> None:
        bright = 1 - (1 - scene()) * 0.35
        adjust = suggest(bright)

        self.assertLess(adjust.brightness, -0.05)
        self.assertAlmostEqual(float(adjust_pixels(np.ones(3), adjust)[0]), 1.0)

    def test_haze_gets_a_black_point(self) -> None:
        self.assertGreater(suggest(0.3 + scene() * 0.65).black_point, 0.2)

    def test_a_floor_just_past_the_haze_line_is_barely_touched(self) -> None:
        self.assertLess(suggest(0.03 + scene() * 0.97).black_point, 0.1)

    def test_a_murky_dark_frame_is_brightened_not_cleared(self) -> None:
        adjust = suggest(0.12 + scene() * 0.1)

        self.assertEqual(adjust.black_point, 0.0)
        self.assertGreater(adjust.exposure, 0.1)

    def test_dull_whites_get_a_white_point(self) -> None:
        self.assertGreater(suggest(scene() * 0.85).white_point, 0.2)

    def test_a_blue_cast_is_warmed(self) -> None:
        cast = np.clip(scene() * [0.85, 0.95, 1.15], 0, 1)
        self.assertGreater(suggest(cast).warmth, 0.05)

    def test_a_green_cast_is_tinted_toward_magenta(self) -> None:
        cast = np.clip(scene() * [0.92, 1.1, 0.92], 0, 1)
        self.assertGreater(suggest(cast).tint, 0.05)

    def test_a_warm_scene_is_barely_cooled(self) -> None:
        warm = np.clip(scene() * [1.15, 1.0, 0.8], 0, 1)
        self.assertGreaterEqual(suggest(warm).warmth, -0.1)

    def test_a_dull_frame_gets_vibrance(self) -> None:
        grey = scene().mean(axis=-1, keepdims=True)
        dull = grey + (scene() - grey) * 0.2
        self.assertGreater(suggest(dull).vibrance, 0.1)

    def test_a_dim_but_well_exposed_frame_keeps_its_exposure(self) -> None:
        self.assertEqual(suggest(scene() * 0.9).exposure, 0.0)

    def test_brightening_stops_short_of_blowing_the_highlights(self) -> None:
        dark = scene() * 0.35
        lamp = dark.copy()
        lamp[:20, :20] = 0.97

        self.assertGreater(suggest(dark).exposure, 0.1)
        self.assertEqual(suggest(lamp).exposure, 0.0)

    def test_loud_colour_is_left_loud(self) -> None:
        loud = adjust_pixels(scene().reshape(-1, 3), ColorAdjust(saturation=0.8))
        adjust = suggest(loud.reshape(scene().shape))

        self.assertEqual(adjust.saturation, 0.0)
        self.assertGreaterEqual(adjust.vibrance, 0.0)

    def test_a_vivid_garment_keeps_its_colour(self) -> None:
        rgb, skin = portrait(scene(), SKIN)
        garment = dressed(rgb)
        adjust = suggest(rgb, skin)

        self.assertEqual(adjust.saturation, 0.0)
        self.assertGreaterEqual(adjust.vibrance, 0.0)
        # Only the black point the frame lacks darkens it a little.
        self.assertGreaterEqual(
            median_chroma(adjust_pixels(garment, adjust)), 0.9 * median_chroma(garment)
        )

    def test_a_flat_frame_is_stretched_to_the_flat_line(self) -> None:
        flat = 0.5 + (scene() - 0.5) * 0.7
        adjust = suggest(flat)
        stretched = adjust_pixels(flat.reshape(-1, 3), adjust)

        self.assertGreater(adjust.contrast, 0.05)
        self.assertGreater(spread(stretched), spread(flat))
        self.assertLessEqual(spread(stretched), FLAT_SPREAD + 0.01)

    def test_raising_dull_colour_stops_at_the_skin(self) -> None:
        grey = scene().mean(axis=-1, keepdims=True)
        rgb, skin = portrait(grey + (scene() - grey) * 0.2, [0.84, 0.72, 0.67])
        face = rgb[skin > 0]
        adjust = suggest(rgb, skin)

        self.assertGreater(adjust.vibrance, 0.0)
        self.assertLessEqual(
            median_chroma(adjust_pixels(face, adjust)),
            max(SKIN_CHROMA_TARGET, median_chroma(face)) + 0.002,
        )

    def test_harsh_contrast_is_softened(self) -> None:
        harsh = adjust_pixels(scene().reshape(-1, 3), ColorAdjust(contrast=1.0, black_point=0.5))
        adjust = suggest(harsh)

        self.assertLess(adjust.contrast, -0.1)

    def test_pure_black_and_white_are_not_asked_to_recover(self) -> None:
        backdrop = scene()
        backdrop[:, :24] = 1.0
        backdrop[:, -24:] = 0.0
        adjust = suggest(backdrop)

        self.assertEqual(adjust.highlights, 0.0)
        self.assertEqual(adjust.shadows, 0.0)

    def test_one_press_lands_a_fault_within_reach_in_range(self) -> None:
        for label, faulty in (
            ("hazy", 0.08 + scene() * 0.9),
            ("dull", scene() * 0.92),
            ("blue", np.clip(scene() * [0.96, 0.98, 1.05], 0, 1)),
        ):
            with self.subTest(label):
                first = suggest(faulty)
                second = suggest(adjust_pixels(faulty.reshape(-1, 3), first).reshape(faulty.shape))

                self.assertGreater(magnitude(first), 0.1)
                self.assertEqual(magnitude(second), 0.0)

    def test_a_fault_past_the_caps_is_never_pushed_back(self) -> None:
        for label, faulty in (
            ("dark", scene() * 0.45),
            ("hazy", 0.2 + scene() * 0.75),
            ("blue", np.clip(scene() * [0.88, 0.96, 1.12], 0, 1)),
        ):
            with self.subTest(label):
                first = suggest(faulty)
                second = suggest(adjust_pixels(faulty.reshape(-1, 3), first).reshape(faulty.shape))

                self.assertLessEqual(magnitude(second), magnitude(first))

    def test_whites_are_not_stretched_into_clipped_colour(self) -> None:
        wall = scene() * 0.8 / 0.98
        wall[:, :10] = [0.93, 0.6, 0.25]
        adjust = suggest(wall)

        self.assertGreater(adjust.white_point, 0.1)
        self.assertEqual(clipped_share(adjust_pixels(wall.reshape(-1, 3), adjust)), 0.0)

    def test_candlelight_stays_warm(self) -> None:
        adjust = suggest(lit([1.0, 0.75, 0.45]))

        self.assertEqual((adjust.warmth, adjust.tint), (0.0, 0.0))

    def test_magenta_neon_keeps_its_tint(self) -> None:
        self.assertEqual(suggest(lit([1.0, 0.45, 1.0])).tint, 0.0)

    def test_a_lit_face_in_a_dark_frame_keeps_its_exposure(self) -> None:
        rgb, skin = portrait(scene() * 0.3, SKIN)
        adjust = suggest(rgb, skin)

        self.assertGreater(suggest(rgb).exposure, 0.1)
        self.assertEqual((adjust.exposure, adjust.shadows, adjust.white_point), (0.0, 0.0, 0.0))

    def test_a_backlit_face_is_lifted(self) -> None:
        rgb, skin = portrait(0.35 + scene() * 0.6, SKIN * 0.3)

        self.assertGreater(suggest(rgb, skin).exposure, 0.1)

    def test_deep_skin_is_not_lifted_for_being_deep(self) -> None:
        rgb, skin = portrait(scene() * 0.95, [0.36, 0.24, 0.2])

        self.assertEqual(suggest(rgb, skin).exposure, 0.0)

    def test_a_face_in_an_underexposed_frame_is_lifted_with_it(self) -> None:
        rgb, skin = portrait(scene(), SKIN)
        under = linear_to_srgb(srgb_to_linear(rgb) * 0.4)

        self.assertEqual(suggest(rgb, skin).exposure, 0.0)
        self.assertGreater(suggest(under, skin).exposure, 0.1)

    def test_a_lift_never_clips_a_skin_channel(self) -> None:
        rgb, skin = portrait(scene() * 0.8, [0.93, 0.7, 0.58])
        adjust = suggest(rgb, skin)
        face = adjust_pixels(rgb[skin > 0], adjust)

        self.assertLess(float(np.percentile(face.max(axis=-1), 98)), 0.975)

    def test_orange_skin_is_pulled_back_and_a_red_dress_is_not(self) -> None:
        rgb, skin = portrait(scene(), [0.93, 0.6, 0.4], share=0.2)
        garment = dressed(rgb)
        adjust = suggest(rgb, skin)

        self.assertGreater(median_chroma(rgb[skin > 0]), SKIN_CHROMA_MAX + 0.02)
        self.assertEqual(adjust.saturation, 0.0)
        self.assertLess(adjust.vibrance, 0.0)
        self.assertLess(
            median_chroma(adjust_pixels(rgb[skin > 0], adjust)), median_chroma(rgb[skin > 0]) - 0.01
        )
        self.assertGreaterEqual(
            median_chroma(adjust_pixels(garment, adjust)), 0.9 * median_chroma(garment)
        )

    def test_weights_decide_which_pixels_count(self) -> None:
        dark = np.full((50, 3), 0.02)
        mid = np.repeat(np.linspace(0.02, 0.6, 50)[:, None], 3, axis=1)
        pixels = np.concatenate([dark, mid])
        only_mid = np.concatenate([np.zeros(50), np.ones(50)])

        self.assertEqual(suggest_adjust(pixels, only_mid), suggest_adjust(mid, np.ones(50)))
        self.assertGreater(
            suggest_adjust(pixels, np.ones(100)).exposure, suggest_adjust(mid, np.ones(50)).exposure
        )

    def test_nothing_left_to_read_is_refused(self) -> None:
        with self.assertRaises(NothingToAnalyseError):
            suggest_adjust(np.zeros((4, 3)), np.zeros(4))


class WandBookkeepingTests(unittest.TestCase):
    SUGGESTION = ColorAdjust(exposure=0.2, contrast=-0.1)

    def test_the_first_press_adds_the_suggestion_and_remembers_the_base(self) -> None:
        manual = ColorAdjust(warmth=0.3)

        adjust, auto = with_auto(manual, None, self.SUGGESTION)

        self.assertEqual(adjust, ColorAdjust(exposure=0.2, contrast=-0.1, warmth=0.3))
        self.assertEqual(auto, AutoAdjust(suggestion=self.SUGGESTION, base=manual))

    def test_a_new_suggestion_replaces_the_old_and_keeps_later_manual_moves(self) -> None:
        adjust, auto = with_auto(ColorAdjust(), None, self.SUGGESTION)
        tweaked = adjust.model_copy(update={"warmth": 0.4})

        again, _ = with_auto(tweaked, auto, ColorAdjust(exposure=-0.1))

        self.assertAlmostEqual(again.exposure, -0.1)
        self.assertAlmostEqual(again.contrast, 0.0)
        self.assertAlmostEqual(again.warmth, 0.4)

    def test_removing_a_rescaled_wand_restores_the_base(self) -> None:
        auto = AutoAdjust(amount=1.0, suggestion=self.SUGGESTION, base=ColorAdjust(shadows=0.2))
        composed = ColorAdjust(exposure=0.4, contrast=-0.2, shadows=0.2)

        self.assertEqual(without_auto(composed, auto), ColorAdjust(shadows=0.2))

    def test_the_sum_stays_within_each_tool_range(self) -> None:
        adjust, _ = with_auto(ColorAdjust(exposure=0.9), None, ColorAdjust(exposure=0.3))

        self.assertEqual(adjust.exposure, 1.0)


class ImageAnalysisTests(unittest.TestCase):
    def write(self, folder: Path, rgb: np.ndarray) -> Path:
        path = folder / "frame.png"
        Image.fromarray(np.round(rgb * 255).astype(np.uint8)).save(path)
        return path

    def test_the_crop_decides_what_is_read(self) -> None:
        frame = np.concatenate([np.full((40, 40, 3), 0.05), np.full((40, 40, 3), 0.6)], axis=1)
        with TemporaryDirectory() as folder:
            path = self.write(Path(folder), frame)
            dark = image_analysis_pixels(path, [], EditCropRect(x=0.0, width=0.5)).rgb
            bright = image_analysis_pixels(path, [], EditCropRect(x=0.5, width=0.5)).rgb

        self.assertLess(float(dark.mean()), 0.1)
        self.assertGreater(float(bright.mean()), 0.5)

    def test_masked_regions_count_for_nothing(self) -> None:
        frame = np.full((40, 80, 3), 0.5)
        frame[:, :40] = 0.0
        with TemporaryDirectory() as folder:
            path = self.write(Path(folder), frame)
            pixels, weights, _ = image_analysis_pixels(
                path, [MaskRegion(x=0.0, y=0.0, width=0.5, height=1.0, mode="blackout")], None
            )

        self.assertGreater(float(pixels[weights > 0].min()), 0.4)

    def test_the_skin_map_follows_the_crop(self) -> None:
        frame = np.full((40, 80, 3), 0.5)

        def left_half(rgb: np.ndarray) -> np.ndarray:
            skin = np.zeros(rgb.shape[:2])
            skin[:, : rgb.shape[1] // 2] = 1.0
            return skin

        with (
            TemporaryDirectory() as folder,
            patch("dataforge.modules.editing.color.auto.skin_map", side_effect=left_half),
        ):
            path = self.write(Path(folder), frame)
            left = image_analysis_pixels(path, [], EditCropRect(x=0.0, width=0.5))
            right = image_analysis_pixels(path, [], EditCropRect(x=0.5, width=0.5))

        self.assertEqual(len(left.skin), len(left.rgb))
        self.assertTrue((left.skin == 1.0).all())
        self.assertFalse(right.skin.any())

    def test_transparent_pixels_count_for_nothing(self) -> None:
        rgba = np.zeros((20, 20, 4))
        rgba[:, :10] = [0.5, 0.5, 0.5, 1.0]
        with TemporaryDirectory() as folder:
            path = self.write(Path(folder), rgba)
            pixels, weights, _ = image_analysis_pixels(path, [], None)

        self.assertAlmostEqual(float(weights.sum()), 200.0, delta=1.0)
        self.assertGreater(float(pixels[weights > 0].min()), 0.45)

    def test_suggest_image_adjust_runs_through_the_active_compute_pool(self) -> None:
        calls: list[str] = []

        class RecordingPool(InlineComputePool):
            def run(self, fn, /, *args, **kwargs):
                calls.append(fn.__name__)
                return super().run(fn, *args, **kwargs)

        frame = scene() * 0.45
        with TemporaryDirectory() as folder:
            path = self.write(Path(folder), frame)
            expected = suggest_adjust(*image_analysis_pixels(path, [], None))
            with use_compute_pool(RecordingPool()):
                actual = suggest_image_adjust(path, [], None)

        self.assertEqual(actual, expected)
        self.assertEqual(calls, ["_suggest_image_adjust_sync"])


@unittest.skipUnless(ffmpeg_path(), "ffmpeg is not installed")
class VideoAnalysisTests(unittest.TestCase):
    def grey_clip(self, folder: Path) -> Path:
        executable = ffmpeg_path()
        assert executable is not None
        clip = folder / "grey.mp4"
        subprocess.run(
            [
                executable,
                *("-v", "error", "-f", "lavfi", "-i", "color=c=0x808080:s=64x48:r=10:d=2"),
                *("-c:v", "libx264", "-pix_fmt", "yuv420p", str(clip)),
            ],
            check=True,
        )
        return clip

    def test_a_face_in_one_sampled_frame_is_a_passer_by(self) -> None:
        seen: list[int] = []

        def first_frame_only(rgb: np.ndarray) -> np.ndarray:
            seen.append(1)
            return np.full(rgb.shape[:2], 1.0 if len(seen) == 1 else 0.0)

        with TemporaryDirectory() as folder:
            clip = self.grey_clip(Path(folder))
            with patch(
                "dataforge.modules.editing.color.auto.skin_map", side_effect=first_frame_only
            ):
                once = video_analysis_pixels(clip, [], None, start=0.0, end=None, duration=2.0)
            with patch(
                "dataforge.modules.editing.color.auto.skin_map",
                side_effect=lambda rgb: np.ones(rgb.shape[:2]),
            ):
                always = video_analysis_pixels(clip, [], None, start=0.0, end=None, duration=2.0)

        self.assertFalse(once.skin.any())
        self.assertTrue(always.skin.all())

    def test_only_frames_inside_the_trim_are_read(self) -> None:
        executable = ffmpeg_path()
        assert executable is not None
        with TemporaryDirectory() as folder:
            clip = Path(folder) / "clip.mp4"
            subprocess.run(
                [
                    executable,
                    "-v",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "color=c=0x101010:s=64x48:r=10:d=2[a];color=c=0xd0d0d0:s=64x48:r=10:d=2[b];"
                    "[a][b]concat=n=2:v=1",
                    "-c:v",
                    "libx264",
                    "-pix_fmt",
                    "yuv420p",
                    str(clip),
                ],
                check=True,
            )

            dark = video_analysis_pixels(clip, [], None, start=0.0, end=1.8, duration=4.0).rgb
            bright = video_analysis_pixels(clip, [], None, start=2.2, end=None, duration=4.0).rgb

        self.assertLess(float(dark.mean()), 0.15)
        self.assertGreater(float(bright.mean()), 0.7)

    def test_suggest_video_adjust_runs_through_the_active_compute_pool(self) -> None:
        calls: list[str] = []

        class RecordingPool(InlineComputePool):
            def run(self, fn, /, *args, **kwargs):
                calls.append(fn.__name__)
                return super().run(fn, *args, **kwargs)

        with TemporaryDirectory() as folder:
            clip = self.grey_clip(Path(folder))
            expected = suggest_adjust(
                *video_analysis_pixels(clip, [], None, start=0.0, end=None, duration=2.0)
            )
            with use_compute_pool(RecordingPool()):
                actual = suggest_video_adjust(clip, [], None, start=0.0, end=None, duration=2.0)

        self.assertEqual(actual, expected)
        self.assertEqual(calls, ["_suggest_video_adjust_sync"])


if __name__ == "__main__":
    unittest.main()
