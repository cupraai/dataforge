from __future__ import annotations

import re
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from PIL import ImageFont

from dataforge.assets.probe.video import StreamColor
from dataforge.assets.project_files import new_id
from dataforge.modules.editing.wire import AudioEffects
from dataforge.modules.timeline.project import probe_source_file, source_from_info
from dataforge.modules.timeline.render import (
    GRAPH_FILE_NAME,
    audible_tracks,
    build_frame,
    build_render,
    render_title_image,
    render_window,
)
from dataforge.modules.timeline.rules import (
    MAX_RENDER_DIMENSION,
    export_size,
    placed_size,
)
from dataforge.modules.timeline.wire import (
    VideoProject,
    VideoProjectClip,
    VideoProjectExportSettings,
    VideoProjectExportSpan,
    VideoProjectFont,
    VideoProjectKeyframe,
    VideoProjectKeyframes,
    VideoProjectSource,
    VideoProjectTitle,
    VideoProjectTrack,
    VideoProjectTransform,
    VideoProjectTransition,
)
from dataforge.platform.ffmpeg.binary import ffmpeg_path
from dataforge.platform.ffmpeg.run import run_ffmpeg
from dataforge.platform.fonts import FontFace
from testing_fixtures import TempMediaFolder, write_image, write_wav

RED = (220, 30, 30)
BLUE = (30, 30, 220)
GREEN = (30, 200, 30)


def project_with(
    root: Path,
    clips: list[VideoProjectClip],
    *,
    sources=(),
    tracks: list[VideoProjectTrack] | None = None,
    transitions=(),
) -> VideoProject:
    return VideoProject(
        id="p",
        name="Edit",
        created_at="now",
        updated_at="now",
        width=64,
        height=48,
        frame_rate=10,
        sources=[source_from_info(probe_source_file(root / name), name) for name in sources],
        tracks=tracks
        or [
            VideoProjectTrack(id="v2", kind="video", name="V2"),
            VideoProjectTrack(id="v1", kind="video", name="V1"),
            VideoProjectTrack(id="a1", kind="audio", name="A1"),
        ],
        clips=clips,
        transitions=list(transitions),
    )


def still(source: str, track: str, start: float, duration: float, **fields) -> VideoProjectClip:
    return VideoProjectClip(
        id=new_id(),
        track_id=track,
        kind="image",
        source_id=source,
        start=start,
        duration=duration,
        **fields,
    )


def spacer(duration: float) -> VideoProjectClip:
    """An empty title: a transparent layer that sets the timeline's length."""
    return VideoProjectClip(
        id=new_id(),
        track_id="v2",
        kind="title",
        start=0,
        duration=duration,
        title=VideoProjectTitle(text=""),
    )


def render(
    root: Path, project: VideoProject, span: VideoProjectExportSpan | None = None, **settings
) -> Path:
    executable = ffmpeg_path()
    assert executable
    output = root / "out.mp4"
    with tempfile.TemporaryDirectory() as workspace:
        plan = build_render(
            project,
            root,
            output,
            settings=VideoProjectExportSettings(**settings),
            executable=executable,
            workspace=Path(workspace),
            probe_color=lambda _path: StreamColor(),
            span=span,
        )
        run_ffmpeg(plan.command, cwd=Path(workspace))
    return output


def pixel(
    video: Path, seconds: float, x: int = 32, y: int = 24, *, width: int = 64
) -> tuple[int, int, int]:
    executable = ffmpeg_path()
    assert executable
    result = subprocess.run(
        [
            *(executable, "-v", "error", "-ss", f"{seconds}", "-i", str(video)),
            *("-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"),
        ],
        capture_output=True,
        check=True,
    )
    offset = (y * width + x) * 3
    data = result.stdout
    return data[offset], data[offset + 1], data[offset + 2]


