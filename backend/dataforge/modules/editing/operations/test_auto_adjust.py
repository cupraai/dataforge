from __future__ import annotations

from testing_fixtures import isolate_test_database

isolate_test_database()

import unittest
from unittest.mock import patch

import numpy as np
from PIL import Image

from dataforge.assets.edit_state import backup_path_for, edit_spec_path
from dataforge.assets.probe.video import SourceProbe
from dataforge.modules.editing.color.auto import suggest_adjust
from dataforge.modules.editing.image import apply_image_edit, read_image_edit_spec
from dataforge.modules.editing.operations.auto_adjust import run_auto_adjust_job
from dataforge.modules.editing.wire import (
    AutoAdjust,
    ColorAdjust,
    EditCropRect,
    ImageEditSpec,
    MaskRegion,
    VideoEditSpec,
)
from dataforge.platform.compute import ComputeWorkerError
from testing_fixtures import (
    TempMediaFolder,
    create_test_changes,
    write_animated_webp,
    write_edit_spec,
    write_image,
    write_mp4_video,
)

DARK = (40, 32, 28)
DARK_PIXELS = np.full((64, 3), 0.15)


def results_by_name(result: dict[str, object]) -> dict[str, dict[str, object]]:
    results = result["results"]
    assert isinstance(results, list)
    return {str(entry["name"]): entry for entry in results}


