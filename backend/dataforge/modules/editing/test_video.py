"""Even-rounding cases match ``frontend/src/features/gallery/lib/videoEdit.test.ts``."""

from __future__ import annotations

from testing_fixtures import (
    isolate_test_database,
    write_edit_spec,
)

isolate_test_database()

import subprocess
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np
from pydantic import ValidationError

from dataforge.assets import edit_state as edit_sidecars
from dataforge.assets.constants import EDIT_TEMP_SUFFIX
from dataforge.modules.editing import audio_effects
from dataforge.modules.editing import video as video_edit
from dataforge.modules.editing.color.adjust import adjust_lut, adjust_pixels
from dataforge.modules.editing.color.detail import apply_detail
from dataforge.modules.editing.constants import VIDEO_EDIT_MUXERS
from dataforge.modules.editing.wire import (
    AutoAdjust,
    ColorAdjust,
    EditCropRect,
    MaskRegion,
    StyleEffect,
    VideoEditSpec,
)
from dataforge.platform.ffmpeg.run import FfmpegCancelled
from dataforge.platform.wire import SizeFit
from testing_fixtures import TempMediaFolder, create_test_changes, write_mp4_video

SOURCE = Path("clip.mp4.bak")
DESTINATION = Path("clip.mp4.edit-tmp")

HEAD = [
    "ffmpeg",
    "-nostdin",
    "-hide_banner",
    "-nostats",
    "-loglevel",
    "error",
    "-progress",
    "pipe:1",
    "-y",
]
MAPS = ["-map", "0:v:0", "-map", "0:a:0?"]
VIDEO_CODEC = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p"]
AUDIO_REENCODE = ["-c:a", "aac", "-b:a", "192k"]
AUDIO_COPY = ["-c:a", "copy"]
FASTSTART = ["-movflags", "+faststart"]


def command_for(
    spec: VideoEditSpec,
    *,
    muxer: str = "mp4",
    frame_rate: float | None = None,
    source_size: tuple[int, int] | None = None,
) -> list[str]:
    return video_edit.build_video_edit_command(
        SOURCE,
        DESTINATION,
        spec,
        executable="ffmpeg",
        muxer=muxer,
        frame_rate=frame_rate,
        source_size=source_size,
    )


def graph_for(spec: VideoEditSpec, size: tuple[int, int] = (640, 360)) -> str:
    command = command_for(spec, source_size=size)
    return command[command.index("-filter_complex") + 1]


