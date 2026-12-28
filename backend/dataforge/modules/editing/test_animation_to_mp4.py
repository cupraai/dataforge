from __future__ import annotations

from testing_fixtures import isolate_test_database

isolate_test_database()

import io
import subprocess
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image

from dataforge.assets.constants import EDIT_TEMP_SUFFIX
from dataforge.modules.editing import animation_to_mp4
from dataforge.modules.editing.constants import ANIMATION_MP4_FRAME_RATE
from dataforge.platform.ffmpeg.binary import ffmpeg_path
from testing_fixtures import (
    TempMediaFolder,
    create_test_changes,
    write_animated_webp,
    write_gif,
)

SOURCE = Path("loop.gif")
DESTINATION = Path("loop.mp4.edit-tmp")


def command_for(frame_rate: float = ANIMATION_MP4_FRAME_RATE) -> list[str]:
    return animation_to_mp4.build_animation_to_mp4_command(
        SOURCE, DESTINATION, executable="ffmpeg", frame_rate=frame_rate
    )


def flag_value(command: list[str], flag: str) -> str:
    return command[command.index(flag) + 1]


def encode_into(command, **_kwargs) -> None:
    Path(command[-1]).write_bytes(b"encoded-bytes")


def decoded_frames(video: Path) -> list[Image.Image]:
    executable = ffmpeg_path()
    assert executable is not None
    completed = subprocess.run(
        [
            *(executable, "-nostdin", "-v", "error", "-i", str(video), "-map", "0:v:0"),
            *("-f", "image2pipe", "-c:v", "bmp", "pipe:1"),
        ],
        capture_output=True,
        check=True,
        timeout=60,
    )
    frames: list[Image.Image] = []
    data = completed.stdout
    while data:
        # A BMP's file size sits after its two-byte signature.
        size = int.from_bytes(data[2:6], "little")
        frames.append(Image.open(io.BytesIO(data[:size])).convert("RGB"))
        data = data[size:]
    return frames


def dominant(colour: tuple[int, int, int]) -> str:
    red, green, _blue = colour
    if red > 150 and green > 150:
        return "yellow"
    return ("red", "green", "blue")[max(range(3), key=lambda index: colour[index])]


class TargetNameTests(unittest.TestCase):
    def test_the_mp4_takes_the_gif_stem_in_the_same_folder(self) -> None:
        target = animation_to_mp4.mp4_target_for(Path("/datasets/sample/loop.gif"))

        self.assertEqual(target, Path("/datasets/sample/loop.mp4"))

    def test_only_the_final_suffix_is_replaced(self) -> None:
        target = animation_to_mp4.mp4_target_for(Path("/datasets/sample/loop.v2.gif"))

        self.assertEqual(target.name, "loop.v2.mp4")


class ConvertStateTests(unittest.TestCase):
    def test_a_folder_without_the_mp4_reports_the_name_it_would_take(self) -> None:
        with TempMediaFolder() as root:
            media = write_gif(root, "loop.gif")

            state = animation_to_mp4.read_animation_to_mp4_state(media)

            self.assertEqual(state.path, str(media))
            self.assertEqual(state.target, str(root / "loop.mp4"))
            self.assertFalse(state.target_exists)

    def test_an_mp4_already_holding_the_name_is_reported(self) -> None:
        with TempMediaFolder() as root:
            media = write_gif(root, "loop.gif")
            (root / "loop.mp4").write_bytes(b"existing")

            self.assertTrue(animation_to_mp4.read_animation_to_mp4_state(media).target_exists)


class CommandTests(unittest.TestCase):
    def test_the_rate_is_a_filter_so_the_gifs_own_delays_set_the_duration(self) -> None:
        command = command_for()

        self.assertNotIn("-r", command)
        self.assertTrue(flag_value(command, "-vf").startswith("fps=24."))

    def test_odd_dimensions_are_truncated_for_yuv420p(self) -> None:
        self.assertIn("scale=trunc(iw/2)*2:trunc(ih/2)*2", flag_value(command_for(), "-vf"))

    def test_the_source_is_read_and_the_temp_file_is_written(self) -> None:
        command = command_for()

        self.assertEqual(flag_value(command, "-i"), str(SOURCE))
        self.assertEqual(command[-1], str(DESTINATION))

    def test_the_output_is_browser_playable_h264(self) -> None:
        command = command_for()

        self.assertEqual(flag_value(command, "-c:v"), "libx264")
        self.assertEqual(flag_value(command, "-pix_fmt"), "yuv420p")
        self.assertEqual(flag_value(command, "-movflags"), "+faststart")
        self.assertEqual(flag_value(command, "-f"), "mp4")

    def test_no_audio_stream_is_written(self) -> None:
        self.assertIn("-an", command_for())


