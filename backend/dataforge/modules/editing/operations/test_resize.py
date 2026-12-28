from __future__ import annotations

from testing_fixtures import isolate_test_database

isolate_test_database()

import unittest
from unittest.mock import patch

from PIL import Image

from dataforge.assets.edit_state import backup_path_for, edit_spec_path
from dataforge.assets.probe.video import SourceProbe
from dataforge.modules.editing.image import (
    apply_image_edit,
    read_image_edit_spec,
    revert_image_edit,
)
from dataforge.modules.editing.operations.resize import (
    preview_resize,
    run_resize_job,
    validate_resize_folder,
)
from dataforge.modules.editing.video import read_edit_spec
from dataforge.modules.editing.wire import EditCropRect, ImageEditSpec, ResizeSource, VideoEditSpec
from dataforge.platform.ffmpeg.run import FfmpegCancelled
from dataforge.platform.wire import SizeFit
from testing_fixtures import (
    TempMediaFolder,
    claimed_elsewhere,
    create_test_changes,
    get_test_context,
    write_animated_webp,
    write_edit_backup,
    write_edit_spec,
    write_image,
    write_mp4_video,
)


class ImageTests(unittest.TestCase):
    def setUp(self) -> None:
        self.changes = get_test_context().changes

    def test_renders_the_fit_and_keeps_the_original_for_a_revert(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "wide.png", width=400, height=150)
            original = media.read_bytes()

            result = run_resize_job(root, megapixels=0.02, multiple=32, changes=self.changes)

            self.assertEqual(result["stats"]["image_success"], 1)
            with Image.open(media) as resized:
                self.assertEqual(resized.size, (224, 96))
            self.assertEqual(backup_path_for(media).read_bytes(), original)

            revert_image_edit(media, changes=self.changes)
            self.assertEqual(media.read_bytes(), original)

    def test_the_fit_replaces_a_scale_and_keeps_every_other_edit(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "shot.png", width=400, height=300)
            crop = EditCropRect(x=0, y=0, width=0.5, height=1)
            apply_image_edit(
                media, ImageEditSpec(crop=crop, rotate=90, scale=0.5), changes=self.changes
            )

            run_resize_job(root, megapixels=0.02, multiple=8, changes=self.changes)

            spec = read_image_edit_spec(media)
            assert spec is not None
            self.assertEqual(spec.fit, SizeFit(megapixels=0.02, multiple=8))
            self.assertEqual((spec.crop, spec.rotate, spec.scale), (crop, 90, 1.0))
            with Image.open(media) as resized:
                self.assertEqual(resized.size, (176, 120))

    def test_a_second_run_with_the_same_fit_leaves_the_file_alone(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "wide.png", width=400, height=150)
            run_resize_job(root, megapixels=0.02, multiple=32, changes=self.changes)
            resized = media.read_bytes()

            result = run_resize_job(root, megapixels=0.02, multiple=32, changes=self.changes)

            self.assertEqual(result["stats"]["unchanged"], 1)
            self.assertEqual(media.read_bytes(), resized)

    def test_a_file_already_on_the_grid_and_under_budget_is_not_rewritten(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "grid.png", width=64, height=48)
            original = media.read_bytes()

            result = run_resize_job(root, megapixels=2.0, multiple=16, changes=self.changes)

            self.assertEqual(result["stats"]["unchanged"], 1)
            self.assertEqual(media.read_bytes(), original)
            self.assertFalse(backup_path_for(media).exists())

    def test_a_file_smaller_than_one_cell_is_skipped_untouched(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "strip.png", width=400, height=20)

            result = run_resize_job(root, megapixels=1.0, multiple=32, changes=self.changes)

            self.assertEqual(result["stats"]["skipped"], 1)
            self.assertIsNone(read_image_edit_spec(media))

    def test_an_animated_webp_is_skipped_rather_than_flattened(self) -> None:
        with TempMediaFolder() as root:
            media = write_animated_webp(root, width=400, height=150)
            original = media.read_bytes()

            result = run_resize_job(root, megapixels=0.02, multiple=32, changes=self.changes)

            self.assertEqual(result["stats"]["skipped"], 1)
            [entry] = result["results"]
            self.assertIn("Convert it to MP4", entry["message"])
            self.assertEqual(media.read_bytes(), original)
            self.assertFalse(backup_path_for(media).exists())
            self.assertFalse(edit_spec_path(media).exists())

    def test_only_larger_snaps_a_smaller_file_to_the_grid_without_enlarging_it(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "small.png", width=100, height=50)

            result = run_resize_job(
                root, megapixels=0.02, multiple=8, mode="larger", changes=self.changes
            )

            self.assertEqual(result["stats"]["image_success"], 1)
            with Image.open(media) as snapped:
                self.assertEqual(snapped.size, (96, 48))

    def test_only_smaller_enlarges_small_files_and_snaps_larger_ones(self) -> None:
        with TempMediaFolder() as root:
            small = write_image(root, "small.png", width=100, height=50)
            large = write_image(root, "large.png", width=400, height=300)

            result = run_resize_job(
                root, megapixels=0.02, multiple=8, mode="smaller", changes=self.changes
            )

            self.assertEqual(result["stats"]["image_success"], 2)
            with Image.open(small) as enlarged, Image.open(large) as snapped:
                self.assertEqual((enlarged.size, snapped.size), ((208, 104), (400, 296)))
            spec = read_image_edit_spec(small)
            assert spec is not None
            self.assertEqual(spec.fit, SizeFit(megapixels=0.02, multiple=8, mode="smaller"))

    def test_both_enlarges_and_shrinks_to_the_budget(self) -> None:
        with TempMediaFolder() as root:
            small = write_image(root, "small.png", width=100, height=50)
            large = write_image(root, "large.png", width=400, height=300)

            run_resize_job(root, megapixels=0.02, multiple=8, mode="both", changes=self.changes)

            with Image.open(small) as enlarged, Image.open(large) as shrunk:
                self.assertEqual((enlarged.size, shrunk.size), ((208, 104), (168, 128)))

    def test_a_second_pass_the_other_way_keeps_what_the_first_pass_shrank(self) -> None:
        with TempMediaFolder() as root:
            small = write_image(root, "small.png", width=100, height=50)
            large = write_image(root, "large.png", width=400, height=300)
            run_resize_job(root, megapixels=0.02, multiple=8, mode="larger", changes=self.changes)
            shrunk = large.read_bytes()

            result = run_resize_job(
                root, megapixels=0.05, multiple=8, mode="smaller", changes=self.changes
            )

            self.assertEqual(
                (result["stats"]["image_success"], result["stats"]["unchanged"]), (1, 1)
            )
            self.assertEqual(large.read_bytes(), shrunk)
            with Image.open(small) as enlarged:
                self.assertEqual(enlarged.size, (320, 160))

    def test_a_manual_scale_the_mode_would_not_touch_is_kept(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "small.png", width=100, height=50)
            apply_image_edit(media, ImageEditSpec(scale=0.5), changes=self.changes)

            result = run_resize_job(
                root, megapixels=2.0, multiple=8, mode="larger", changes=self.changes
            )

            self.assertEqual(result["stats"]["unchanged"], 1)
            spec = read_image_edit_spec(media)
            assert spec is not None
            self.assertEqual((spec.fit, spec.scale), (None, 0.5))

    def test_a_file_only_snapped_to_the_grid_moves_to_a_new_grid(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "small.png", width=100, height=50)
            run_resize_job(root, megapixels=0.02, multiple=8, mode="larger", changes=self.changes)

            result = run_resize_job(
                root, megapixels=0.02, multiple=32, mode="larger", changes=self.changes
            )

            self.assertEqual(result["stats"]["image_success"], 1)
            with Image.open(media) as snapped:
                self.assertEqual(snapped.size, (96, 32))

    def test_a_file_open_in_a_render_is_reported_busy(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "busy.png", width=400, height=150)

            with claimed_elsewhere(media):
                result = run_resize_job(root, megapixels=0.02, multiple=32, changes=self.changes)

            self.assertEqual(result["stats"]["busy"], 1)

    def test_only_the_selection_is_resized(self) -> None:
        with TempMediaFolder() as root:
            chosen = write_image(root, "chosen.png", width=400, height=150)
            other = write_image(root, "other.png", width=400, height=150)

            run_resize_job(
                root, megapixels=0.02, multiple=32, selected_paths=[chosen], changes=self.changes
            )

            self.assertTrue(backup_path_for(chosen).exists())
            self.assertFalse(backup_path_for(other).exists())