class BuildVideoEditCommandTests(unittest.TestCase):
    def test_an_untouched_spec_only_remuxes(self) -> None:
        self.assertEqual(
            command_for(VideoEditSpec()),
            [
                *HEAD,
                "-i",
                str(SOURCE),
                *MAPS,
                *VIDEO_CODEC,
                *AUDIO_COPY,
                *FASTSTART,
                "-f",
                "mp4",
                str(DESTINATION),
            ],
        )

    def test_trim_uses_input_seeking_and_a_duration(self) -> None:
        """As output options these would be measured on the retimed output timeline."""
        command = command_for(VideoEditSpec(trim_start=1.5, trim_end=4.75))

        self.assertEqual(
            command,
            [
                *HEAD,
                "-ss",
                "1.500",
                "-t",
                "3.250",
                "-i",
                str(SOURCE),
                *MAPS,
                *VIDEO_CODEC,
                *AUDIO_REENCODE,
                *FASTSTART,
                "-f",
                "mp4",
                str(DESTINATION),
            ],
        )
        self.assertLess(command.index("-ss"), command.index("-i"))
        self.assertLess(command.index("-t"), command.index("-i"))

    def test_an_open_ended_trim_omits_the_duration(self) -> None:
        command = command_for(VideoEditSpec(trim_start=2.0))

        self.assertIn("-ss", command)
        self.assertNotIn("-t", command)

    def test_a_trim_from_zero_omits_the_seek(self) -> None:
        command = command_for(VideoEditSpec(trim_end=3.0))

        self.assertNotIn("-ss", command)
        self.assertEqual(command[command.index("-t") + 1], "3.000")

    def test_a_known_frame_rate_seeks_half_a_frame_before_the_in_point(self) -> None:
        """Between two PTS values, so the first kept frame survives a rounded timestamp."""
        command = command_for(VideoEditSpec(trim_start=1.0, trim_end=2.0), frame_rate=30.0)

        self.assertEqual(command[command.index("-ss") + 1], "0.983")
        self.assertEqual(command[command.index("-t") + 1], "0.983")

    def test_the_duration_is_the_take_less_half_a_frame_not_the_seek_span(self) -> None:
        """After an input seek, `-t` counts from the first decoded frame, not from `-ss`."""
        frame = 1001 / 24000
        spec = VideoEditSpec(trim_start=80 * frame, trim_end=111 * frame)

        command = command_for(spec, frame_rate=24000 / 1001)

        self.assertEqual(command[command.index("-ss") + 1], "3.316")
        self.assertEqual(command[command.index("-t") + 1], "1.272")

    def test_a_centred_trim_from_zero_keeps_the_seek_off(self) -> None:
        """Nothing precedes frame 0, so only the out edge moves."""
        command = command_for(VideoEditSpec(trim_end=3.0), frame_rate=30.0)

        self.assertNotIn("-ss", command)
        self.assertEqual(command[command.index("-t") + 1], "2.983")

    def test_crop_is_expressed_against_the_frame_variables(self) -> None:
        spec = VideoEditSpec(crop=EditCropRect(x=0.1, y=0.2, width=0.5, height=0.6))

        self.assertEqual(
            command_for(spec)[command_for(spec).index("-vf") + 1],
            "crop='max(2,trunc(iw*0.500000/2)*2)':'max(2,trunc(ih*0.600000/2)*2)'"
            ":trunc(iw*0.100000/2)*2:trunc(ih*0.200000/2)*2",
        )

    def test_scale_truncates_both_axes_the_same_way(self) -> None:
        command = command_for(VideoEditSpec(scale=0.5))

        self.assertEqual(
            command[command.index("-vf") + 1],
            "scale='max(2,trunc(iw*0.500000/2)*2)':'max(2,trunc(ih*0.500000/2)*2)'",
        )

    def test_a_fit_scales_to_cover_then_trims_the_grid_sliver_from_the_center(self) -> None:
        spec = VideoEditSpec(fit=SizeFit(megapixels=2.0, multiple=32))

        command = command_for(spec, source_size=(3840, 2160))

        self.assertEqual(
            command[command.index("-vf") + 1],
            "scale=1934:1088:flags=lanczos+accurate_rnd,crop=1920:1088:6:0,setsar=1",
        )

    def test_a_fit_is_measured_against_the_cropped_frame(self) -> None:
        spec = VideoEditSpec(
            crop=EditCropRect(x=0, y=0, width=0.5, height=1),
            fit=SizeFit(megapixels=64.0, multiple=32),
        )

        command = command_for(spec, source_size=(1920, 1080))

        self.assertTrue(command[command.index("-vf") + 1].endswith(",crop=960:1056:0:12,setsar=1"))

    def test_a_frame_the_mode_does_not_scale_is_cropped_to_the_grid_without_scaling(self) -> None:
        spec = VideoEditSpec(fit=SizeFit(megapixels=64.0, multiple=32))

        command = command_for(spec, source_size=(1000, 1000))

        self.assertEqual(command[command.index("-vf") + 1], "crop=992:992:4:4,setsar=1")

    def test_a_fit_that_changes_nothing_adds_no_filter(self) -> None:
        spec = VideoEditSpec(fit=SizeFit(megapixels=64.0, multiple=8))

        self.assertNotIn("-vf", command_for(spec, source_size=(1920, 1080)))

    def test_a_fit_without_a_frame_size_refuses_to_render(self) -> None:
        with self.assertRaises(RuntimeError):
            command_for(VideoEditSpec(fit=SizeFit(megapixels=2.0, multiple=32)))

    def test_filters_run_crop_then_scale_then_retime(self) -> None:
        spec = VideoEditSpec(
            crop=EditCropRect(x=0.0, y=0.25, width=1.0, height=0.5), speed=2.0, scale=0.5
        )
        command = command_for(spec)

        chain = command[command.index("-vf") + 1]
        self.assertTrue(chain.startswith("crop="))
        self.assertLess(chain.index("crop="), chain.index(",scale="))
        self.assertLess(chain.index(",scale="), chain.index(",setpts=PTS/2.000000"))
        self.assertTrue(chain.endswith(",setpts=PTS/2.000000"))

    def test_the_lut_runs_after_the_geometry_and_timing_filters(self) -> None:
        spec = VideoEditSpec(scale=0.5, speed=2.0, adjust=ColorAdjust(exposure=0.2, hue=45.0))

        filters = command_for(spec, frame_rate=24.0)
        chain = filters[filters.index("-vf") + 1]

        self.assertLess(chain.index("scale="), chain.index("setpts=PTS/2.000000"))
        self.assertLess(chain.index("setpts=PTS/2.000000"), chain.index("fps=24.000000"))
        self.assertTrue(
            chain.endswith(",format=gbrpf32le,lut3d=file=adjust.cube:interp=trilinear"), chain
        )

    def test_retiming_pins_the_rate_back_to_the_source(self) -> None:
        """`setpts` keeps every frame; without fps a 2x 24fps clip would become 48fps."""
        command = command_for(VideoEditSpec(speed=2.0), frame_rate=24.0)

        self.assertEqual(
            command[command.index("-vf") + 1],
            "setpts=PTS/2.000000,fps=24.000000",
        )

    def test_an_unreadable_rate_leaves_the_output_rate_to_ffmpeg(self) -> None:
        command = command_for(VideoEditSpec(speed=2.0), frame_rate=None)

        self.assertEqual(command[command.index("-vf") + 1], "setpts=PTS/2.000000")

    def test_an_edit_that_does_not_retime_is_left_at_its_own_rate(self) -> None:
        """Resampling a clip whose timing nothing touched would only cost it frames."""
        command = command_for(VideoEditSpec(scale=0.5), frame_rate=24.0)

        self.assertNotIn("fps=", command[command.index("-vf") + 1])

    def test_a_chosen_frame_rate_replaces_the_source_rate(self) -> None:
        command = command_for(VideoEditSpec(frame_rate=16), frame_rate=30.0)

        self.assertEqual(command[command.index("-vf") + 1], "fps=16.000000")
        self.assertFalse(video_edit.is_identity_spec(VideoEditSpec(frame_rate=16)))

    def test_a_retime_pins_the_chosen_rate_once(self) -> None:
        command = command_for(VideoEditSpec(speed=2.0, frame_rate=24), frame_rate=30.0)

        self.assertEqual(command[command.index("-vf") + 1], "setpts=PTS/2.000000,fps=24.000000")

    def test_speeding_up_retimes_the_audio_too(self) -> None:
        command = command_for(VideoEditSpec(speed=2.0))

        self.assertEqual(command[command.index("-af") + 1], "atempo=2.000000")
        self.assertIn("-c:a", command)
        self.assertEqual(command[command.index("-c:a") + 1], "aac")

    def test_audio_is_copied_only_when_nothing_disturbs_it(self) -> None:
        cropped = command_for(VideoEditSpec(crop=EditCropRect(width=0.5)))
        trimmed = command_for(VideoEditSpec(trim_end=2.0))
        unchanged_volume = command_for(VideoEditSpec(volume=1.0))

        self.assertEqual(cropped[cropped.index("-c:a") + 1], "copy")
        self.assertEqual(trimmed[trimmed.index("-c:a") + 1], "aac")
        self.assertEqual(unchanged_volume[unchanged_volume.index("-c:a") + 1], "copy")

    def test_a_volume_change_filters_the_audio_and_re_encodes(self) -> None:
        command = command_for(VideoEditSpec(volume=0.5))

        self.assertEqual(command[command.index("-af") + 1], "volume=0.500000")
        self.assertEqual(command[command.index("-c:a") + 1], "aac")

    def test_a_retime_and_a_volume_change_share_one_audio_chain(self) -> None:
        command = command_for(VideoEditSpec(speed=2.0, volume=0.5))

        self.assertEqual(command[command.index("-af") + 1], "atempo=2.000000,volume=0.500000")

    def test_muting_drops_the_audio_stream_rather_than_filtering_it(self) -> None:
        command = command_for(VideoEditSpec(volume=0.0))

        self.assertIn("-an", command)
        self.assertNotIn("0:a:0?", command)
        self.assertNotIn("-af", command)
        self.assertNotIn("-c:a", command)

    def test_muting_still_drops_the_audio_when_regions_take_the_filtergraph(self) -> None:
        command = command_for(
            VideoEditSpec(volume=0.0, masks=[MaskRegion(x=0.1, y=0.1, width=0.3, height=0.3)]),
            source_size=(640, 360),
        )

        self.assertIn("-an", command)
        self.assertNotIn("0:a:0?", command)

    def test_every_supported_container_is_named_and_gets_faststart(self) -> None:
        for extension, muxer in VIDEO_EDIT_MUXERS.items():
            with self.subTest(extension=extension):
                command = command_for(VideoEditSpec(), muxer=muxer)
                self.assertIn("-movflags", command)
                self.assertEqual(command[command.index("-f") + 1], muxer)