def loudness(media: Path, start: float, seconds: float) -> float:
    executable = ffmpeg_path()
    assert executable
    result = subprocess.run(
        [
            *(executable, "-v", "info", "-ss", f"{start}", "-t", f"{seconds}", "-i", str(media)),
            *("-af", "volumedetect", "-vn", "-f", "null", "-"),
        ],
        capture_output=True,
        check=True,
        text=True,
    )
    match = re.search(r"max_volume: (-?[\d.]+|-inf) dB", result.stderr)
    assert match, result.stderr
    return float("-inf") if match.group(1) == "-inf" else float(match.group(1))


def close(actual: tuple[int, int, int], expected: tuple[int, int, int], tolerance=40) -> bool:
    return all(abs(a - b) <= tolerance for a, b in zip(actual, expected, strict=True))


class ExportSizeTests(unittest.TestCase):
    def project(self, width: int, height: int) -> VideoProject:
        return VideoProject(
            id="p",
            name="E",
            created_at="n",
            updated_at="n",
            width=width,
            height=height,
            frame_rate=30,
            tracks=[VideoProjectTrack(id="v", kind="video", name="V1")],
        )

    def test_source_size_keeps_the_project_frame(self) -> None:
        size = export_size(self.project(1280, 720), VideoProjectExportSettings())
        self.assertEqual(size, (1280, 720))

    def test_orientation_swaps_or_squares_the_source_sides(self) -> None:
        project = self.project(1280, 720)
        portrait = VideoProjectExportSettings(orientation="portrait")
        square = VideoProjectExportSettings(orientation="square")

        self.assertEqual(export_size(project, portrait), (720, 1280))
        self.assertEqual(export_size(project, square), (720, 720))

    def test_presets_fix_the_short_side_and_keep_the_project_aspect(self) -> None:
        self.assertEqual(
            export_size(self.project(640, 480), VideoProjectExportSettings(size="1080p")),
            (1440, 1080),
        )
        self.assertEqual(
            export_size(self.project(1080, 1350), VideoProjectExportSettings(size="1080p")),
            (1080, 1350),
        )
        self.assertEqual(
            export_size(self.project(2582, 1080), VideoProjectExportSettings(size="2160p")),
            (5164, 2160),
        )

    def test_a_preset_in_another_orientation_swaps_the_project_sides(self) -> None:
        settings = VideoProjectExportSettings(size="720p", orientation="portrait")

        self.assertEqual(export_size(self.project(1920, 1080), settings), (720, 1280))

    def test_capped_export_size_and_placed_size_use_half_up_rounding(self) -> None:
        # 2160 * 1346 / 192 = 15142.5; half-up rounds to 15143 -> short side 1094.
        self.assertEqual(
            export_size(self.project(1346, 192), VideoProjectExportSettings(size="2160p")),
            (7680, 1094),
        )
        # 100 * 0.5 * 0.25 = 12.5; half-up rounds to 13, matching Math.round and ffmpeg.
        dummy = VideoProjectClip(
            id="c", track_id="v", kind="image", source_id="s", start=0, duration=1, fit="fit"
        )
        self.assertEqual(placed_size((100, 200), (100, 100), dummy, 0.25), (13, 25))


class AudibleTrackTests(unittest.TestCase):
    def test_solo_silences_the_rest_and_mute_beats_solo(self) -> None:
        tracks = [
            VideoProjectTrack(id="a1", kind="audio", name="A1", solo=True),
            VideoProjectTrack(id="a2", kind="audio", name="A2"),
            VideoProjectTrack(id="a3", kind="audio", name="A3", solo=True, muted=True),
        ]
        project = VideoProject(
            id="p", name="E", created_at="n", updated_at="n", width=64, height=48,
            frame_rate=10, tracks=tracks,
        )  # fmt: skip

        self.assertEqual([t.id for t in audible_tracks(project)], ["a1"])