class ImageTests(unittest.TestCase):
    def setUp(self) -> None:
        self.changes = create_test_changes()

    def test_reset_clears_manual_and_auto_color_but_keeps_other_edits(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png", width=80, height=40, color=DARK)
            original = media.read_bytes()
            earlier = ImageEditSpec(
                crop=EditCropRect(x=0, y=0, width=0.5, height=1),
                masks=[MaskRegion(x=0, y=0, width=1, height=1)],
                mirror_h=True,
                mirror_v=True,
                rotate=90,
                scale=0.5,
                adjust=ColorAdjust(tint=0.2, hue=30, definition=0.4),
                auto_adjust=AutoAdjust(suggestion=ColorAdjust(exposure=0.3)),
            )
            apply_image_edit(media, earlier, changes=self.changes)

            with patch(
                "dataforge.modules.editing.operations.auto_adjust.suggest_image_adjust"
            ) as analyse:
                result = run_auto_adjust_job(
                    root, reset_adjustments=True, replace_adjustments=True, changes=self.changes
                )

            self.assertEqual(result["stats"]["image_success"], 1)
            self.assertEqual(
                read_image_edit_spec(media),
                earlier.model_copy(update={"adjust": ColorAdjust(), "auto_adjust": None}),
            )
            self.assertEqual(backup_path_for(media).read_bytes(), original)
            analyse.assert_not_called()
            with Image.open(media) as edited:
                self.assertEqual(edited.size, (20, 20))
                self.assertEqual(edited.getpixel((0, 0)), DARK)

    def test_reset_leaves_unadjusted_files_untouched(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png", color=DARK)
            original = media.read_bytes()

            result = run_auto_adjust_job(root, reset_adjustments=True, changes=self.changes)

            self.assertEqual(result["stats"]["unchanged"], 1)
            self.assertEqual(media.read_bytes(), original)
            self.assertFalse(backup_path_for(media).exists())
            self.assertFalse(edit_spec_path(media).exists())

    def test_reset_clears_auto_state_even_if_color_values_are_already_zero(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png", color=DARK)
            original = media.read_bytes()
            apply_image_edit(
                media,
                ImageEditSpec(auto_adjust=AutoAdjust(amount=0, suggestion=ColorAdjust())),
                changes=self.changes,
            )

            result = run_auto_adjust_job(root, reset_adjustments=True, changes=self.changes)

            self.assertEqual(result["stats"]["success"], 1)
            self.assertEqual(media.read_bytes(), original)
            self.assertFalse(edit_spec_path(media).exists())

    def test_resetting_the_only_edit_restores_the_original(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "dusk.png", color=DARK)
            original = media.read_bytes()
            run_auto_adjust_job(root, changes=self.changes)
            self.assertTrue(backup_path_for(media).exists())

            result = run_auto_adjust_job(root, reset_adjustments=True, changes=self.changes)

            self.assertEqual(result["stats"]["image_success"], 1)
            self.assertEqual(media.read_bytes(), original)
            self.assertFalse(backup_path_for(media).exists())
            self.assertFalse(edit_spec_path(media).exists())

    def test_renders_the_suggestion_and_keeps_the_original(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "dusk.png", color=DARK)
            original = media.read_bytes()

            result = run_auto_adjust_job(root, changes=self.changes)

            self.assertEqual(result["stats"]["image_success"], 1)
            self.assertEqual(backup_path_for(media).read_bytes(), original)
            spec = read_image_edit_spec(media)
            assert spec is not None and spec.auto_adjust is not None
            self.assertGreater(spec.adjust.exposure, 0)
            self.assertEqual(spec.adjust, spec.auto_adjust.suggestion)
            with Image.open(media) as edited:
                self.assertGreater(edited.getpixel((0, 0))[0], DARK[0])

    def test_a_second_run_leaves_an_adjusted_file_alone(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "dusk.png", color=DARK)
            run_auto_adjust_job(root, changes=self.changes)
            adjusted = media.read_bytes()

            result = run_auto_adjust_job(root, changes=self.changes)

            self.assertEqual(result["stats"]["unchanged"], 1)
            self.assertEqual(media.read_bytes(), adjusted)

    def test_an_earlier_edit_is_kept_and_analysed_through_its_crop(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "dusk.png", width=80, height=40, color=DARK)
            crop = EditCropRect(x=0.0, y=0.0, width=0.5, height=1.0)
            apply_image_edit(
                media, ImageEditSpec(crop=crop, adjust=ColorAdjust(tint=0.2)), changes=self.changes
            )

            run_auto_adjust_job(root, changes=self.changes)

            spec = read_image_edit_spec(media)
            assert spec is not None and spec.auto_adjust is not None
            self.assertEqual(spec.crop, crop)
            self.assertAlmostEqual(spec.adjust.tint, 0.2 + spec.auto_adjust.suggestion.tint)
            with Image.open(media) as edited:
                self.assertEqual(edited.size, (40, 40))

    def test_replacing_starts_the_color_over_but_keeps_the_rest_of_the_edit(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "dusk.png", width=80, height=40, color=DARK)
            crop = EditCropRect(x=0.0, y=0.0, width=0.5, height=1.0)
            manual = ColorAdjust(tint=0.2, hue=30.0, definition=0.4)
            apply_image_edit(media, ImageEditSpec(crop=crop, adjust=manual), changes=self.changes)

            run_auto_adjust_job(root, replace_adjustments=True, changes=self.changes)

            spec = read_image_edit_spec(media)
            assert spec is not None and spec.auto_adjust is not None
            self.assertEqual(spec.crop, crop)
            self.assertEqual(spec.adjust, spec.auto_adjust.suggestion)
            self.assertEqual(spec.auto_adjust.base, ColorAdjust())

    def test_replacing_a_clean_auto_adjust_leaves_it_alone(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "dusk.png", color=DARK)
            run_auto_adjust_job(root, changes=self.changes)
            adjusted = media.read_bytes()

            result = run_auto_adjust_job(root, replace_adjustments=True, changes=self.changes)

            self.assertEqual(result["stats"]["unchanged"], 1)
            self.assertEqual(media.read_bytes(), adjusted)

    def test_a_fully_masked_file_is_skipped(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "dusk.png", color=DARK)
            write_edit_spec(media, ImageEditSpec(masks=[MaskRegion(x=0, y=0, width=1, height=1)]))

            result = run_auto_adjust_job(root, changes=self.changes)

            self.assertEqual(result["stats"]["skipped"], 1)
            self.assertFalse(backup_path_for(media).exists())

    def test_an_animated_webp_is_skipped_rather_than_flattened(self) -> None:
        with TempMediaFolder() as root:
            media = write_animated_webp(root, colours=((*DARK, 255), (60, 48, 40, 255)))
            original = media.read_bytes()

            result = run_auto_adjust_job(root, changes=self.changes)

            self.assertEqual(result["stats"]["skipped"], 1)
            self.assertIn("Convert it to MP4", results_by_name(result)["loop.webp"]["message"])
            self.assertEqual(media.read_bytes(), original)
            self.assertFalse(backup_path_for(media).exists())

    def test_an_unreadable_file_fails_without_stopping_the_rest(self) -> None:
        with TempMediaFolder() as root:
            (root / "broken.png").write_bytes(b"not an image")
            write_image(root, "dusk.png", color=DARK)

            result = run_auto_adjust_job(root, changes=self.changes)

            self.assertEqual(results_by_name(result)["broken.png"]["status"], "read_error")
            self.assertEqual(result["stats"]["success"], 1)

    def test_a_crashed_worker_fails_only_that_file_and_continues(self) -> None:
        with TempMediaFolder() as root:
            write_image(root, "a_first.png", color=DARK)
            write_image(root, "b_second.png", color=DARK)

            seen: list[str] = []

            def fail_first(source, masks, crop):
                seen.append(source.name)
                if source.name == "a_first.png":
                    raise ComputeWorkerError("Compute worker exited unexpectedly (exit code 1)")
                return ColorAdjust(exposure=0.25)

            with patch(
                "dataforge.modules.editing.operations.auto_adjust.suggest_image_adjust",
                side_effect=fail_first,
            ):
                result = run_auto_adjust_job(root, changes=self.changes)

            self.assertEqual(results_by_name(result)["a_first.png"]["status"], "ffmpeg_error")
            self.assertEqual(results_by_name(result)["b_second.png"]["status"], "success")
            self.assertEqual(result["stats"]["image_success"], 1)
            self.assertEqual(result["stats"]["ffmpeg_error"], 1)
            self.assertEqual(len(seen), 2)


@patch(
    "dataforge.modules.editing.operations.auto_adjust.probe_source",
    return_value=SourceProbe(seconds=10.0),
)
@patch(
    "dataforge.modules.editing.operations.auto_adjust.suggest_video_adjust",
    return_value=suggest_adjust(DARK_PIXELS, np.ones(64)),
)
class VideoTests(unittest.TestCase):
    def setUp(self) -> None:
        self.changes = create_test_changes()

    def test_reset_keeps_all_other_video_edits_and_skips_analysis(self, analyse, probe) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root)
            earlier = VideoEditSpec(
                trim_start=2,
                trim_end=6,
                crop=EditCropRect(x=0, y=0, width=0.5, height=1),
                masks=[MaskRegion(x=0, y=0, width=1, height=1)],
                speed=1.5,
                scale=0.5,
                volume=0,
                adjust=ColorAdjust(exposure=0.3, noise_reduction=0.5),
                auto_adjust=AutoAdjust(suggestion=ColorAdjust(exposure=0.3)),
            )
            write_edit_spec(media, earlier)

            with patch("dataforge.modules.editing.operations.spec_batch.apply_video_edit") as apply:
                result = run_auto_adjust_job(
                    root, reset_adjustments=True, ffmpeg="ffmpeg", changes=self.changes
                )

            self.assertEqual(result["stats"]["video_success"], 1)
            self.assertEqual(
                apply.call_args.args[1],
                earlier.model_copy(update={"adjust": ColorAdjust(), "auto_adjust": None}),
            )
            self.assertEqual(apply.call_args.kwargs["ffmpeg"], "ffmpeg")
            analyse.assert_not_called()
            probe.assert_not_called()

    def test_reads_the_kept_range_and_renders_the_suggestion(self, analyse, _probe) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root)
            write_edit_spec(media, VideoEditSpec(trim_start=2.0, trim_end=6.0))

            with patch("dataforge.modules.editing.operations.spec_batch.apply_video_edit") as apply:
                result = run_auto_adjust_job(root, ffmpeg="ffmpeg", changes=self.changes)

            self.assertEqual(result["stats"]["video_success"], 1)
            self.assertEqual(analyse.call_args.kwargs, {"start": 2.0, "end": 6.0, "duration": 10.0})
            spec = apply.call_args.args[1]
            self.assertEqual((spec.trim_start, spec.trim_end), (2.0, 6.0))
            self.assertEqual(spec.adjust, suggest_adjust(DARK_PIXELS, np.ones(64)))


if __name__ == "__main__":
    unittest.main()