class MaskFiltergraphTests(unittest.TestCase):
    """Region geometry is whole even pixels; ``gblur`` cannot read ``iw`` the way ``crop`` can."""

    def region(self, **overrides: object) -> MaskRegion:
        values: dict[str, object] = {"x": 0.1, "y": 0.1, "width": 0.3, "height": 0.3}
        values.update(overrides)
        return MaskRegion(**values)

    def test_regions_move_the_video_onto_a_filtergraph_and_map_its_output(self) -> None:
        command = command_for(VideoEditSpec(masks=[self.region()]), source_size=(640, 360))

        self.assertIn("-filter_complex", command)
        self.assertNotIn("-vf", command)
        self.assertEqual(command[command.index("-map") + 1], "[v]")
        self.assertIn("0:a:0?", command)

    def test_the_frame_is_split_once_for_each_region_plus_the_base(self) -> None:
        graph = graph_for(VideoEditSpec(masks=[self.region(), self.region(x=0.5)]))

        self.assertIn("[0:v]split=3[base][cut0][cut1]", graph)

    def test_every_region_is_overlaid_back_where_it_was_cut_from(self) -> None:
        graph = graph_for(VideoEditSpec(masks=[self.region(mode="pixelate")]))

        # 10% of 640 and of 360, both already even.
        self.assertIn("crop=192:108:64:36", graph)
        self.assertIn("[base][mask0]overlay=64:36[over0]", graph)

    def test_a_blur_widens_its_cut_and_trims_the_padding_back_off(self) -> None:
        graph = graph_for(VideoEditSpec(masks=[self.region(mode="blur", strength=0.1)]))

        # 10% of the frame's 360px short side is a sigma of 9, so 18px of padding each way.
        self.assertIn("crop=228:144:46:18,gblur=sigma=9.000000,crop=192:108:18:18", graph)

    def test_a_mosaic_averages_down_and_comes_back_up_on_hard_edges(self) -> None:
        graph = graph_for(VideoEditSpec(masks=[self.region(mode="pixelate", strength=0.1)]))

        # 10% of the frame's 360px is a 36px block, which divides the region into 5 by 3 blocks.
        self.assertIn("crop=192:108:64:36,scale=5:3:flags=area,scale=192:108:flags=neighbor", graph)

    def test_a_smaller_region_keeps_the_block_size_of_the_frame(self) -> None:
        graph = graph_for(
            VideoEditSpec(masks=[self.region(mode="pixelate", width=0.6, height=0.6, strength=0.1)])
        )

        # Twice the region, still 36px blocks: 384x216 divides into 10 by 6.
        self.assertIn("scale=10:6:flags=area", graph)

    def test_a_blackout_fills_its_cut_and_measures_no_strength(self) -> None:
        graph = graph_for(VideoEditSpec(masks=[self.region(mode="blackout", strength=0.2)]))

        self.assertIn("crop=192:108:64:36,drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill", graph)
        self.assertNotIn("gblur", graph)
        self.assertNotIn("flags=", graph)

    def test_a_blackout_takes_its_turn_in_the_overlay_order(self) -> None:
        graph = graph_for(
            VideoEditSpec(masks=[self.region(mode="blur"), self.region(x=0.5, mode="blackout")])
        )

        self.assertIn("[base][mask0]overlay=", graph)
        self.assertIn("[over0][mask1]overlay=", graph)

    def test_the_crop_and_scale_run_after_the_regions_are_laid_in(self) -> None:
        spec = VideoEditSpec(masks=[self.region()], crop=EditCropRect(width=0.5), scale=0.5)

        graph = graph_for(spec)

        overlay = graph.index("overlay=")
        self.assertLess(overlay, graph.index("crop='max(2,trunc(iw*"))
        self.assertLess(graph.index("crop='max(2,trunc(iw*"), graph.index("scale='max(2,trunc(iw*"))

    def test_a_spec_that_only_masks_still_terminates_the_graph(self) -> None:
        graph = graph_for(VideoEditSpec(masks=[self.region()]))

        self.assertTrue(graph.endswith("[over0]null[v]"))

    def test_every_edge_of_a_region_lands_on_an_even_pixel(self) -> None:
        region = self.region(x=0.077, y=0.077, width=0.313, height=0.313)

        left, top, right, bottom = video_edit.mask_box((640, 360), region)

        for edge in (left, top, right, bottom):
            self.assertEqual(edge % 2, 0)

    def test_a_region_too_small_to_measure_still_leaves_two_pixels(self) -> None:
        left, top, right, bottom = video_edit.mask_box(
            (640, 360), self.region(x=0.999, y=0.999, width=0.001, height=0.001)
        )

        self.assertGreaterEqual(right - left, 2)
        self.assertGreaterEqual(bottom - top, 2)

    def test_padding_never_reaches_outside_the_frame(self) -> None:
        box = video_edit.mask_box((640, 360), self.region(x=0.0, y=0.0, width=0.2, height=0.2))

        left, top, right, bottom = video_edit.padded_box((640, 360), box, 40)

        self.assertEqual((left, top), (0, 0))
        self.assertLessEqual(right, 640)
        self.assertLessEqual(bottom, 360)

    def test_an_unreadable_frame_size_refuses_rather_than_dropping_the_regions(self) -> None:
        """Rendering the rest would hand back a file that looks edited but hides nothing."""
        with self.assertRaises(RuntimeError):
            command_for(VideoEditSpec(masks=[self.region()], scale=0.5), source_size=None)


class AtempoChainTests(unittest.TestCase):
    def test_a_single_link_covers_the_documented_range(self) -> None:
        self.assertEqual(audio_effects.atempo_chain(1.5), "atempo=1.500000")
        self.assertEqual(audio_effects.atempo_chain(0.75), "atempo=0.750000")

    def test_the_extremes_are_expressed_as_two_links(self) -> None:
        self.assertEqual(audio_effects.atempo_chain(4.0), "atempo=2.000000,atempo=2.000000")
        self.assertEqual(audio_effects.atempo_chain(0.25), "atempo=0.500000,atempo=0.500000")

    def test_an_uneven_factor_keeps_every_link_in_range(self) -> None:
        chain = audio_effects.atempo_chain(3.0)

        factors = [float(link.split("=")[1]) for link in chain.split(",")]
        self.assertAlmostEqual(factors[0] * factors[1], 3.0)
        for factor in factors:
            self.assertGreaterEqual(factor, audio_effects.MIN_ATEMPO)
            self.assertLessEqual(factor, audio_effects.MAX_ATEMPO)

    def test_unchanged_speed_has_no_links(self) -> None:
        self.assertEqual(audio_effects.atempo_chain(1.0), "")


class OutputDimensionsTests(unittest.TestCase):
    """Mirrors the frontend table; see this module's docstring."""

    CASES = (
        ((1920, 1080), 1.0, 1.0, 1.0, (1920, 1080)),
        ((1920, 1080), 1.0, 1.0, 0.5, (960, 540)),
        ((1920, 1080), 0.5, 0.5, 1.0, (960, 540)),
        ((1920, 1080), 0.5, 0.5, 0.5, (480, 270)),
        ((1920, 1080), 1.0, 1.0, 0.75, (1440, 810)),
        ((1919, 1081), 1.0, 1.0, 1.0, (1918, 1080)),
        ((1919, 1081), 0.333, 0.333, 1.0, (638, 358)),
        ((640, 480), 1.0, 1.0, 0.25, (160, 120)),
        ((641, 481), 1.0, 1.0, 0.25, (160, 120)),
    )

    def test_a_cropped_or_scaled_frame_follows_the_same_table(self) -> None:
        for source, crop_w, crop_h, scale, expected in self.CASES:
            if crop_w == crop_h == scale == 1.0:
                continue
            with self.subTest(source=source, crop=(crop_w, crop_h), scale=scale):
                crop = (
                    None if crop_w == crop_h == 1.0 else EditCropRect(width=crop_w, height=crop_h)
                )
                spec = VideoEditSpec(crop=crop, scale=scale)

                self.assertEqual(video_edit.output_frame_size(source, spec), expected)

    def test_a_fit_lands_on_an_even_grid(self) -> None:
        spec = VideoEditSpec(fit=SizeFit(megapixels=1.0, multiple=5))

        self.assertEqual(video_edit.output_frame_size((1920, 1080), spec), (1370, 770))

    def test_an_untouched_frame_keeps_its_odd_size_until_the_encoder(self) -> None:
        self.assertEqual(video_edit.output_frame_size((1919, 1081), VideoEditSpec()), (1919, 1081))


