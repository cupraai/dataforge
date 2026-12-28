"""Pure timeline rule checks and FFmpeg-rendered fade parity."""

from __future__ import annotations

import math
import struct
import subprocess
import tempfile
import unittest
from pathlib import Path

from testing_fixtures import isolate_test_database

isolate_test_database()

from dataforge.assets.probe.video import StreamColor
from dataforge.assets.project_files import new_id
from dataforge.modules.editing.wire import EditCropRect
from dataforge.modules.timeline.project import probe_source_file, source_from_info
from dataforge.modules.timeline.render import build_render
from dataforge.modules.timeline.rules import (
    MAX_RENDER_DIMENSION,
    cropped_dimensions,
    duck_level,
    ease,
    export_dimensions,
    fade_curve_level,
    fade_level,
    fades_overlap,
    keyframe_value,
    placed_dimensions,
    placement_box,
)
from dataforge.modules.timeline.wire import (
    VideoProject,
    VideoProjectClip,
    VideoProjectExportSettings,
    VideoProjectKeyframe,
    VideoProjectTitle,
    VideoProjectTrack,
    VideoProjectTransform,
    VideoProjectTransition,
)
from dataforge.platform.ffmpeg.binary import ffmpeg_path
from dataforge.platform.ffmpeg.run import run_ffmpeg
from testing_fixtures import TempMediaFolder, write_image


def _render_project(root: Path, project: VideoProject, *, audio_level: str = "unchanged") -> Path:
    executable = ffmpeg_path()
    assert executable
    output = root / "out.mp4"
    with tempfile.TemporaryDirectory() as workspace:
        plan = build_render(
            project,
            root,
            output,
            settings=VideoProjectExportSettings(audio_level=audio_level),  # type: ignore[arg-type]
            executable=executable,
            workspace=Path(workspace),
            probe_color=lambda _path: StreamColor(),
        )
        run_ffmpeg(plan.command, cwd=Path(workspace))
    return output