class ResetTests(unittest.TestCase):
    def setUp(self) -> None:
        self.changes = create_test_changes()

    def test_reset_clears_the_fit_and_scale_but_keeps_other_edits(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "shot.png", width=400, height=300)
            crop = EditCropRect(x=0, y=0, width=0.5, height=1)
            apply_image_edit(
                media, ImageEditSpec(crop=crop, rotate=90, scale=0.5), changes=self.changes
            )
            run_resize_job(root, megapixels=0.02, multiple=8, changes=self.changes)

            result = run_resize_job(
                root, megapixels=0.02, multiple=8, reset_size=True, changes=self.changes
            )

            self.assertEqual(result["stats"]["image_success"], 1)
            spec = read_image_edit_spec(media)
            assert spec is not None
            self.assertEqual((spec.fit, spec.scale), (None, 1.0))
            self.assertEqual((spec.crop, spec.rotate), (crop, 90))
            with Image.open(media) as reset:
                self.assertEqual(reset.size, (300, 200))

    def test_resetting_the_only_edit_restores_the_original(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "wide.png", width=400, height=150)
            original = media.read_bytes()
            run_resize_job(root, megapixels=0.02, multiple=32, changes=self.changes)

            result = run_resize_job(
                root, megapixels=0.02, multiple=32, reset_size=True, changes=self.changes
            )

            self.assertEqual(result["stats"]["image_success"], 1)
            self.assertEqual(media.read_bytes(), original)
            self.assertFalse(backup_path_for(media).exists())
            self.assertFalse(edit_spec_path(media).exists())

    def test_reset_leaves_unresized_files_untouched(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "wide.png", width=400, height=150)
            original = media.read_bytes()

            result = run_resize_job(
                root, megapixels=0.02, multiple=32, reset_size=True, changes=self.changes
            )

            self.assertEqual(result["stats"]["unchanged"], 1)
            self.assertEqual(media.read_bytes(), original)
            self.assertFalse(edit_spec_path(media).exists())