class SoundEffectTests(unittest.TestCase):
    def sounding(self, root: Path, **effects: float) -> VideoProject:
        write_wav(root, "tone.wav", seconds=2)
        sound = VideoProjectClip(
            id="sound", track_id="a1", kind="audio", source_id="tone.wav", start=0, duration=1,
            audio_effects=AudioEffects(**effects),
        )  # fmt: skip
        return project_with(root, [spacer(1), sound], sources=["tone.wav"])

    def graph(self, root: Path, project: VideoProject, sound_source=None) -> tuple[str, list[str]]:
        with tempfile.TemporaryDirectory() as workspace:
            plan = build_render(
                project,
                root,
                root / "out.mp4",
                settings=VideoProjectExportSettings(),
                executable="ffmpeg",
                workspace=Path(workspace),
                probe_color=lambda _path: StreamColor(),
                **({"sound_source": sound_source} if sound_source else {}),
            )
            return (Path(workspace) / GRAPH_FILE_NAME).read_text(encoding="utf-8"), plan.command

    def test_a_clip_is_shaped_after_its_retime_and_before_its_gain(self) -> None:
        with TempMediaFolder() as root:
            graph, _ = self.graph(root, self.sounding(root, low_cut=120, treble=4))

        chain = next(line for line in graph.split(";\n") if line.endswith("[aud0]"))
        self.assertLess(chain.index("atrim=duration"), chain.index("highpass=f=120"))
        self.assertLess(chain.index("highpass"), chain.index("highshelf=g=4"))

    def test_noise_reduction_reads_the_sound_from_its_source(self) -> None:
        """The export hands in the proxy the preview played; the plan reads only what it gets."""
        with TempMediaFolder() as root:
            proxy = root / "proxy.flac"
            asked: list[tuple[Path, float]] = []

            def sound(path: Path, clip: VideoProjectClip) -> Path:
                asked.append((path, clip.audio_effects.noise_reduction))
                return proxy

            _, command = self.graph(root, self.sounding(root, noise_reduction=0.5), sound)

        self.assertEqual(asked, [(root / "tone.wav", 0.5)])
        self.assertIn(str(proxy), command)
        self.assertNotIn(str(root / "tone.wav"), command)

    def test_only_sound_clips_carry_sound_effects(self) -> None:
        with self.assertRaisesRegex(ValueError, "Only sound clips"):
            VideoProjectClip(
                id="t", track_id="v1", kind="title", start=0, duration=1,
                title=VideoProjectTitle(text="Hi"), audio_effects=AudioEffects(bass=3),
            )  # fmt: skip


class TitleImageTests(unittest.TestCase):
    def test_the_text_lands_on_its_anchor_and_the_rest_stays_clear(self) -> None:
        title = VideoProjectTitle(text="HELLO", size=0.2, x=0.25, y=0.5, color="#ff0000")

        image = render_title_image(title, 400, 200)

        alpha = image.getchannel("A")
        left, top, right, bottom = alpha.getbbox() or (0, 0, 0, 0)
        self.assertAlmostEqual((left + right) / 2, 100, delta=8)
        self.assertAlmostEqual((top + bottom) / 2, 100, delta=8)
        self.assertEqual(image.getpixel((390, 10))[3], 0)

    def test_a_chosen_font_is_loaded_from_its_installed_face(self) -> None:
        face = FontFace(family="Display", style="Bold", path=Path("display.ttc"), index=2)
        chosen = VideoProjectFont(family="Display", style="Bold")
        loads: list[tuple[str, int]] = []
        real_truetype = ImageFont.truetype

        # Pillow's built-in default font is itself a truetype load, from memory.
        def truetype(path, size: int, index: int = 0, **options):
            if not isinstance(path, str):
                return real_truetype(path, size, index=index, **options)
            loads.append((Path(path).name, index))
            return ImageFont.load_default(size=size)

        with (
            patch("dataforge.modules.timeline.render.find_face", return_value=face) as find,
            patch("dataforge.modules.timeline.render.ImageFont.truetype", side_effect=truetype),
        ):
            render_title_image(VideoProjectTitle(text="Hi", font=chosen), 64, 48)

        find.assert_called_once_with("Display", "Bold")
        self.assertEqual(loads[0], ("display.ttc", 2))

    def test_a_font_this_machine_lacks_draws_like_the_default(self) -> None:
        missing = VideoProjectFont(family="Not Installed Anywhere", style="Regular")

        with patch("dataforge.modules.timeline.render.find_face", return_value=None):
            chosen = render_title_image(VideoProjectTitle(text="Hi", font=missing), 120, 60)
        default = render_title_image(VideoProjectTitle(text="Hi"), 120, 60)

        self.assertEqual(chosen.tobytes(), default.tobytes())

    def test_an_empty_title_is_fully_transparent(self) -> None:
        image = render_title_image(VideoProjectTitle(text="  "), 64, 48)

        self.assertIsNone(image.getchannel("A").getbbox())