class SpecHelperTests(unittest.TestCase):
    def test_a_default_spec_is_identity(self) -> None:
        self.assertTrue(video_edit.is_identity_spec(VideoEditSpec()))

    def test_any_single_change_breaks_identity(self) -> None:
        changed = (
            VideoEditSpec(trim_start=0.5),
            VideoEditSpec(trim_end=3.0),
            VideoEditSpec(speed=2.0),
            VideoEditSpec(scale=0.5),
            VideoEditSpec(fit=SizeFit(megapixels=1.0, multiple=8)),
            VideoEditSpec(crop=EditCropRect(width=0.5)),
            VideoEditSpec(masks=[MaskRegion(x=0.1, y=0.1, width=0.3, height=0.3)]),
            VideoEditSpec(volume=0.5),
            VideoEditSpec(volume=0.0),
            VideoEditSpec(transcode=True),
            VideoEditSpec(effect=StyleEffect(preset="blue_hour", strength=0.99)),
            *(
                VideoEditSpec(adjust=ColorAdjust(**{tool: 0.2}))
                for tool in ColorAdjust.model_fields
            ),
        )
        for spec in changed:
            with self.subTest(spec=spec):
                self.assertFalse(video_edit.is_identity_spec(spec))

    def test_a_volume_outside_the_range_is_refused(self) -> None:
        for volume in (-0.1, 2.5):
            with self.subTest(volume=volume), self.assertRaises(ValidationError):
                VideoEditSpec(volume=volume)

    def test_a_remembered_wand_reading_alone_changes_nothing(self) -> None:
        spec = VideoEditSpec(
            auto_adjust=AutoAdjust(amount=0.5, suggestion=ColorAdjust(exposure=0.3))
        )

        self.assertTrue(video_edit.is_identity_spec(spec))

    def test_expected_output_length_divides_the_kept_span_by_the_speed(self) -> None:
        spec = VideoEditSpec(trim_start=2.0, trim_end=10.0, speed=2.0)

        self.assertEqual(video_edit.expected_output_seconds(spec), 4.0)

    def test_an_open_ended_trim_has_no_predictable_length(self) -> None:
        self.assertIsNone(video_edit.expected_output_seconds(VideoEditSpec()))

    def test_a_probed_runtime_gives_an_open_ended_retime_a_length(self) -> None:
        """Without this a speed-only edit renders behind an indeterminate progress bar."""
        spec = VideoEditSpec(speed=2.0)

        self.assertEqual(video_edit.expected_output_seconds(spec, 10.0), 5.0)

    def test_a_stated_trim_end_wins_over_the_probe(self) -> None:
        spec = VideoEditSpec(trim_start=2.0, trim_end=10.0, speed=2.0)

        self.assertEqual(video_edit.expected_output_seconds(spec, 60.0), 4.0)

    def test_an_uneditable_container_is_rejected(self) -> None:
        with self.assertRaises(ValueError):
            video_edit.resolve_muxer(Path("clip.avi"))


class ProbeSourceTests(unittest.TestCase):
    """A fake capture keeps OpenCV's C++ warning for an unreadable file off the suite."""

    #: The real cv2 values, so a capture handed the wrong one is still recognisable.
    CAP_PROP_FPS = 5
    CAP_PROP_FRAME_WIDTH = 3
    CAP_PROP_FRAME_HEIGHT = 4
    CAP_PROP_FRAME_COUNT = 7

    def _fake_cv2(
        self,
        *,
        fps: float,
        size: tuple[int, int] = (800, 450),
        frames: float = 240.0,
        opened: bool = True,
    ):
        released: list[bool] = []
        properties = {
            ProbeSourceTests.CAP_PROP_FPS: fps,
            ProbeSourceTests.CAP_PROP_FRAME_WIDTH: size[0],
            ProbeSourceTests.CAP_PROP_FRAME_HEIGHT: size[1],
            ProbeSourceTests.CAP_PROP_FRAME_COUNT: frames,
        }

        capture = SimpleNamespace(
            isOpened=lambda: opened,
            get=properties.__getitem__,
            release=lambda: released.append(True),
        )
        fake = SimpleNamespace(
            VideoCapture=lambda _path: capture,
            CAP_PROP_FPS=self.CAP_PROP_FPS,
            CAP_PROP_FRAME_WIDTH=self.CAP_PROP_FRAME_WIDTH,
            CAP_PROP_FRAME_HEIGHT=self.CAP_PROP_FRAME_HEIGHT,
            CAP_PROP_FRAME_COUNT=self.CAP_PROP_FRAME_COUNT,
        )
        return fake, released

    def _probe(self, **kwargs):
        fake, released = self._fake_cv2(**kwargs)
        with patch.dict("sys.modules", {"cv2": fake}):
            return video_edit.probe_source(Path("clip.mp4")), released

    def test_reports_a_plausible_rate_and_the_frame_size(self) -> None:
        probe, _ = self._probe(fps=23.976)

        self.assertEqual(probe.frame_rate, 23.976)
        self.assertEqual(probe.size, (800, 450))

    def test_reports_the_runtime_from_the_frame_count(self) -> None:
        """An untrimmed retime has no end of its own; this is where the progress bar gets one."""
        probe, _ = self._probe(fps=24.0, frames=240.0)

        self.assertAlmostEqual(probe.seconds or 0.0, 10.0)

    def test_reports_no_runtime_when_the_container_counts_nothing(self) -> None:
        probe, _ = self._probe(fps=24.0, frames=0.0)

        self.assertIsNone(probe.seconds)
        self.assertEqual(probe.frame_rate, 24.0)

    def test_releases_the_capture_even_when_it_never_opened(self) -> None:
        # An unreleased capture holds the file on Windows, against the replace this render performs.
        probe, released = self._probe(fps=24.0, opened=False)

        self.assertIsNone(probe.frame_rate)
        self.assertIsNone(probe.size)
        self.assertEqual(released, [True])

    def test_rejects_a_rate_the_container_cannot_mean(self) -> None:
        from dataforge.assets.probe.video import MAX_PLAUSIBLE_FPS

        for fps in (0.0, -1.0, float("nan"), float("inf"), MAX_PLAUSIBLE_FPS + 1):
            with self.subTest(fps=fps):
                self.assertIsNone(self._probe(fps=fps)[0].frame_rate)

    def test_an_unmeasurable_frame_keeps_the_rate_it_did_read(self) -> None:
        probe, _ = self._probe(fps=24.0, size=(0, 0))

        self.assertEqual(probe.frame_rate, 24.0)
        self.assertIsNone(probe.size)