class PreviewTests(unittest.TestCase):
    def setUp(self) -> None:
        self.changes = create_test_changes()

    def test_an_edited_image_starts_from_its_cropped_and_turned_original(self) -> None:
        with TempMediaFolder() as root:
            write_image(root, "plain.png", width=400, height=150)
            media = write_image(root, "shot.png", width=400, height=300)
            crop = EditCropRect(x=0, y=0, width=0.5, height=1)
            apply_image_edit(media, ImageEditSpec(crop=crop, rotate=90), changes=self.changes)
            run_resize_job(
                root, megapixels=0.02, multiple=8, selected_paths=[media], changes=self.changes
            )

            sources = preview_resize(root)

            fit = SizeFit(megapixels=0.02, multiple=8)
            self.assertEqual(sources, {str(media): ResizeSource(width=300, height=200, fit=fit)})

    def test_only_the_selection_is_read(self) -> None:
        with TempMediaFolder() as root:
            chosen = write_image(root, "chosen.png", width=400, height=300)
            other = write_image(root, "other.png", width=400, height=300)
            for media in (chosen, other):
                apply_image_edit(media, ImageEditSpec(scale=0.5), changes=self.changes)

            sources = preview_resize(root, selected_paths=[chosen])

            self.assertEqual(sources, {str(chosen): ResizeSource(width=400, height=300, scale=0.5)})

    def test_a_file_replaced_outside_dataforge_starts_from_itself(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "shot.png", width=400, height=300)
            apply_image_edit(media, ImageEditSpec(scale=0.5), changes=self.changes)
            write_image(root, "shot.png", width=640, height=480)

            self.assertEqual(preview_resize(root), {})

    def test_an_unreadable_original_has_no_size(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "shot.png", width=400, height=300)
            apply_image_edit(media, ImageEditSpec(scale=0.5), changes=self.changes)
            backup_path_for(media).write_bytes(b"not a picture")

            [source] = preview_resize(root).values()

            self.assertEqual((source.width, source.height, source.scale), (None, None, 0.5))