class ConvertTests(unittest.TestCase):
    def test_the_encode_lands_beside_the_gif_and_leaves_it_alone(self) -> None:
        with TempMediaFolder() as root:
            media = write_gif(root, "loop.gif")
            original = media.read_bytes()

            with patch(
                "dataforge.modules.editing.animation_to_mp4.run_ffmpeg", side_effect=encode_into
            ):
                response = animation_to_mp4.convert_animation_to_mp4(
                    media, ffmpeg="ffmpeg", changes=create_test_changes()
                )

            target = root / "loop.mp4"
            self.assertEqual(response.path, str(target))
            self.assertEqual(response.size, len(b"encoded-bytes"))
            self.assertEqual(response.frame_rate, ANIMATION_MP4_FRAME_RATE)
            self.assertEqual(target.read_bytes(), b"encoded-bytes")
            self.assertEqual(media.read_bytes(), original)

    def test_a_failed_encode_leaves_an_existing_mp4_untouched(self) -> None:
        with TempMediaFolder() as root:
            media = write_gif(root, "loop.gif")
            target = root / "loop.mp4"
            target.write_bytes(b"previous")

            with (
                patch(
                    "dataforge.modules.editing.animation_to_mp4.run_ffmpeg",
                    side_effect=RuntimeError("Invalid filter"),
                ),
                self.assertRaises(RuntimeError),
            ):
                animation_to_mp4.convert_animation_to_mp4(
                    media, ffmpeg="ffmpeg", changes=create_test_changes()
                )

            self.assertEqual(target.read_bytes(), b"previous")

    def test_the_temp_file_is_cleaned_up_after_a_failure(self) -> None:
        with TempMediaFolder() as root:
            media = write_gif(root, "loop.gif")

            def half_encode(command, **_kwargs) -> None:
                Path(command[-1]).write_bytes(b"partial")
                raise RuntimeError("ffmpeg failed")

            with (
                patch(
                    "dataforge.modules.editing.animation_to_mp4.run_ffmpeg", side_effect=half_encode
                ),
                self.assertRaises(RuntimeError),
            ):
                animation_to_mp4.convert_animation_to_mp4(
                    media, ffmpeg="ffmpeg", changes=create_test_changes()
                )

            leftovers = [entry.name for entry in root.iterdir() if EDIT_TEMP_SUFFIX in entry.name]
            self.assertEqual(leftovers, [])

    def test_a_missing_ffmpeg_is_reported_rather_than_run(self) -> None:
        with TempMediaFolder() as root:
            media = write_gif(root, "loop.gif")

            with patch("dataforge.platform.ffmpeg.binary.ffmpeg_path", return_value=None):
                with self.assertRaises(RuntimeError) as raised:
                    animation_to_mp4.convert_animation_to_mp4(media, changes=create_test_changes())

            self.assertEqual(str(raised.exception), animation_to_mp4.FFMPEG_MISSING_MESSAGE)


if __name__ == "__main__":
    unittest.main()


@unittest.skipIf(ffmpeg_path() is None, "needs ffmpeg")
class AnimatedWebpEncodeTests(unittest.TestCase):
    """FFmpeg reads animated WebP from 9.0 on."""

    def test_each_frame_shows_for_its_own_delay(self) -> None:
        with TempMediaFolder() as root:
            # Red 0-0.1 s, green 0.1-0.4 s, blue 0.4-0.5 s, yellow 0.5-1.0 s.
            media = write_animated_webp(root, durations=(100, 300, 100, 500), lossless=True)

            response = animation_to_mp4.convert_animation_to_mp4(
                media, changes=create_test_changes()
            )

            self.assertEqual(Path(response.path), root / "loop.mp4")
            frames = decoded_frames(root / "loop.mp4")
            self.assertEqual(len(frames), round(ANIMATION_MP4_FRAME_RATE))
            shown = [dominant(frame.getpixel((8, 8))) for frame in frames]
            # At 24 fps a frame starts every 1/24 s; each colour holds from its own start.
            self.assertEqual(shown[0], "red")
            self.assertEqual(shown[3:9], ["green"] * 6)
            self.assertEqual(shown[10:12], ["blue"] * 2)
            self.assertEqual(shown[13:], ["yellow"] * 11)