@unittest.skipUnless(ffmpeg_path(), "ffmpeg is not installed")
class CompositeTests(unittest.TestCase):
    def test_effect_is_rendered_only_on_its_own_clip(self) -> None:
        with TempMediaFolder() as root:
            write_image(root, "red.png", color=RED)
            plain = still("red.png", "v1", 0, 1)
            noir = still("red.png", "v1", 1, 1, effect={"preset": "noir"})
            project = project_with(root, [plain, noir], sources=["red.png"])
            video = render(root, project)

            self.assertTrue(close(pixel(video, 0.5), RED))
            grey = pixel(video, 1.5)
            self.assertLess(max(grey) - min(grey), 4)
            self.assertGreater(min(grey), 20)

    def test_a_clip_shows_only_between_its_start_and_end_and_gaps_are_black(self) -> None:
        with TempMediaFolder() as root:
            write_image(root, "red.png", color=RED)
            project = project_with(
                root, [spacer(3), still("red.png", "v1", 1.0, 1.0)], sources=["red.png"]
            )

            video = render(root, project)

            self.assertTrue(close(pixel(video, 0.5), (0, 0, 0)))
            self.assertTrue(close(pixel(video, 1.5), RED))
            self.assertTrue(close(pixel(video, 2.5), (0, 0, 0)))

    def test_the_background_fills_gaps_and_the_padding_of_a_fitted_export(self) -> None:
        with TempMediaFolder() as root:
            write_image(root, "red.png", color=RED)
            project = project_with(
                root, [spacer(2), still("red.png", "v1", 1.0, 1.0)], sources=["red.png"]
            ).model_copy(update={"background": "#1e1edc"})

            video = render(root, project, orientation="square")

            self.assertTrue(close(pixel(video, 0.5, 24, 24, width=48), BLUE))
            self.assertTrue(close(pixel(video, 1.5, 24, 24, width=48), RED))
            self.assertTrue(close(pixel(video, 1.5, 24, 2, width=48), BLUE))

    def test_higher_tracks_composite_above_lower_ones_unless_hidden(self) -> None:
        with TempMediaFolder() as root:
            write_image(root, "red.png", color=RED)
            write_image(root, "green.png", color=GREEN)
            clips = [
                still("red.png", "v1", 0, 1),
                still("green.png", "v2", 0, 1, transform=VideoProjectTransform(scale=0.5)),
            ]
            project = project_with(root, clips, sources=["red.png", "green.png"])

            video = render(root, project)
            self.assertTrue(close(pixel(video, 0.5), GREEN))
            self.assertTrue(close(pixel(video, 0.5, 2, 2), RED))

            hidden = project.model_copy(
                update={
                    "tracks": [
                        track.model_copy(update={"hidden": track.id == "v2"})
                        for track in project.tracks
                    ]
                }
            )
            self.assertTrue(close(pixel(render(root, hidden), 0.5), RED))

    def test_a_dissolve_blends_the_two_clips_across_their_overlap(self) -> None:
        with TempMediaFolder() as root:
            write_image(root, "red.png", color=RED)
            write_image(root, "blue.png", color=BLUE)
            first = still("red.png", "v1", 0, 2)
            second = still("blue.png", "v1", 1, 2)
            dissolve = VideoProjectTransition(id="d", from_clip_id=first.id, to_clip_id=second.id)
            project = project_with(
                root, [first, second], sources=["red.png", "blue.png"], transitions=[dissolve]
            )

            video = render(root, project)

            self.assertTrue(close(pixel(video, 0.5), RED))
            middle = pixel(video, 1.5)
            self.assertTrue(80 < middle[0] < 180 and 80 < middle[2] < 180, middle)
            self.assertTrue(close(pixel(video, 2.5), BLUE))

    def test_overlapping_picture_fades_take_the_lower_level_like_the_preview(self) -> None:
        with TempMediaFolder() as root:
            write_image(root, "black.png", color=(0, 0, 0))
            write_image(root, "white.png", color=(255, 255, 255))
            # A 0.8s dissolve fade-in overlaps the incoming clip's 0.8s fade-out on a 1.0s clip.
            first = still("black.png", "v1", 0.0, 1.0)
            second = still("white.png", "v1", 0.2, 1.0, fade_out=0.8)
            dissolve = VideoProjectTransition(id="d", from_clip_id=first.id, to_clip_id=second.id)
            project = project_with(
                root,
                [first, second],
                sources=["black.png", "white.png"],
                transitions=[dissolve],
            )

            video = render(root, project)

            # At 0.7s (0.5s into second): min(0.5/0.8, 0.5/0.8) = 0.625 (~159); multiply was ~100.
            mid = pixel(video, 0.7)[0]
            self.assertAlmostEqual(mid, round(255 * 0.625), delta=12)

    def test_overlapping_audio_fades_take_the_lower_level_for_linear_and_equal_power(
        self,
    ) -> None:
        import math
        import struct

        executable = ffmpeg_path()
        assert executable
        with TempMediaFolder() as root:
            tone = root / "tone.wav"
            subprocess.run(
                [
                    *(executable, "-v", "error", "-y"),
                    *(
                        "-f",
                        "lavfi",
                        "-i",
                        "aevalsrc=0.5*sin(2*PI*440*t)|0.5*sin(2*PI*440*t):s=48000:d=1.5",
                    ),
                    str(tone),
                ],
                check=True,
                capture_output=True,
            )
            for curve, expected_mid in (
                ("linear", 0.625),
                ("equal_power", math.sin(0.625 * math.pi / 2)),
            ):
                with self.subTest(curve=curve):
                    # Silent lead clip overlaps second by 0.8s -> effective_fades = (0.8, 0.8).
                    lead = VideoProjectClip(
                        id="lead",
                        track_id="a1",
                        kind="audio",
                        source_id="tone.wav",
                        start=0.0,
                        duration=1.0,
                        gain=0.0,
                    )
                    sound = VideoProjectClip(
                        id="s",
                        track_id="a1",
                        kind="audio",
                        source_id="tone.wav",
                        start=0.2,
                        duration=1.0,
                        fade_out=0.8,
                        fade_curve=curve,
                    )
                    project = project_with(root, [spacer(1.2), lead, sound], sources=["tone.wav"])
                    video = render(root, project, audio_level="unchanged")
                    raw = subprocess.run(
                        [
                            *(executable, "-v", "error", "-i", str(video)),
                            *("-map", "0:a:0", "-f", "f32le", "-"),
                        ],
                        capture_output=True,
                        check=True,
                    ).stdout
                    values = struct.unpack(f"<{len(raw) // 4}f", raw)[0::2]
                    # 0.7s timeline time is 0.5s into `sound`; unity sine RMS is 0.5 / sqrt(2).
                    window = values[round(0.675 * 48000) : round(0.725 * 48000)]
                    measured = math.sqrt(sum(v * v for v in window) / len(window)) / (
                        0.5 / math.sqrt(2)
                    )
                    self.assertAlmostEqual(measured, expected_mid, delta=0.04)

    def test_audio_plays_only_where_it_is_placed_and_a_muted_track_is_silent(self) -> None:
        with TempMediaFolder() as root:
            write_wav(root, "tone.wav", seconds=2)
            sound = VideoProjectClip(
                id=new_id(), track_id="a1", kind="audio", source_id="tone.wav", start=1.0,
                duration=1.0,
            )  # fmt: skip
            project = project_with(root, [spacer(3), sound], sources=["tone.wav"])

            video = render(root, project)
            self.assertLess(loudness(video, 0.1, 0.7), -60)
            self.assertGreater(loudness(video, 1.2, 0.6), -20)
            self.assertLess(loudness(video, 2.3, 0.6), -60)

            muted = project.model_copy(
                update={"tracks": [t.model_copy(update={"muted": True}) for t in project.tracks]}
            )
            self.assertLess(loudness(render(root, muted), 1.2, 0.6), -60)

    def test_an_aac_clip_starts_at_its_in_point(self) -> None:
        """Raw AAC stores no length or index; a seek guessed from its bitrate would miss."""
        with TempMediaFolder() as root:
            subprocess.run(
                [
                    *(ffmpeg_path() or "", "-v", "error", "-y"),
                    *("-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono:d=2"),
                    *("-f", "lavfi", "-i", "sine=f=440:r=44100:d=2"),
                    *("-filter_complex", "[0][1]concat=n=2:v=0:a=1", "-c:a", "aac", "-q:a", "2"),
                    str(root / "speech.aac"),
                ],
                check=True,
                capture_output=True,
            )
            sound = VideoProjectClip(
                id=new_id(), track_id="a1", kind="audio", source_id="speech.aac", start=1.0,
                duration=1.0, source_in=2.0,
            )  # fmt: skip
            project = project_with(root, [spacer(3), sound], sources=["speech.aac"])

            video = render(root, project)
            self.assertLess(loudness(video, 0.1, 0.7), -60)
            self.assertGreater(loudness(video, 1.1, 0.8), -30)

    def test_a_span_renders_only_that_part_of_the_edit_from_its_start(self) -> None:
        with TempMediaFolder() as root:
            write_image(root, "red.png", color=RED)
            write_image(root, "blue.png", color=BLUE)
            write_wav(root, "tone.wav", seconds=2)
            sound = VideoProjectClip(
                id=new_id(), track_id="a1", kind="audio", source_id="tone.wav", start=3.0,
                duration=1.0,
            )  # fmt: skip
            clips = [still("red.png", "v1", 0, 2), still("blue.png", "v1", 2, 3), sound]
            project = project_with(root, clips, sources=["red.png", "blue.png", "tone.wav"])

            video = render(root, project, VideoProjectExportSpan(start=1.5, end=3.5))

            probe = subprocess.run(
                [ffmpeg_path() or "", "-i", str(video)], capture_output=True, text=True
            ).stderr
            self.assertIn("Duration: 00:00:02.0", probe)
            self.assertTrue(close(pixel(video, 0.2), RED))
            self.assertTrue(close(pixel(video, 1.0), BLUE))
            self.assertLess(loudness(video, 0.1, 1.2), -60)
            self.assertGreater(loudness(video, 1.6, 0.3), -20)