@patch(
    "dataforge.modules.editing.operations.resize.probe_source",
    return_value=SourceProbe(size=(3840, 2160)),
)
class VideoTests(unittest.TestCase):
    def setUp(self) -> None:
        self.changes = create_test_changes()

    def test_the_preview_reads_the_cropped_frame_and_the_stored_rate(self, _probe) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root)
            write_edit_backup(media)
            crop = EditCropRect(x=0, y=0, width=0.5, height=1)
            write_edit_spec(media, VideoEditSpec(crop=crop, scale=0.5, frame_rate=16))

            self.assertEqual(
                preview_resize(root),
                {str(media): ResizeSource(width=1920, height=2160, scale=0.5, frame_rate=16)},
            )

    def test_stores_the_fit_and_renders_with_the_probe(self, probe) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root)
            write_edit_spec(media, VideoEditSpec(trim_start=1.0, scale=0.5))

            with patch("dataforge.modules.editing.operations.spec_batch.apply_video_edit") as apply:
                result = run_resize_job(
                    root, megapixels=2.0, multiple=32, ffmpeg="ffmpeg", changes=self.changes
                )

            self.assertEqual(result["stats"]["video_success"], 1)
            spec = apply.call_args.args[1]
            self.assertEqual(spec.fit, SizeFit(megapixels=2.0, multiple=32))
            self.assertEqual((spec.trim_start, spec.scale), (1.0, 1.0))
            self.assertIs(apply.call_args.kwargs["probe"], probe.return_value)

    def test_the_mode_is_stored_with_the_fit(self, _probe) -> None:
        with TempMediaFolder() as root:
            write_mp4_video(root)

            with patch("dataforge.modules.editing.operations.spec_batch.apply_video_edit") as apply:
                run_resize_job(
                    root,
                    megapixels=2.0,
                    multiple=32,
                    mode="both",
                    ffmpeg="ffmpeg",
                    changes=self.changes,
                )

            self.assertEqual(
                apply.call_args.args[1].fit, SizeFit(megapixels=2.0, multiple=32, mode="both")
            )

    def test_a_frame_rate_is_stored_with_the_fit(self, _probe) -> None:
        with TempMediaFolder() as root:
            write_mp4_video(root)

            with patch("dataforge.modules.editing.operations.spec_batch.apply_video_edit") as apply:
                run_resize_job(
                    root,
                    megapixels=2.0,
                    multiple=32,
                    frame_rate=16,
                    ffmpeg="ffmpeg",
                    changes=self.changes,
                )

            self.assertEqual(apply.call_args.args[1].frame_rate, 16)

    def test_a_new_frame_rate_alone_still_renders(self, _probe) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root)
            fit = SizeFit(megapixels=2.0, multiple=32)
            write_edit_spec(media, VideoEditSpec(fit=fit, frame_rate=24))

            with patch("dataforge.modules.editing.operations.spec_batch.apply_video_edit") as apply:
                changed = run_resize_job(
                    root,
                    megapixels=2.0,
                    multiple=32,
                    frame_rate=16,
                    ffmpeg="ffmpeg",
                    changes=self.changes,
                )
                kept = run_resize_job(
                    root, megapixels=2.0, multiple=32, ffmpeg="ffmpeg", changes=self.changes
                )

            self.assertEqual(changed["stats"]["video_success"], 1)
            self.assertEqual(apply.call_args.args[1].frame_rate, 16)
            # Keep leaves the stored rate alone.
            self.assertEqual(kept["stats"]["unchanged"], 1)

    def test_reset_size_keeps_the_frame_rate(self, _probe) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root)
            write_edit_backup(media)
            fit = SizeFit(megapixels=2.0, multiple=32)
            write_edit_spec(media, VideoEditSpec(fit=fit, frame_rate=16))

            with patch("dataforge.modules.editing.operations.spec_batch.apply_video_edit") as apply:
                run_resize_job(
                    root,
                    megapixels=2.0,
                    multiple=32,
                    reset_size=True,
                    ffmpeg="ffmpeg",
                    changes=self.changes,
                )

            self.assertEqual(
                (apply.call_args.args[1].fit, apply.call_args.args[1].frame_rate), (None, 16)
            )

    def test_a_failed_render_leaves_the_edit_as_it_was(self, _probe) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root)

            with patch(
                "dataforge.modules.editing.operations.spec_batch.apply_video_edit",
                side_effect=RuntimeError("ffmpeg failed"),
            ):
                result = run_resize_job(
                    root, megapixels=2.0, multiple=32, ffmpeg="ffmpeg", changes=self.changes
                )

            self.assertEqual(result["stats"]["ffmpeg_error"], 1)
            self.assertIsNone(read_edit_spec(media))

    def test_a_cancelled_render_stops_the_run(self, _probe) -> None:
        with TempMediaFolder() as root:
            write_mp4_video(root, "first.mp4")
            write_mp4_video(root, "second.mp4")

            with patch(
                "dataforge.modules.editing.operations.spec_batch.apply_video_edit",
                side_effect=FfmpegCancelled,
            ):
                result = run_resize_job(
                    root, megapixels=2.0, multiple=32, ffmpeg="ffmpeg", changes=self.changes
                )

            self.assertEqual(result["stats"]["cancelled"], 2)

    def test_reset_keeps_other_video_edits_without_probing(self, probe) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root)
            write_edit_backup(media)
            fit = SizeFit(megapixels=2.0, multiple=32)
            write_edit_spec(media, VideoEditSpec(trim_start=1.0, fit=fit))

            with patch("dataforge.modules.editing.operations.spec_batch.apply_video_edit") as apply:
                result = run_resize_job(
                    root,
                    megapixels=2.0,
                    multiple=32,
                    reset_size=True,
                    ffmpeg="ffmpeg",
                    changes=self.changes,
                )

            self.assertEqual(result["stats"]["video_success"], 1)
            spec = apply.call_args.args[1]
            self.assertEqual((spec.fit, spec.scale, spec.trim_start), (None, 1.0, 1.0))
            probe.assert_not_called()


class ValidationTests(unittest.TestCase):
    def test_a_folder_without_editable_media_is_refused(self) -> None:
        with TempMediaFolder() as root:
            (root / "notes.txt").write_text("text", encoding="utf-8")

            with self.assertRaises(ValueError):
                validate_resize_folder(root)

    def test_a_missing_folder_is_refused(self) -> None:
        with TempMediaFolder() as root, self.assertRaises(ValueError):
            validate_resize_folder(root / "missing")


if __name__ == "__main__":
    unittest.main()