class AdjustStageTests(unittest.TestCase):
    def test_noise_reduction_filters_at_sixteen_bits_on_full_range_planes(self) -> None:
        chain = command_for(VideoEditSpec(adjust=ColorAdjust(noise_reduction=0.5)))
        filters = chain[chain.index("-vf") + 1].split(",")

        self.assertEqual(
            [link.split("=")[0] for link in filters],
            ["scale", "format", "guided", "guided", "format", "scale", "format"],
        )
        self.assertEqual(filters[0], "scale=out_range=full")
        self.assertEqual(filters[1], "format=yuv420p16le")
        # Noise variance is strength squared once, not squared again.
        self.assertEqual(filters[2], "guided=radius=2:eps=0.00090000:planes=1")
        self.assertIn("planes=6", filters[3])
        self.assertEqual(filters[-2:], ["scale=out_range=limited", "format=yuv420p"])

    def test_definition_needs_a_graph_and_blurs_a_small_base(self) -> None:
        command = command_for(
            VideoEditSpec(adjust=ColorAdjust(definition=0.5, exposure=0.1)),
            source_size=(1920, 1080),
        )

        graph = command[command.index("-filter_complex") + 1]
        self.assertEqual(command[command.index("-map") + 1], "[v]")
        self.assertIn("[pre]split=2[defsrc][defbase]", graph)
        self.assertIn("scale=w=455:h=256:flags=area,gblur=sigma=3.840000", graph)
        self.assertIn("scale=w=1920:h=1080:flags=bilinear[defblur]", graph)
        self.assertIn("[defsrc][defblur]lut2=c0='clip(", graph)
        self.assertTrue(graph.endswith("scale=out_range=limited,format=yuv420p[v]"), graph)

    def test_definition_is_sized_after_the_crop_and_scale(self) -> None:
        spec = VideoEditSpec(
            crop=EditCropRect(width=0.5, height=0.5), scale=0.5, adjust=ColorAdjust(definition=0.5)
        )
        graph = command_for(spec, source_size=(1920, 1080))

        self.assertIn("scale=w=480:h=270:flags=bilinear[defblur]", " ".join(graph))

    def test_definition_follows_the_masks_in_one_graph(self) -> None:
        spec = VideoEditSpec(
            masks=[MaskRegion(x=0.1, y=0.1, width=0.2, height=0.2)],
            adjust=ColorAdjust(definition=0.5),
        )
        command = command_for(spec, source_size=(640, 360))

        graph = command[command.index("-filter_complex") + 1]
        self.assertLess(graph.index("overlay="), graph.index("[pre]split=2"))
        self.assertIn("[over0]scale=out_range=full[pre]", graph)

    def test_definition_without_a_frame_size_refuses_rather_than_guessing(self) -> None:
        with self.assertRaises(RuntimeError):
            command_for(VideoEditSpec(adjust=ColorAdjust(definition=0.5)), source_size=None)

    def test_an_untagged_source_is_read_as_bt709_like_a_browser_does(self) -> None:
        command = video_edit.build_video_edit_command(
            SOURCE,
            DESTINATION,
            VideoEditSpec(adjust=ColorAdjust(exposure=0.2)),
            executable="ffmpeg",
            muxer="mp4",
            color=video_edit.StreamColor(untagged=True),
        )

        self.assertTrue(command[command.index("-vf") + 1].startswith("setparams=colorspace=bt709,"))

    def test_a_full_range_source_stays_full_range(self) -> None:
        command = video_edit.build_video_edit_command(
            SOURCE,
            DESTINATION,
            VideoEditSpec(adjust=ColorAdjust(noise_reduction=0.5)),
            executable="ffmpeg",
            muxer="mp4",
            color=video_edit.StreamColor(full_range=True),
        )

        chain = command[command.index("-vf") + 1]
        self.assertNotIn("out_range", chain)
        self.assertTrue(chain.startswith("format=yuv420p16le,guided="))

    def test_the_stream_summary_names_the_matrix_and_the_range(self) -> None:
        cases = (
            ("yuvj420p(pc, bt470bg/unknown/unknown, progressive)", False, True),
            ("yuv420p(tv, bt709, progressive)", False, False),
            ("yuv420p(progressive)", True, False),
        )
        for described, untagged, full_range in cases:
            summary = f"  Stream #0:0[0x1](und): Video: h264 (High), {described}, 640x480\n"
            completed = subprocess.CompletedProcess([], 1, b"", summary.encode())
            with (
                self.subTest(described),
                patch("dataforge.assets.probe.video.subprocess.run", return_value=completed),
            ):
                self.assertEqual(
                    video_edit.probe_stream_color("ffmpeg", SOURCE),
                    video_edit.StreamColor(untagged=untagged, full_range=full_range),
                )