class RenderWindowTests(unittest.TestCase):
    def test_clips_far_from_the_span_are_left_out_and_the_rest_move_by_whole_frames(self) -> None:
        with TempMediaFolder() as root:
            write_image(root, "red.png", color=RED)
            early = still("red.png", "v1", 0, 1)
            crossing = still("red.png", "v1", 4.05, 2)
            project = project_with(root, [early, crossing], sources=["red.png"])

            window = render_window(project, VideoProjectExportSpan(start=5, end=5.5))

            self.assertEqual([clip.id for clip in window.project.clips], [crossing.id])
            self.assertAlmostEqual(window.project.clips[0].start, 0.05)
            self.assertAlmostEqual(window.head, 1.0)
            self.assertAlmostEqual(window.length, 0.5)

    def test_a_span_past_the_end_of_the_edit_is_refused(self) -> None:
        with TempMediaFolder() as root:
            write_image(root, "red.png", color=RED)
            project = project_with(root, [still("red.png", "v1", 0, 1)], sources=["red.png"])

            with self.assertRaisesRegex(ValueError, "past the end"):
                render_window(project, VideoProjectExportSpan(start=2, end=3))

    def test_export_size_placed_size_and_audio_only_project_safety(self) -> None:
        track = VideoProjectTrack(id="a1", kind="audio", name="A1")
        src = VideoProjectSource(id="s1", name="tone.wav", kind="audio", size=10, modified_us=1)
        clip = VideoProjectClip(
            id="c1", track_id="a1", kind="audio", source_id="s1", start=0.0, duration=2.0
        )
        project = VideoProject(
            id="p",
            name="AudioOnly",
            created_at="now",
            updated_at="now",
            width=7680,
            height=16,
            frame_rate=24,
            sources=[src],
            tracks=[track],
            clips=[clip],
        )
        ew, eh = export_size(project, VideoProjectExportSettings(size="2160p"))
        self.assertLessEqual(max(ew, eh), 7680)

        pw, ph = placed_size((7680, 4320), (7680, 4320), clip, 8.0)
        self.assertLessEqual(max(pw, ph), MAX_RENDER_DIMENSION)

        win = render_window(project, None)
        self.assertEqual(win.length, 2.0)
        with TempMediaFolder() as root, tempfile.TemporaryDirectory() as ws:
            cmd = build_frame(
                project,
                root,
                root / "frame.png",
                0.5,
                executable="ffmpeg",
                workspace=Path(ws),
                probe_color=lambda _p: Mock(),
            )
            self.assertIn("-/filter_complex", cmd)

    def test_animated_scale_filtergraph_guards_pad_against_bankers_rounding(self) -> None:
        with TempMediaFolder() as root, tempfile.TemporaryDirectory() as ws:
            img = write_image(root, "frame.png", width=1920, height=1080)
            stat = img.stat()
            src = VideoProjectSource(
                id="s1",
                name="frame.png",
                kind="image",
                size=stat.st_size,
                modified_us=stat.st_mtime_ns // 1000,
                width=1920,
                height=1080,
            )
            clip_item = VideoProjectClip(
                id="c1",
                track_id="v1",
                kind="image",
                source_id="s1",
                start=0.0,
                duration=2.0,
                keyframes=VideoProjectKeyframes(
                    scale=[
                        VideoProjectKeyframe(time=0.0, value=0.1875),
                        VideoProjectKeyframe(time=2.0, value=0.5625),
                    ]
                ),
            )
            project = VideoProject(
                id="p",
                name="ScaleRounding",
                created_at="now",
                updated_at="now",
                width=1920,
                height=1080,
                frame_rate=24,
                sources=[src],
                tracks=[VideoProjectTrack(id="v1", kind="video", name="V1")],
                clips=[clip_item],
            )
            cmd = build_frame(
                project,
                root,
                root / "out.png",
                1.0,
                executable="ffmpeg",
                workspace=Path(ws),
                probe_color=lambda _p: Mock(),
            )
            graph_text = (Path(ws) / cmd[cmd.index("-/filter_complex") + 1]).read_text(
                encoding="utf-8"
            )
            self.assertIn("pad=w='max(", graph_text)
            self.assertIn(",iw)':h='max(", graph_text)
            self.assertIn(",ih)'", graph_text)


if __name__ == "__main__":
    unittest.main()