def _read_luma_frames(video: Path, width: int, height: int) -> list[int]:
    executable = ffmpeg_path()
    assert executable
    raw = subprocess.run(
        [
            *(executable, "-v", "error", "-i", str(video), "-fps_mode", "passthrough"),
            *("-f", "rawvideo", "-pix_fmt", "rgb24", "-"),
        ],
        capture_output=True,
        check=True,
    ).stdout
    stride = width * height * 3
    centre = ((height // 2) * width + width // 2) * 3
    return [raw[offset + centre] for offset in range(0, len(raw) - stride + 1, stride)]


def _read_left_audio(video: Path) -> list[float]:
    executable = ffmpeg_path()
    assert executable
    raw = subprocess.run(
        [executable, "-v", "error", "-i", str(video), "-map", "0:a:0", "-f", "f32le", "-"],
        capture_output=True,
        check=True,
    ).stdout
    return list(struct.unpack(f"<{len(raw) // 4}f", raw)[0::2])


def _write_sine(root: Path, name: str, *, amplitude: float = 0.5, seconds: float = 1.5) -> Path:
    executable = ffmpeg_path()
    assert executable
    path = root / name
    subprocess.run(
        [
            *(executable, "-v", "error", "-y", "-f", "lavfi"),
            *(
                "-i",
                f"aevalsrc={amplitude}*sin(2*PI*440*t)|{amplitude}*sin(2*PI*440*t):s=48000:d={seconds}",
            ),
            str(path),
        ],
        check=True,
        capture_output=True,
    )
    return path


class PureRuleUnitTests(unittest.TestCase):
    def test_export_dimensions_caps_long_side_before_orientation(self) -> None:
        self.assertEqual(export_dimensions(4000, 1000, "2160p", "landscape"), (7680, 1920))
        self.assertEqual(export_dimensions(4000, 1000, "2160p", "portrait"), (1920, 7680))
        self.assertEqual(export_dimensions(4000, 1000, "2160p", "square"), (1920, 1920))
        # Half-up on 15142.5 -> 15143 -> short side 1094.
        self.assertEqual(export_dimensions(1346, 192, "2160p", "landscape"), (7680, 1094))

    def test_cropped_dimensions_quantizes_six_decimals_and_evens(self) -> None:
        third = EditCropRect(x=0.0, y=0.0, width=1 / 3, height=1 / 3)
        self.assertEqual(cropped_dimensions((1920, 1080), third), (638, 358))
        self.assertEqual(cropped_dimensions((1920, 1080), None), (1920, 1080))

    def test_placed_dimensions_rounds_half_up_and_clamps_to_render_limit(self) -> None:
        self.assertEqual(placed_dimensions((100, 200), (100, 100), "fit", 0.25), (13, 25))
        self.assertEqual(placed_dimensions((3840, 2160), (3840, 2160), "fit", 8.0), (15360, 8640))
        box = placement_box(
            (1000, 1000),
            (1920, 1080),
            "fit",
            VideoProjectTransform(x=0.25, y=-0.1, scale=0.5, rotation=15.0),
        )
        self.assertEqual((box.center_x, box.center_y), (1440.0, 432.0))
        self.assertEqual((box.width, box.height, box.rotation), (540, 540, 15.0))
        self.assertEqual(MAX_RENDER_DIMENSION, 15360)

    def test_fade_level_uses_min_for_overlaps_and_both_curves(self) -> None:
        self.assertFalse(fades_overlap(1.0, 0.4, 0.4))
        self.assertTrue(fades_overlap(1.0, 0.8, 0.8))
        self.assertAlmostEqual(fade_curve_level("linear", 0.5), 0.5)
        self.assertAlmostEqual(fade_curve_level("equal_power", 0.5), math.sqrt(0.5))
        self.assertAlmostEqual(fade_level(1.0, 0.5, 0.8, 0.8, curve="linear"), 0.625)
        self.assertAlmostEqual(
            fade_level(1.0, 0.5, 0.8, 0.8, curve="equal_power"),
            math.sin(0.625 * math.pi / 2),
        )

    def test_keyframes_and_ducking_cover_all_five_easings(self) -> None:
        for name, expected in (
            ("linear", 0.25),
            ("ease_in", 0.0625),
            ("ease_out", 0.4375),
            ("ease_in_out", 0.15625),
            ("hold", 0.0),
        ):
            self.assertAlmostEqual(ease(name, 0.25), expected)
        keys = [
            VideoProjectKeyframe(time=0.0, value=0.0, easing="ease_in"),
            VideoProjectKeyframe(time=1.0, value=1.0, easing="hold"),
            VideoProjectKeyframe(time=2.0, value=0.5, easing="linear"),
        ]
        self.assertAlmostEqual(keyframe_value(keys, 0.5, 9.0), 0.25)
        self.assertAlmostEqual(keyframe_value(keys, 1.9, 9.0), 1.0)
        self.assertAlmostEqual(duck_level([(1.0, 2.0)], 0.25, 1.5), 0.25)


@unittest.skipUnless(ffmpeg_path(), "ffmpeg is required for rendered fade parity")
class RenderedFadeParityTests(unittest.TestCase):
    """Compare Python's pure ``fade_level`` directly against FFmpeg's rendered output."""

    def test_picture_fades_match_rendered_frames_for_non_overlapping_and_overlapping(self) -> None:
        width, height, fps = 64, 48, 20
        with TempMediaFolder() as root:
            write_image(root, "black.png", width=width, height=height, color=(0, 0, 0))
            write_image(root, "white.png", width=width, height=height, color=(255, 255, 255))
            sources = [
                source_from_info(probe_source_file(root / name), name)
                for name in ("black.png", "white.png")
            ]
            tracks = [VideoProjectTrack(id="v1", kind="video", name="V1")]

            # 1. Non-overlapping: fade_in=0.4, fade_out=0.4 on a 1.0s clip.
            plain_clip = VideoProjectClip(
                id="plain",
                track_id="v1",
                kind="image",
                source_id="white.png",
                start=0.0,
                duration=1.0,
                fade_in=0.4,
                fade_out=0.4,
            )
            plain_project = VideoProject(
                id="p1",
                name="PlainFade",
                created_at="now",
                updated_at="now",
                width=width,
                height=height,
                frame_rate=fps,
                sources=sources,
                tracks=tracks,
                clips=[plain_clip],
            )
            plain_frames = _read_luma_frames(_render_project(root, plain_project), width, height)
            for index, value in enumerate(plain_frames):
                expected = round(255 * fade_level(1.0, index / fps, 0.4, 0.4, curve="linear"))
                self.assertAlmostEqual(value, expected, delta=8, msg=f"non-overlap frame {index}")

            # 2. Overlapping: 0.8s dissolve fade-in + 0.8s fade-out on a 1.0s clip starting at 0.2s.
            first = VideoProjectClip(
                id="first",
                track_id="v1",
                kind="image",
                source_id="black.png",
                start=0.0,
                duration=1.0,
            )
            second = VideoProjectClip(
                id="second",
                track_id="v1",
                kind="image",
                source_id="white.png",
                start=0.2,
                duration=1.0,
                fade_out=0.8,
            )
            overlap_project = VideoProject(
                id="p2",
                name="OverlapFade",
                created_at="now",
                updated_at="now",
                width=width,
                height=height,
                frame_rate=fps,
                sources=sources,
                tracks=tracks,
                clips=[first, second],
                transitions=[
                    VideoProjectTransition(id="d", from_clip_id="first", to_clip_id="second")
                ],
            )
            overlap_frames = _read_luma_frames(
                _render_project(root, overlap_project), width, height
            )
            for index in range(4, len(overlap_frames)):
                local_t = index / fps - 0.2
                expected = round(255 * fade_level(1.0, local_t, 0.8, 0.8, curve="linear"))
                self.assertAlmostEqual(
                    overlap_frames[index], expected, delta=10, msg=f"overlap frame {index}"
                )

    def test_audio_fades_match_rendered_pcm_for_both_curves_and_overlaps(self) -> None:
        amplitude = 0.5
        unity_rms = amplitude / math.sqrt(2)
        with TempMediaFolder() as root:
            _write_sine(root, "tone.wav", amplitude=amplitude, seconds=1.5)
            sources = [source_from_info(probe_source_file(root / "tone.wav"), "tone.wav")]
            tracks = [
                VideoProjectTrack(id="v1", kind="video", name="V1"),
                VideoProjectTrack(id="a1", kind="audio", name="A1"),
            ]
            spacer = VideoProjectClip(
                id="sp",
                track_id="v1",
                kind="title",
                start=0.0,
                duration=1.2,
                title=VideoProjectTitle(text=""),
            )

            for curve in ("linear", "equal_power"):
                # Non-overlapping: fade_in=0.4, fade_out=0.4 on [0.0, 1.0].
                with self.subTest(mode="non_overlap", curve=curve):
                    clip = VideoProjectClip(
                        id=new_id(),
                        track_id="a1",
                        kind="audio",
                        source_id="tone.wav",
                        start=0.0,
                        duration=1.0,
                        fade_in=0.4,
                        fade_out=0.4,
                        fade_curve=curve,
                    )
                    proj = VideoProject(
                        id="a",
                        name="AudioPlain",
                        created_at="now",
                        updated_at="now",
                        width=64,
                        height=48,
                        frame_rate=10,
                        sources=sources,
                        tracks=tracks,
                        clips=[spacer, clip],
                    )
                    samples = _read_left_audio(_render_project(root, proj))
                    for at in (0.15, 0.3, 0.5, 0.7, 0.85):
                        window = samples[round((at - 0.025) * 48000) : round((at + 0.025) * 48000)]
                        measured = math.sqrt(sum(v * v for v in window) / len(window)) / unity_rms
                        expected = fade_level(1.0, at, 0.4, 0.4, curve=curve)
                        self.assertAlmostEqual(measured, expected, delta=0.04, msg=f"at={at}")

                # Overlapping: silent lead overlaps by 0.8s + clip fade_out=0.8 on [0.2, 1.2].
                with self.subTest(mode="overlap", curve=curve):
                    lead = VideoProjectClip(
                        id="lead",
                        track_id="a1",
                        kind="audio",
                        source_id="tone.wav",
                        start=0.0,
                        duration=1.0,
                        gain=0.0,
                    )
                    clip = VideoProjectClip(
                        id="main",
                        track_id="a1",
                        kind="audio",
                        source_id="tone.wav",
                        start=0.2,
                        duration=1.0,
                        fade_out=0.8,
                        fade_curve=curve,
                    )
                    proj = VideoProject(
                        id="b",
                        name="AudioOverlap",
                        created_at="now",
                        updated_at="now",
                        width=64,
                        height=48,
                        frame_rate=10,
                        sources=sources,
                        tracks=tracks,
                        clips=[spacer, lead, clip],
                    )
                    samples = _read_left_audio(_render_project(root, proj))
                    for local_t in (0.2, 0.4, 0.5, 0.6, 0.8):
                        at = 0.2 + local_t
                        window = samples[round((at - 0.025) * 48000) : round((at + 0.025) * 48000)]
                        measured = math.sqrt(sum(v * v for v in window) / len(window)) / unity_rms
                        expected = fade_level(1.0, local_t, 0.8, 0.8, curve=curve)
                        self.assertAlmostEqual(
                            measured, expected, delta=0.04, msg=f"local_t={local_t}"
                        )