class ApplyVideoEditTests(unittest.TestCase):
    """The runner is replaced; what is checked is what it was asked to do."""

    def setUp(self) -> None:
        # Header-only fixtures: a real probe would fail and log a C++ warning.
        patcher = patch(
            "dataforge.modules.editing.video.probe_source",
            return_value=video_edit.SourceProbe(frame_rate=24.0, size=(800, 450)),
        )
        self.probe = patcher.start()
        self.addCleanup(patcher.stop)

    def _written_cube(self, spec: VideoEditSpec) -> tuple[str, list[str]]:
        """The cube ffmpeg found beside it, and the command it ran."""
        cubes: list[str] = []
        commands: list[list[str]] = []

        def run(command, *, cwd, **_kwargs):
            cube = Path(cwd) / video_edit.ADJUST_CUBE_NAME
            cubes.append(cube.read_text(encoding="ascii"))
            commands.append(command)
            Path(command[-1]).write_bytes(b"rendered")

        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")
            with (
                patch("dataforge.modules.editing.video.run_ffmpeg", side_effect=run),
                patch(
                    "dataforge.modules.editing.video.probe_stream_color",
                    return_value=video_edit.StreamColor(),
                ),
            ):
                video_edit.apply_video_edit(
                    media, spec, ffmpeg="ffmpeg", changes=create_test_changes()
                )

        return cubes[0], commands[0]

    def test_the_lut_is_written_where_ffmpeg_runs(self) -> None:
        adjust = ColorAdjust(exposure=0.3, warmth=0.2)

        cube, command = self._written_cube(VideoEditSpec(adjust=adjust))

        lines = cube.splitlines()
        lut = adjust_lut(adjust)
        self.assertEqual(lines[0], f"LUT_3D_SIZE {lut.shape[0]}")
        self.assertEqual(len(lines), 1 + lut.shape[0] ** 3)
        red, green, blue = (float(value) for value in lines[2].split())
        self.assertAlmostEqual(green, float(lut[0, 0, 1, 1]), places=5)
        self.assertAlmostEqual(red, float(lut[0, 0, 1, 0]), places=5)
        self.assertAlmostEqual(blue, float(lut[0, 0, 1, 2]), places=5)
        self.assertIn(f"lut3d=file={video_edit.ADJUST_CUBE_NAME}", " ".join(command))

    def test_an_effect_alone_writes_the_lut_of_the_style_over_a_resting_grade(self) -> None:
        effect = StyleEffect(preset="blue_hour", strength=0.99)

        cube, _ = self._written_cube(VideoEditSpec(effect=effect))

        written = np.loadtxt(cube.splitlines()[1:])
        expected = adjust_lut(ColorAdjust(), effect=effect).reshape(-1, 3)
        np.testing.assert_allclose(written, expected, atol=1e-5)

    def _render(self, content: bytes = b"rendered"):
        def run(command, **_kwargs):
            Path(command[-1]).write_bytes(content)

        return run

    def test_regions_survive_the_trip_through_apply(self) -> None:
        """The backup has no media suffix, so a header-only size read hands back nothing."""
        commands: list[list[str]] = []

        def run(command, **_kwargs):
            commands.append(command)
            Path(command[-1]).write_bytes(b"rendered")

        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4", width=800, height=450)
            spec = VideoEditSpec(masks=[MaskRegion(x=0.1, y=0.1, width=0.3, height=0.3)])

            with patch("dataforge.modules.editing.video.run_ffmpeg", side_effect=run):
                video_edit.apply_video_edit(
                    media, spec, ffmpeg="ffmpeg", changes=create_test_changes()
                )

        self.assertIn("-filter_complex", commands[0])
        graph = commands[0][commands[0].index("-filter_complex") + 1]
        self.assertIn("gblur", graph)

    def test_the_render_reads_the_backup_and_publishes_over_the_original(self) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")
            captured: list[list[str]] = []

            def run(command, **kwargs):
                captured.append(command)
                self._render()(command, **kwargs)

            with patch("dataforge.modules.editing.video.run_ffmpeg", side_effect=run):
                result = video_edit.apply_video_edit(
                    media,
                    VideoEditSpec(speed=2.0),
                    ffmpeg="ffmpeg",
                    changes=create_test_changes(),
                )

            command = captured[0]
            self.assertEqual(command[command.index("-i") + 1], str(root / "clip.mp4.bak"))
            self.assertEqual(command[-1], str(root / f"clip.mp4{EDIT_TEMP_SUFFIX}"))
            self.assertEqual(media.read_bytes(), b"rendered")
            self.assertTrue(result.has_backup)
            self.assertEqual(result.path, str(media))

    def test_the_source_is_probed_from_the_backup_the_render_reads(self) -> None:
        # Not from the live file: an earlier edit may already have retimed that one.
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")
            captured: list[list[str]] = []

            def run(command, **kwargs):
                captured.append(command)
                self._render()(command, **kwargs)

            with patch("dataforge.modules.editing.video.run_ffmpeg", side_effect=run):
                video_edit.apply_video_edit(
                    media,
                    VideoEditSpec(speed=2.0),
                    ffmpeg="ffmpeg",
                    changes=create_test_changes(),
                )

            self.probe.assert_called_once_with(root / "clip.mp4.bak")
            command = captured[0]
            self.assertIn("fps=24.000000", command[command.index("-vf") + 1])

    def test_a_second_edit_still_starts_from_the_untouched_original(self) -> None:
        """The whole of "changes are taken from the backup", as one assertion."""
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")
            edit_sidecars.backup_path_for(media).write_bytes(b"pristine-original")
            captured: list[list[str]] = []

            def run(command, **kwargs):
                captured.append(command)
                self._render(b"second-render")(command, **kwargs)

            changes = create_test_changes()
            with patch("dataforge.modules.editing.video.run_ffmpeg", side_effect=run):
                video_edit.apply_video_edit(
                    media, VideoEditSpec(speed=2.0), ffmpeg="ffmpeg", changes=changes
                )
                video_edit.apply_video_edit(
                    media, VideoEditSpec(scale=0.5), ffmpeg="ffmpeg", changes=changes
                )

            self.assertEqual(
                edit_sidecars.backup_path_for(media).read_bytes(), b"pristine-original"
            )
            for command in captured:
                self.assertEqual(command[command.index("-i") + 1], str(root / "clip.mp4.bak"))

    def test_the_applied_spec_is_stored_beside_the_file(self) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")
            spec = VideoEditSpec(trim_start=1.0, trim_end=4.0, scale=0.5)

            with patch("dataforge.modules.editing.video.run_ffmpeg", side_effect=self._render()):
                video_edit.apply_video_edit(
                    media, spec, ffmpeg="ffmpeg", changes=create_test_changes()
                )

            self.assertEqual(video_edit.read_edit_spec(media), spec)

    def test_a_failed_render_leaves_the_file_untouched(self) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")
            original = media.read_bytes()

            with patch(
                "dataforge.modules.editing.video.run_ffmpeg", side_effect=RuntimeError("bad filter")
            ):
                with self.assertRaises(RuntimeError):
                    video_edit.apply_video_edit(
                        media,
                        VideoEditSpec(scale=0.5),
                        ffmpeg="ffmpeg",
                        changes=create_test_changes(),
                    )

            self.assertEqual(media.read_bytes(), original)
            self.assertFalse(edit_sidecars.backup_path_for(media).exists())
            self.assertEqual(list(root.glob(f"*{EDIT_TEMP_SUFFIX}")), [])
            self.assertIsNone(video_edit.read_edit_spec(media))

    def test_a_cancelled_render_leaves_nothing_behind(self) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")
            original = media.read_bytes()

            def run(command, **_kwargs):
                Path(command[-1]).write_bytes(b"partial")
                raise FfmpegCancelled

            with patch("dataforge.modules.editing.video.run_ffmpeg", side_effect=run):
                with self.assertRaises(FfmpegCancelled):
                    video_edit.apply_video_edit(
                        media,
                        VideoEditSpec(scale=0.5),
                        ffmpeg="ffmpeg",
                        changes=create_test_changes(),
                    )

            self.assertEqual(media.read_bytes(), original)
            self.assertEqual(list(root.glob(f"*{EDIT_TEMP_SUFFIX}")), [])

    def test_a_missing_ffmpeg_is_reported_rather_than_guessed_at(self) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")

            with patch("dataforge.platform.ffmpeg.binary.ffmpeg_path", return_value=None):
                with self.assertRaises(RuntimeError) as caught:
                    video_edit.apply_video_edit(
                        media, VideoEditSpec(scale=0.5), changes=create_test_changes()
                    )

            self.assertEqual(str(caught.exception), video_edit.FFMPEG_MISSING_MESSAGE)

    def test_an_uneditable_container_never_reaches_ffmpeg(self) -> None:
        with TempMediaFolder() as root:
            media = root / "clip.avi"
            media.write_bytes(b"not-really-an-avi")

            with patch("dataforge.modules.editing.video.run_ffmpeg") as runner:
                with self.assertRaises(ValueError):
                    video_edit.apply_video_edit(
                        media,
                        VideoEditSpec(scale=0.5),
                        ffmpeg="ffmpeg",
                        changes=create_test_changes(),
                    )

            runner.assert_not_called()


class RevertVideoEditTests(unittest.TestCase):
    def test_the_original_comes_back_and_both_sidecars_go(self) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")
            edit_sidecars.backup_path_for(media).write_bytes(b"pristine-original")
            write_edit_spec(media, VideoEditSpec(scale=0.5))

            result = video_edit.revert_video_edit(media, changes=create_test_changes())

            self.assertEqual(media.read_bytes(), b"pristine-original")
            self.assertFalse(edit_sidecars.backup_path_for(media).exists())
            self.assertFalse(edit_sidecars.edit_spec_path(media).exists())
            self.assertFalse(result.has_backup)


def _video_codec(path: Path) -> str:
    """The first video stream's codec, as ffmpeg names it in its banner."""
    from dataforge.platform.ffmpeg.binary import ffmpeg_path

    executable = ffmpeg_path()
    assert executable is not None
    banner = subprocess.run(
        [executable, "-hide_banner", "-i", str(path)], capture_output=True, text=True, timeout=30
    ).stderr
    return banner.split("Video: ", 1)[1].split()[0].rstrip(",")


class TranscodeTests(unittest.TestCase):
    """A valid MP4 the browser cannot play can be converted to a playable one."""

    def test_an_unplayable_codec_becomes_h264_and_the_original_is_kept(self) -> None:
        from dataforge.platform.ffmpeg.binary import ffmpeg_path

        executable = ffmpeg_path()
        if executable is None:
            self.skipTest("ffmpeg is not available")
        with TempMediaFolder() as root:
            media = root / "clip.mp4"
            subprocess.run(
                [
                    executable,
                    "-nostdin",
                    "-v",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "testsrc2=size=64x48:rate=10:duration=1",
                    "-c:v",
                    "mpeg4",
                    str(media),
                ],
                check=True,
                capture_output=True,
                timeout=30,
            )

            response = video_edit.apply_video_edit(
                media, VideoEditSpec(transcode=True), changes=create_test_changes()
            )

            self.assertTrue(response.has_backup)
            self.assertEqual(_video_codec(media), "h264")
            self.assertEqual(_video_codec(edit_sidecars.backup_path_for(media)), "mpeg4")
            self.assertTrue(video_edit.read_edit_spec(media).transcode)


#: Flat 16-pixel patches, so each centre is clear of 4:2:0 chroma bleed and block edges.
PARITY_PATCHES = ((180, 90, 60), (60, 120, 200), (128, 128, 128), (90, 160, 70))
PATCH_SIDE = 16


def _write_bt709_clip(executable: str, media: Path, frame: np.ndarray) -> None:
    subprocess.run(
        [
            executable,
            "-nostdin",
            "-v",
            "error",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgb24",
            "-s",
            f"{frame.shape[1]}x{frame.shape[0]}",
            "-r",
            "10",
            "-i",
            "-",
            "-vf",
            "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
            "-c:v",
            "libx264",
            "-crf",
            "12",
            *("-colorspace", "bt709", "-color_primaries", "bt709"),
            *("-color_trc", "bt709", "-color_range", "tv"),
            str(media),
        ],
        input=frame.tobytes() * 5,
        check=True,
        capture_output=True,
        timeout=30,
    )


def _decoded_frame(executable: str, media: Path, height: int, width: int) -> np.ndarray:
    """The first frame read as a browser reads a tagged BT.709 limited-range stream."""
    raw = subprocess.run(
        [
            executable,
            "-nostdin",
            "-v",
            "error",
            "-i",
            str(media),
            "-frames:v",
            "1",
            "-vf",
            "scale=in_color_matrix=bt709:in_range=tv,format=rgb24",
            "-f",
            "rawvideo",
            "-",
        ],
        check=True,
        capture_output=True,
        timeout=30,
    ).stdout
    return np.frombuffer(raw, np.uint8).reshape(height, width, 3).astype(np.float64)


def _decoded_patches(executable: str, media: Path) -> np.ndarray:
    frame = _decoded_frame(executable, media, PATCH_SIDE, PATCH_SIDE * len(PARITY_PATCHES))
    quarter = PATCH_SIDE // 4
    rows = slice(quarter, PATCH_SIDE - quarter)
    return np.array(
        [
            frame[rows, start + quarter : start + PATCH_SIDE - quarter].mean(axis=(0, 1))
            for start in range(0, frame.shape[1], PATCH_SIDE)
        ]
    )


def _textured_parity_frame() -> np.ndarray:
    """Colored mid-frequency texture, sized above 256px so definition downscales its base."""
    height, width = 288, 320
    y, x = np.mgrid[0:height, 0:width]
    wave = 24.0 * np.sin(2.0 * np.pi * x / 24.0) * np.sin(2.0 * np.pi * y / 24.0)
    base = np.zeros((height, width, 3), dtype=np.float64)
    base[..., 0] = 140.0 + 30.0 * np.sin(2.0 * np.pi * x / width) + wave
    base[..., 1] = 120.0 + 25.0 * np.cos(2.0 * np.pi * y / height) + wave
    base[..., 2] = 110.0 - 25.0 * np.sin(2.0 * np.pi * x / width) + wave
    return np.clip(np.round(base), 0, 255).astype(np.uint8)


class AdjustRenderParityTests(unittest.TestCase):
    """What ffmpeg writes is what the pixel function, and so the preview, promised."""

    def test_a_limited_range_clip_renders_as_the_pixel_function_predicts(self) -> None:
        from dataforge.platform.ffmpeg.binary import ffmpeg_path

        executable = ffmpeg_path()
        if executable is None:
            self.skipTest("ffmpeg is not available")
        patches = np.array(PARITY_PATCHES, dtype=np.uint8)
        frame = np.repeat(np.repeat(patches[None], PATCH_SIDE, axis=0), PATCH_SIDE, axis=1)
        for label, adjust in (
            ("exposure", ColorAdjust(exposure=0.3)),
            ("vibrance", ColorAdjust(vibrance=0.5)),
        ):
            with self.subTest(label), TempMediaFolder() as root:
                media = root / "clip.mp4"
                _write_bt709_clip(executable, media, frame)
                source = _decoded_patches(executable, media)

                video_edit.apply_video_edit(
                    media, VideoEditSpec(adjust=adjust), changes=create_test_changes()
                )

                predicted = adjust_pixels(source / 255.0, adjust) * 255.0
                rendered = _decoded_patches(executable, media)
                np.testing.assert_allclose(rendered, predicted, atol=2.0)

    def test_definition_and_combined_grade_render_as_detail_and_pixel_functions_predict(
        self,
    ) -> None:
        from dataforge.platform.ffmpeg.binary import ffmpeg_path

        executable = ffmpeg_path()
        if executable is None:
            self.skipTest("ffmpeg is not available")
        frame = _textured_parity_frame()
        height, width = frame.shape[:2]
        # Inset avoids border-padding differences between OpenCV's Gaussian and ffmpeg's gblur.
        interior = (slice(16, height - 16), slice(16, width - 16))
        for label, adjust in (
            ("definition", ColorAdjust(definition=0.8)),
            (
                "exposure+vibrance+definition",
                ColorAdjust(exposure=0.3, vibrance=0.5, definition=0.8),
            ),
        ):
            with self.subTest(label), TempMediaFolder() as root:
                media = root / "clip.mp4"
                _write_bt709_clip(executable, media, frame)
                source = _decoded_frame(executable, media, height, width)

                video_edit.apply_video_edit(
                    media, VideoEditSpec(adjust=adjust), changes=create_test_changes()
                )

                detailed = apply_detail(source / 255.0, adjust)
                predicted = adjust_pixels(detailed, adjust) * 255.0
                rendered = _decoded_frame(executable, media, height, width)

                delta = np.abs(rendered[interior] - predicted[interior])
                self.assertGreater(float(np.abs(rendered[interior] - source[interior]).mean()), 4.0)
                self.assertLess(float(delta.mean()), 3.0)
                self.assertLess(float(np.percentile(delta, 99)), 8.0)

    def test_low_fps_short_trim_and_non_finite_spec_validation(self) -> None:
        cmd = video_edit.build_video_edit_command(
            Path("in.mp4"),
            Path("out.mp4"),
            VideoEditSpec(trim_start=0.0, trim_end=0.1),
            executable="ffmpeg",
            muxer="mp4",
            frame_rate=2.0,
        )
        self.assertGreater(float(cmd[cmd.index("-t") + 1]), 0.0)

        with self.assertRaises(ValidationError):
            VideoEditSpec(trim_start=float("nan"))

    def test_cancelled_first_video_edit_removes_created_backup(self) -> None:
        from dataforge.platform.ffmpeg.run import FfmpegCancelled
        from testing_fixtures import write_mp4_video

        with TempMediaFolder() as root:
            clip = write_mp4_video(root, "clip.mp4")
            with patch("dataforge.modules.editing.video.run_ffmpeg", side_effect=FfmpegCancelled):
                with self.assertRaises(FfmpegCancelled):
                    video_edit.apply_video_edit(
                        clip,
                        VideoEditSpec(trim_start=0.0, trim_end=0.5),
                        changes=create_test_changes(),
                    )
            self.assertFalse(edit_sidecars.backup_path_for(clip).exists())


class VideoAudioEditingTests(unittest.TestCase):
    def test_identity_detects_new_audio_fields(self) -> None:
        from dataforge.modules.editing.wire import AudioEffects

        self.assertTrue(video_edit.is_identity_spec(VideoEditSpec()))
        self.assertFalse(video_edit.is_identity_spec(VideoEditSpec(fade_in=0.2)))
        self.assertFalse(video_edit.is_identity_spec(VideoEditSpec(fade_out=0.2)))
        self.assertFalse(video_edit.is_identity_spec(VideoEditSpec(level="limit")))
        self.assertFalse(video_edit.is_identity_spec(VideoEditSpec(pitch=2)))
        self.assertFalse(
            video_edit.is_identity_spec(VideoEditSpec(audio_effects=AudioEffects(bass=3.0)))
        )

    def test_command_maps_proxy_and_skips_audio_filters_for_silent_video(self) -> None:
        from dataforge.modules.editing.wire import AudioEffects

        spec = VideoEditSpec(
            trim_start=1.0,
            trim_end=4.0,
            fade_in=0.2,
            fade_out=0.3,
            audio_effects=AudioEffects(low_cut=80, bass=4.0),
        )
        cmd = video_edit.build_video_edit_command(
            Path("in.mp4"),
            Path("out.mp4"),
            spec,
            executable="ffmpeg",
            muxer="mp4",
            audio_source=Path("proxy.flac"),
            output_seconds=3.0,
        )
        self.assertIn("1:a:0", cmd)
        af = cmd[cmd.index("-af") + 1]
        self.assertIn("highpass=f=80.000:p=2", af)
        self.assertIn("lowshelf=", af)
        self.assertIn("afade=t=in:", af)
        self.assertIn("afade=t=out:", af)

        silent = video_edit.build_video_edit_command(
            Path("in.mp4"),
            Path("out.mp4"),
            spec,
            executable="ffmpeg",
            muxer="mp4",
            has_audio=False,
        )
        self.assertNotIn("-af", silent)
        self.assertIn("0:a:0?", silent)

    def test_fades_exceeding_trim_length_fail_validation(self) -> None:
        with self.assertRaises(ValidationError):
            VideoEditSpec(trim_start=0.0, trim_end=1.0, fade_in=0.7, fade_out=0.7)

    def test_real_ffmpeg_audio_shaping_proxy_and_loudness(self) -> None:
        from dataforge.modules.editing.audio_effects import probe_audio
        from dataforge.modules.editing.wire import AudioEffects
        from dataforge.platform.ffmpeg.binary import ffmpeg_path
        from testing_fixtures import create_test_context

        executable = ffmpeg_path()
        if executable is None:
            self.skipTest("ffmpeg is not available")

        with TempMediaFolder() as root:
            media = root / "sounding.mp4"
            subprocess.run(
                [
                    executable,
                    "-v",
                    "error",
                    "-y",
                    "-f",
                    "lavfi",
                    "-i",
                    "color=c=gray:s=64x64:r=24:d=2",
                    "-f",
                    "lavfi",
                    "-i",
                    "sine=frequency=440:sample_rate=48000:duration=2",
                    "-c:v",
                    "libx264",
                    "-pix_fmt",
                    "yuv420p",
                    "-c:a",
                    "aac",
                    "-b:a",
                    "128k",
                    str(media),
                ],
                check=True,
                capture_output=True,
            )
            cache = create_test_context().media_cache

            plain = video_edit.measure_video_loudness(
                media, VideoEditSpec(), ffmpeg=executable, media_cache=cache
            )
            halved = video_edit.measure_video_loudness(
                media, VideoEditSpec(volume=0.5), ffmpeg=executable, media_cache=cache
            )
            muted = video_edit.measure_video_loudness(
                media, VideoEditSpec(volume=0.0), ffmpeg=executable, media_cache=cache
            )
            self.assertIsNotNone(plain)
            self.assertIsNotNone(halved)
            assert plain is not None and halved is not None
            self.assertAlmostEqual(plain - halved, 6.02, delta=0.3)
            self.assertIsNone(muted)

            spec = VideoEditSpec(
                fade_in=0.2,
                fade_out=0.2,
                level="normalize",
                pitch=2,
                audio_effects=AudioEffects(low_cut=80, bass=3.0, noise_reduction=0.3),
            )
            result = video_edit.apply_video_edit(
                media,
                spec,
                ffmpeg=executable,
                changes=create_test_changes(),
                media_cache=cache,
            )
            self.assertTrue(result.has_backup)
            probed = probe_audio(executable, media)
            self.assertIsNotNone(probed.sample_rate)
            self.assertEqual(probed.codec, "aac")


if __name__ == "__main__":
    unittest.main()
