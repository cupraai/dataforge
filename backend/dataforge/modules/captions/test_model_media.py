from __future__ import annotations

import base64
import os
import subprocess
import unittest
from pathlib import Path
from unittest.mock import patch

from testing_fixtures import isolate_test_database

isolate_test_database()

import numpy
from PIL import Image

from dataforge.assets.constants import VIDEO_KEYFRAME_COUNT
from dataforge.assets.probe.stills import (
    QWEN_MIN_SIDE_PX,
    TAIL_SEEK_LIMIT,
    VIDEO_FRAME_SCALE_END_SECONDS,
    VIDEO_FRAME_SCALE_START_SECONDS,
    VIDEO_MAX_SECONDS,
    MediaFrames,
    extract_video_keyframes,
    get_keyframes_per_second,
    get_max_video_keyframes,
    get_qwen_min_side_px,
    get_video_frame_max_pixels,
    get_video_frame_min_pixels,
    keyframe_count_for_seconds,
    load_image_rgb,
    media_kind_for,
    resize_for_qwen,
    video_frame_max_pixels_for_seconds,
)
from dataforge.modules.captions.model_media import (
    FRAME_ERROR,
    JPEG_QUALITY,
    READ_ERROR,
    MediaLoadError,
    get_image_max_pixels,
    keyframe_sentence,
    load_media_images,
    media_kind_max_pixels,
    request_vision_text,
    retry_jpeg_quality,
    vision_messages,
)
from dataforge.platform.ffmpeg.binary import ffmpeg_path
from dataforge.platform.model_server.client import MAX_MODEL_ATTEMPTS, ModelSettings
from dataforge.platform.settings import SETTING_DEFAULTS, resolve_env_settings
from testing_fixtures import (
    FakeChatClient,
    TempMediaFolder,
    image_urls,
    write_gif,
    write_media,
    write_mp4_video,
)


class RetryReencodeWorkaroundTests(unittest.TestCase):
    """A retry must not resend the bytes that just failed; see ``retry_jpeg_quality``."""

    def test_each_attempt_gets_its_own_quality_starting_from_the_default(self) -> None:
        # A first attempt at another quality would change every request.
        qualities = [retry_jpeg_quality(number) for number in range(1, MAX_MODEL_ATTEMPTS + 1)]

        self.assertEqual(qualities[0], JPEG_QUALITY)
        self.assertEqual(len(set(qualities)), len(qualities))
        self.assertTrue(all(quality > 0 for quality in qualities))

    def _sent_images(self, attempt: int) -> list[str]:
        client = FakeChatClient("text")
        request_vision_text(
            client,
            "System prompt",
            MediaFrames(images=[Image.new("RGB", (64, 64), color="blue")]),
            "Caption it.",
            media_kind="image",
            settings=ModelSettings(thinking="off", app_settings=resolve_env_settings()),
            attempt=attempt,
        )
        return image_urls(client.last["messages"])

    def test_a_retry_sends_different_bytes_than_the_attempt_that_failed(self) -> None:
        # Byte-identical repeats are short-circuited.
        first = self._sent_images(1)
        second = self._sent_images(2)

        self.assertEqual(len(first), len(second))
        self.assertNotEqual(first, second)


class LoadImageRgbTests(unittest.TestCase):
    """An open handle locks the media on Windows."""

    def _handles_from(self, path) -> list[object]:
        """Returns the file objects Pillow opened."""
        opened: list[object] = []
        real_open = Image.open

        def spy(*args: object, **kwargs: object) -> Image.Image:
            image = real_open(*args, **kwargs)
            opened.append(image.fp)
            return image

        with patch("dataforge.modules.captions.model_media.Image.open", spy):
            images, error = load_image_rgb(path)

        self.assertIsNone(error)
        self.assertIsNotNone(images)
        self.assertTrue(opened, "expected load_image_rgb to open the media")
        return opened

    def test_closes_the_file_for_a_single_frame_image(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")

            for handle in self._handles_from(media):
                self.assertTrue(handle is None or handle.closed)

    def test_closes_the_file_for_a_multi_frame_image(self) -> None:
        # An APNG keeps Pillow's handle open.
        with TempMediaFolder() as root:
            media = root / "animated.png"
            frames = [Image.new("RGB", (32, 32), color=tone) for tone in ("red", "green")]
            frames[0].save(media, save_all=True, append_images=frames[1:], duration=100)

            for handle in self._handles_from(media):
                self.assertTrue(handle is None or handle.closed)

    def test_returns_usable_pixels_after_the_source_is_closed(self) -> None:
        with TempMediaFolder() as root:
            media = root / "swatch.png"
            Image.new("RGB", (8, 8), color="red").save(media)

            images, error = load_image_rgb(media)

            self.assertIsNone(error)
            assert images is not None
            self.assertEqual(images[0].mode, "RGB")
            self.assertEqual(images[0].getpixel((0, 0)), (255, 0, 0))


class MediaKindTests(unittest.TestCase):
    def test_stills_and_gifs_are_images_and_clips_are_video(self) -> None:
        # Only captioning treats a GIF as a still.
        cases = {
            "image": ("photo.png", "photo.JPG", "photo.jpeg", "loop.gif", "LOOP.GIF"),
            "video": ("clip.mp4", "CLIP.MOV", "clip.mkv"),
        }
        for kind, names in cases.items():
            for name in names:
                with self.subTest(name=name):
                    self.assertEqual(media_kind_for(Path(name)), kind)


class KeyframeCountTests(unittest.TestCase):
    """A clip gets two samples a second plus its endpoints, within a floor and a cap."""

    def test_scales_with_the_clip_length(self) -> None:
        settings = resolve_env_settings()
        self.assertEqual(keyframe_count_for_seconds(6, settings=settings), 14)
        self.assertEqual(keyframe_count_for_seconds(10, settings=settings), 22)
        self.assertEqual(keyframe_count_for_seconds(20, settings=settings), 42)

    def test_a_part_second_counts_as_a_whole_one(self) -> None:
        # Rounding down would leave the last fraction unsampled.
        settings = resolve_env_settings()
        self.assertEqual(keyframe_count_for_seconds(10.0, settings=settings), 22)
        self.assertEqual(keyframe_count_for_seconds(10.4, settings=settings), 24)

    def test_a_short_clip_keeps_the_fixed_count(self) -> None:
        # The floor keeps short clips unchanged.
        settings = resolve_env_settings()
        for seconds in (0.5, 1, 3):
            self.assertEqual(
                keyframe_count_for_seconds(seconds, settings=settings), VIDEO_KEYFRAME_COUNT
            )

        self.assertEqual(keyframe_count_for_seconds(5.0, settings=settings), 12)
        self.assertEqual(keyframe_count_for_seconds(6.0, settings=settings), 14)

    def test_a_long_clip_stops_at_the_cap(self) -> None:
        # 2 * 20s + 2 is the cap.
        settings = resolve_env_settings()
        self.assertEqual(
            keyframe_count_for_seconds(20, settings=settings), SETTING_DEFAULTS.video_max_keyframes
        )
        self.assertEqual(
            keyframe_count_for_seconds(31, settings=settings), SETTING_DEFAULTS.video_max_keyframes
        )
        for seconds in (32, 60, 300):
            self.assertEqual(
                keyframe_count_for_seconds(seconds, settings=settings),
                SETTING_DEFAULTS.video_max_keyframes,
            )

    def test_an_unusable_duration_falls_back_to_the_fixed_count(self) -> None:
        settings = resolve_env_settings()
        for seconds in (None, 0, -5, float("nan"), float("inf")):
            self.assertEqual(
                keyframe_count_for_seconds(seconds, settings=settings), VIDEO_KEYFRAME_COUNT
            )


class FrameBudgetEnvTests(unittest.TestCase):
    """Every knob is read per call."""

    def test_a_higher_rate_samples_a_clip_more_densely(self) -> None:
        with patch.dict(os.environ, {"VIDEO_KEYFRAMES_PER_SECOND": "4"}):
            settings = resolve_env_settings()
            self.assertEqual(keyframe_count_for_seconds(6, settings=settings), 26)
            self.assertEqual(keyframe_count_for_seconds(10, settings=settings), 42)

    def test_a_raised_cap_lets_a_long_clip_past_the_default(self) -> None:
        with patch.dict(os.environ, {"VIDEO_MAX_KEYFRAMES": "128"}):
            settings = resolve_env_settings()
            self.assertEqual(keyframe_count_for_seconds(60, settings=settings), 122)
            self.assertEqual(keyframe_count_for_seconds(300, settings=settings), 128)

    def test_the_floor_still_applies_under_a_raised_cap(self) -> None:
        with patch.dict(os.environ, {"VIDEO_MAX_KEYFRAMES": "128"}):
            self.assertEqual(
                keyframe_count_for_seconds(1, settings=resolve_env_settings()),
                VIDEO_KEYFRAME_COUNT,
            )

    def test_a_lowered_cap_wins_over_the_floor(self) -> None:
        # The cap is the last word.
        with patch.dict(os.environ, {"VIDEO_MAX_KEYFRAMES": "8"}):
            self.assertEqual(keyframe_count_for_seconds(1, settings=resolve_env_settings()), 8)

    def test_a_value_that_would_send_nothing_is_ignored(self) -> None:
        # A cap of zero captions nothing rather than erroring.
        for raw in ("0", "-4", "", "   ", "many", "2.5"):
            with patch.dict(os.environ, {"VIDEO_MAX_KEYFRAMES": raw}):
                self.assertEqual(
                    get_max_video_keyframes(resolve_env_settings()),
                    SETTING_DEFAULTS.video_max_keyframes,
                )
            with patch.dict(os.environ, {"VIDEO_KEYFRAMES_PER_SECOND": raw}):
                self.assertEqual(
                    get_keyframes_per_second(resolve_env_settings()),
                    SETTING_DEFAULTS.video_keyframes_per_second,
                )
            with patch.dict(os.environ, {"VIDEO_FRAME_MAX_PIXELS": raw}):
                self.assertEqual(
                    get_video_frame_max_pixels(resolve_env_settings()),
                    SETTING_DEFAULTS.video_frame_max_pixels,
                )
            with patch.dict(os.environ, {"VIDEO_FRAME_MIN_PIXELS": raw}):
                self.assertEqual(
                    get_video_frame_min_pixels(resolve_env_settings()),
                    SETTING_DEFAULTS.video_frame_min_pixels,
                )
            with patch.dict(os.environ, {"IMAGE_MAX_PIXELS": raw}):
                self.assertEqual(
                    get_image_max_pixels(resolve_env_settings()),
                    SETTING_DEFAULTS.image_max_pixels,
                )

    def test_each_media_kind_reads_its_own_configured_budget(self) -> None:
        # Neither knob may be bound at import.
        with patch.dict(
            os.environ,
            {"IMAGE_MAX_PIXELS": "900000", "VIDEO_FRAME_MAX_PIXELS": "262144"},
        ):
            settings = resolve_env_settings()
            self.assertEqual(media_kind_max_pixels("image", settings=settings), 900_000)
            self.assertEqual(media_kind_max_pixels("video", settings=settings), 262_144)


class VideoFramePixelScaleTests(unittest.TestCase):
    """Per-frame size shrinks between 7s and 15s."""

    def test_a_short_clip_keeps_the_full_budget(self) -> None:
        settings = resolve_env_settings()
        for seconds in (None, 0.5, 7.0, VIDEO_FRAME_SCALE_START_SECONDS):
            self.assertEqual(
                video_frame_max_pixels_for_seconds(seconds, settings=settings),
                SETTING_DEFAULTS.video_frame_max_pixels,
            )
            self.assertEqual(
                media_kind_max_pixels("video", seconds=seconds, settings=settings),
                SETTING_DEFAULTS.video_frame_max_pixels,
            )

    def test_a_clip_at_the_span_cap_is_at_the_resize_floor(self) -> None:
        settings = resolve_env_settings()
        for seconds in (15.0, VIDEO_FRAME_SCALE_END_SECONDS, 21, 60, 300):
            self.assertEqual(
                video_frame_max_pixels_for_seconds(seconds, settings=settings),
                SETTING_DEFAULTS.video_frame_min_pixels,
            )

    def test_the_shrink_is_gradual_between_the_ends(self) -> None:
        settings = resolve_env_settings()
        ten = video_frame_max_pixels_for_seconds(10, settings=settings)
        self.assertEqual(ten, 753_664)
        self.assertGreater(ten, SETTING_DEFAULTS.video_frame_min_pixels)
        self.assertLess(ten, SETTING_DEFAULTS.video_frame_max_pixels)
        midpoint = video_frame_max_pixels_for_seconds(13.5, settings=settings)
        self.assertLess(midpoint, ten)
        self.assertGreater(midpoint, SETTING_DEFAULTS.video_frame_min_pixels)
        self.assertGreater(ten, video_frame_max_pixels_for_seconds(15, settings=settings))

    def test_an_unusable_duration_keeps_the_full_budget(self) -> None:
        settings = resolve_env_settings()
        for seconds in (0, -5, float("nan"), float("inf")):
            self.assertEqual(
                video_frame_max_pixels_for_seconds(seconds, settings=settings),
                SETTING_DEFAULTS.video_frame_max_pixels,
            )

    def test_a_budget_already_at_the_floor_does_not_grow_for_a_long_clip(self) -> None:
        with patch.dict(os.environ, {"VIDEO_FRAME_MAX_PIXELS": "125000"}):
            settings = resolve_env_settings()
            self.assertEqual(video_frame_max_pixels_for_seconds(7, settings=settings), 125_000)
            self.assertEqual(video_frame_max_pixels_for_seconds(20, settings=settings), 125_000)

    def test_stills_ignore_the_clip_span(self) -> None:
        self.assertEqual(
            media_kind_max_pixels("image", seconds=60, settings=resolve_env_settings()),
            SETTING_DEFAULTS.image_max_pixels,
        )

    def test_a_configured_min_and_max_lerp_together(self) -> None:
        with patch.dict(
            os.environ,
            {"VIDEO_FRAME_MAX_PIXELS": "400000", "VIDEO_FRAME_MIN_PIXELS": "300000"},
        ):
            settings = resolve_env_settings()
            self.assertEqual(get_video_frame_min_pixels(settings), 300_000)
            self.assertEqual(video_frame_max_pixels_for_seconds(7, settings=settings), 400_000)
            self.assertEqual(video_frame_max_pixels_for_seconds(20, settings=settings), 300_000)
            self.assertEqual(video_frame_max_pixels_for_seconds(10, settings=settings), 362_500)
            self.assertEqual(media_kind_max_pixels("video", seconds=10, settings=settings), 362_500)

    def test_a_lowered_min_lets_the_resize_go_below_five_hundred_twelve(self) -> None:
        self.assertEqual(get_qwen_min_side_px(resolve_env_settings()), QWEN_MIN_SIDE_PX)
        with patch.dict(os.environ, {"VIDEO_FRAME_MIN_PIXELS": "65536"}):
            settings = resolve_env_settings()
            self.assertEqual(get_qwen_min_side_px(settings), 256)
            self.assertEqual(video_frame_max_pixels_for_seconds(20, settings=settings), 65_536)
            resized = resize_for_qwen(
                Image.new("RGB", (1200, 1200), color="blue"),
                max_pixels=video_frame_max_pixels_for_seconds(20, settings=settings),
                settings=settings,
            )
            self.assertEqual(resized.size, (256, 256))


class ResizeForQwenShapeTests(unittest.TestCase):
    """Never by stretching one side alone."""

    def _resized(self, width: int, height: int, max_pixels: int) -> tuple[int, int]:
        return resize_for_qwen(
            Image.new("RGB", (width, height)),
            max_pixels=max_pixels,
            settings=resolve_env_settings(),
        ).size

    def test_a_widescreen_frame_keeps_its_shape_at_the_side_floor(self) -> None:
        width, height = self._resized(1920, 1080, 512 * 512)

        self.assertEqual(height, QWEN_MIN_SIDE_PX)
        self.assertAlmostEqual(width / height, 1920 / 1080, delta=0.07)
        self.assertEqual(width % 32, 0)

    def test_a_panorama_keeps_its_shape(self) -> None:
        width, height = self._resized(4096, 512, 500_000)

        self.assertEqual((width, height), (4096, 512))

    def test_an_ordinary_downscale_stays_within_the_budget(self) -> None:
        width, height = self._resized(4000, 3000, 1_000_000)

        self.assertLessEqual(width * height, 1_000_000)
        self.assertAlmostEqual(width / height, 4 / 3, delta=0.05)
        self.assertEqual((width % 32, height % 32), (0, 0))


class KeyframeSentenceTests(unittest.TestCase):
    def test_states_the_real_frame_count(self) -> None:
        sentence = keyframe_sentence(5)

        self.assertIn("5 keyframes", sentence)
        self.assertNotIn(f"{VIDEO_KEYFRAME_COUNT} keyframes", sentence)

    def test_a_lone_frame_is_singular(self) -> None:
        self.assertIn("a single frame", keyframe_sentence(1).lower())
        # A still carries no span.
        self.assertIn("a single frame", keyframe_sentence(1, 4.0).lower())

    def test_an_unknown_span_reads_exactly_as_it_did_before_timestamps(self) -> None:
        """The streamed-video and delay-less-GIF paths must not shift."""
        self.assertEqual(
            keyframe_sentence(5),
            "You are given 5 keyframes in chronological order. "
            "Analyze the full video sequence while following the system instructions.",
        )

    def test_a_known_span_states_the_length_and_the_labels(self) -> None:
        sentence = keyframe_sentence(18, 8.0)

        self.assertIn("18 keyframes", sentence)
        self.assertIn("8.0 seconds", sentence)
        # Otherwise unexplained tokens.
        self.assertIn("labelled with its timestamp", sentence)


class VisionMessagesTests(unittest.TestCase):
    """The contract with the model server."""

    def test_frames_come_first_and_the_instruction_last(self) -> None:
        messages = vision_messages("Sys", ["aaa", "bbb"], "Caption it.")

        self.assertEqual([m["role"] for m in messages], ["system", "user"])
        self.assertEqual(messages[0]["content"], "Sys")
        self.assertEqual(
            [part["type"] for part in messages[1]["content"]],
            ["image_url", "image_url", "text"],
        )
        self.assertEqual(
            messages[1]["content"][0]["image_url"]["url"],
            "data:image/jpeg;base64,aaa",
        )
        self.assertEqual(messages[1]["content"][-1]["text"], "Caption it.")

    def test_no_audio_leaves_the_request_exactly_as_it_was(self) -> None:
        baseline = vision_messages("Sys", ["aaa"], "Caption it.")

        self.assertEqual(vision_messages("Sys", ["aaa"], "Caption it.", audio_wav=None), baseline)
        self.assertEqual(vision_messages("Sys", ["aaa"], "Caption it.", audio_wav=b""), baseline)

    def test_a_timestamp_precedes_every_frame(self) -> None:
        # Spelling and one decimal place are the Qwen3-VL contract.
        messages = vision_messages("Sys", ["aaa", "bbb"], "Caption it.", timestamps=[0.0, 3.26])

        parts = messages[1]["content"]
        self.assertEqual(
            [part["type"] for part in parts],
            ["text", "image_url", "text", "image_url", "text"],
        )
        self.assertEqual(parts[0]["text"], "<0.0 seconds>")
        self.assertEqual(parts[2]["text"], "<3.3 seconds>")
        self.assertEqual(parts[-1]["text"], "Caption it.")

    def test_no_timestamps_leaves_the_request_exactly_as_it_was(self) -> None:
        baseline = vision_messages("Sys", ["aaa"], "Caption it.")

        self.assertEqual(vision_messages("Sys", ["aaa"], "Caption it.", timestamps=None), baseline)
        self.assertEqual(vision_messages("Sys", ["aaa"], "Caption it.", timestamps=[]), baseline)

    def test_a_timestamp_per_frame_mismatch_labels_nothing(self) -> None:
        # Half-labelled frames would mislabel every frame.
        baseline = vision_messages("Sys", ["aaa", "bbb"], "Caption it.")

        self.assertEqual(
            vision_messages("Sys", ["aaa", "bbb"], "Caption it.", timestamps=[0.0]),
            baseline,
        )

    def test_timestamps_and_audio_coexist(self) -> None:
        messages = vision_messages(
            "Sys",
            ["aaa"],
            "Caption it.",
            timestamps=[1.5],
            audio_wav=b"wav bytes",
        )

        self.assertEqual(
            [part["type"] for part in messages[1]["content"]],
            ["text", "image_url", "input_audio", "text"],
        )

    def test_audio_sits_between_the_frames_and_the_instruction(self) -> None:
        messages = vision_messages("Sys", ["aaa"], "Caption it.", audio_wav=b"wav bytes")

        parts = messages[1]["content"]
        self.assertEqual([part["type"] for part in parts], ["image_url", "input_audio", "text"])
        self.assertEqual(
            parts[1],
            {
                "type": "input_audio",
                "input_audio": {
                    "data": base64.b64encode(b"wav bytes").decode("utf-8"),
                    "format": "wav",
                },
            },
        )


class LoadMediaImagesTests(unittest.TestCase):
    """``status`` is the job counter, so its value is the contract."""

    def test_a_still_loads_as_one_frame(self) -> None:
        with TempMediaFolder() as root:
            frames = load_media_images(
                write_media(root, "photo.png"), settings=resolve_env_settings()
            )
            assert isinstance(frames, MediaFrames)
            self.assertEqual(len(frames.images), 1)
            # One frame has no timeline, so the request stays unlabelled.
            self.assertIsNone(frames.timestamps)

    def test_an_unreadable_still_reports_read_error_with_a_message(self) -> None:
        # A read_error without a message says nothing.
        with TempMediaFolder() as root:
            broken = root / "broken.png"
            broken.write_bytes(b"not an image")

            error = load_media_images(broken, settings=resolve_env_settings())
            assert isinstance(error, MediaLoadError)
            self.assertEqual(error.status, READ_ERROR)
            self.assertTrue(error.message)

    def test_a_gif_loads_as_its_opening_frame_alone(self) -> None:
        with TempMediaFolder() as root:
            frames = load_media_images(
                write_gif(root, "loop.gif", frames=8), settings=resolve_env_settings()
            )
            assert isinstance(frames, MediaFrames)
            self.assertEqual(len(frames.images), 1)
            self.assertIsNone(frames.timestamps)

    def test_a_gif_loads_without_opencv(self) -> None:
        # cv2 reports zero frames for many GIFs.
        def explode(_path: str) -> None:
            raise AssertionError("OpenCV must not be used to read a GIF")

        fake_cv2 = type("cv2", (), {"VideoCapture": staticmethod(explode)})

        with TempMediaFolder() as root:
            media = write_gif(root, "loop.gif", frames=8)

            with patch.dict("sys.modules", {"cv2": fake_cv2}):
                frames = load_media_images(media, settings=resolve_env_settings())
        assert isinstance(frames, MediaFrames)
        self.assertEqual(len(frames.images), 1)

    def test_an_unreadable_gif_reports_read_error(self) -> None:
        # GIFs take the still path, not the frame extractor.
        with TempMediaFolder() as root:
            broken = root / "broken.gif"
            broken.write_bytes(b"not a gif")

            error = load_media_images(broken, settings=resolve_env_settings())
            assert isinstance(error, MediaLoadError)
            self.assertEqual(error.status, READ_ERROR)
            self.assertTrue(error.message)

    def test_undecodable_motion_reports_frame_error_without_a_message(self) -> None:
        with TempMediaFolder() as root:
            broken = root / "broken.mp4"
            broken.write_bytes(b"not a video")

            error = load_media_images(broken, settings=resolve_env_settings())
            assert isinstance(error, MediaLoadError)
            self.assertEqual(error.status, FRAME_ERROR)
            self.assertIsNone(error.message)


class ExtractVideoKeyframesTests(unittest.TestCase):
    def test_extract_video_keyframes_returns_none_for_minimal_mp4(self) -> None:
        try:
            import cv2  # noqa: F401
        except ImportError:
            self.skipTest("opencv-python-headless is not installed")

        with TempMediaFolder() as root:
            video = write_mp4_video(root, "clip.mp4")
            extracted = extract_video_keyframes(video, settings=resolve_env_settings())

        self.assertIsNone(extracted)

    def test_extract_video_keyframes_releases_a_capture_that_never_opened(self) -> None:
        # An unreleased capture locks the .mp4 on Windows.
        released: list[bool] = []

        class FakeCapture:
            def isOpened(self) -> bool:
                return False

            def release(self) -> None:
                released.append(True)

        fake_cv2 = type("cv2", (), {"VideoCapture": staticmethod(lambda _path: FakeCapture())})

        with TempMediaFolder() as root:
            video = write_mp4_video(root, "clip.mp4")
            with patch.dict("sys.modules", {"cv2": fake_cv2}):
                extracted = extract_video_keyframes(video, settings=resolve_env_settings())

        self.assertIsNone(extracted)
        self.assertEqual(released, [True])


# The real cv2 values.
FAKE_CAP_PROP_POS_MSEC = 0
FAKE_CAP_PROP_POS_FRAMES = 1
FAKE_CAP_PROP_FPS = 5
FAKE_CAP_PROP_FRAME_COUNT = 7


class FakeCapture:
    """Solid greys, so a frame's index reads back."""

    def __init__(
        self,
        decodable: int,
        reported: int | None = None,
        *,
        fps: float = 0.0,
        width: int = 8,
        height: int = 8,
    ) -> None:
        self.decodable = decodable
        self.reported = decodable if reported is None else reported
        self.fps = fps
        self.width = width
        self.height = height
        self.position = 0
        self.released = False
        self.seeks: list[int] = []

    def isOpened(self) -> bool:
        return True

    def get(self, prop: int) -> float:
        if prop == FAKE_CAP_PROP_FPS:
            return float(self.fps)
        return float(self.reported)

    def set(self, _prop: int, value: float) -> bool:
        self.position = int(value)
        self.seeks.append(self.position)
        return True

    def read(self):
        if self.position >= self.decodable:
            return False, None
        # The shade is the frame index; keep it under 256.
        frame = numpy.full((self.height, self.width, 3), self.position, dtype=numpy.uint8)
        self.position += 1
        return True, frame

    def release(self) -> None:
        self.released = True


def _fake_cv2_for(capture: FakeCapture):
    return type(
        "cv2",
        (),
        {
            "VideoCapture": staticmethod(lambda _path: capture),
            "CAP_PROP_FRAME_COUNT": FAKE_CAP_PROP_FRAME_COUNT,
            "CAP_PROP_POS_FRAMES": FAKE_CAP_PROP_POS_FRAMES,
            "CAP_PROP_FPS": FAKE_CAP_PROP_FPS,
            "CAP_PROP_POS_MSEC": FAKE_CAP_PROP_POS_MSEC,
            "COLOR_BGR2RGB": 4,
            "cvtColor": staticmethod(lambda frame, _code: frame),
        },
    )


def _shades(frames) -> list[int]:
    return [frame.getpixel((0, 0))[0] for frame in frames.images]


def _extract_from(capture: FakeCapture, count: int | None, **options):
    with TempMediaFolder() as root:
        video = write_mp4_video(root, "clip.mp4")
        with patch.dict("sys.modules", {"cv2": _fake_cv2_for(capture)}):
            return extract_video_keyframes(video, count, settings=resolve_env_settings(), **options)


class VariableFrameRateTimestampTests(unittest.TestCase):
    """index / average fps is wrong once the rate varies."""

    def test_labels_are_each_frames_own_time(self) -> None:
        with TempMediaFolder() as root:
            clip = root / "vfr.mp4"
            # Ten frames 0.1 s apart, then ten 0.5 s apart.
            subprocess.run(
                [
                    str(ffmpeg_path()),
                    "-nostdin",
                    "-v",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "testsrc2=size=64x48:rate=10:duration=2",
                    "-vf",
                    "setpts='if(lt(N,10),N/10,1+(N-10)*0.5)/TB'",
                    "-fps_mode",
                    "passthrough",
                    "-c:v",
                    "libx264",
                    "-pix_fmt",
                    "yuv420p",
                    str(clip),
                ],
                check=True,
                capture_output=True,
                timeout=30,
            )

            frames = extract_video_keyframes(clip, count=3, settings=resolve_env_settings())

        assert frames is not None and frames.timestamps is not None
        # Frames 0, 10 and 19.
        for label, expected in zip(frames.timestamps, (0.0, 1.0, 5.5), strict=True):
            self.assertAlmostEqual(label, expected, places=2)


class VideoKeyframeSpanTests(unittest.TestCase):
    """Opening and closing frames both reach the model."""

    def _extract(self, capture: FakeCapture, count: int | None = VIDEO_KEYFRAME_COUNT):
        """Production passes ``None``."""
        return _extract_from(capture, count)

    def test_spans_the_whole_clip(self) -> None:
        frames = self._extract(FakeCapture(decodable=120))

        assert frames is not None
        shades = _shades(frames)
        self.assertEqual(len(shades), VIDEO_KEYFRAME_COUNT)
        self.assertEqual(shades[0], 0)
        self.assertEqual(shades[-1], 119)
        self.assertEqual(shades, sorted(shades))

    def test_reaches_the_last_frame_when_the_reported_count_overshoots(self) -> None:
        # Seeking to the reported end fails.
        frames = self._extract(FakeCapture(decodable=100, reported=112))

        assert frames is not None
        self.assertEqual(_shades(frames)[-1], 99)

    def test_gives_up_on_a_tail_that_is_broken_rather_than_mis_measured(self) -> None:
        capture = FakeCapture(decodable=40, reported=400)
        frames = self._extract(capture)

        assert frames is not None
        # No closing frame within the walk.
        self.assertLessEqual(len(capture.seeks), VIDEO_KEYFRAME_COUNT + TAIL_SEEK_LIMIT)

    def test_reaches_the_last_frame_when_the_container_reports_no_count(self) -> None:
        # Reported 0 cannot be seeked.
        frames = self._extract(FakeCapture(decodable=250, reported=0))

        assert frames is not None
        shades = _shades(frames)
        self.assertEqual(shades[0], 0)
        self.assertEqual(shades[-1], 249)
        self.assertEqual(shades, sorted(shades))
        self.assertLessEqual(len(shades), VIDEO_KEYFRAME_COUNT)

    def test_a_short_clip_yields_each_frame_once(self) -> None:
        # Padding would make the keyframe sentence claim twelve.
        frames = self._extract(FakeCapture(decodable=5))

        assert frames is not None
        self.assertEqual(_shades(frames), [0, 1, 2, 3, 4])

    def test_a_single_frame_clip_is_not_repeated(self) -> None:
        frames = self._extract(FakeCapture(decodable=1))

        assert frames is not None
        self.assertEqual(_shades(frames), [0])

    def test_an_undecodable_capture_reports_nothing(self) -> None:
        self.assertIsNone(self._extract(FakeCapture(decodable=0, reported=30)))
        self.assertIsNone(self._extract(FakeCapture(decodable=0, reported=0)))


class AdaptiveKeyframeCountTests(unittest.TestCase):
    def _extract(self, capture: FakeCapture, count: int | None = None, **options):
        return _extract_from(capture, count, **options)

    def test_a_long_clip_is_sampled_by_its_length(self) -> None:
        frames = self._extract(FakeCapture(decodable=240, fps=30))

        assert frames is not None
        shades = _shades(frames)
        # Two a second plus both endpoints.
        self.assertEqual(len(shades), 18)
        self.assertEqual(shades[0], 0)
        self.assertEqual(shades[-1], 239)
        self.assertEqual(shades, sorted(shades))
        timestamps = frames.timestamps
        assert timestamps is not None
        self.assertEqual(len(timestamps), len(frames.images))
        self.assertEqual(timestamps[0], 0.0)
        self.assertAlmostEqual(timestamps[-1], 239 / 30)
        self.assertEqual(timestamps, sorted(timestamps))

    def test_a_short_clip_is_not_sampled_more_thinly_than_the_floor(self) -> None:
        # The floor keeps a brief clip at eight.
        frames = self._extract(FakeCapture(decodable=120, fps=60))

        assert frames is not None
        self.assertEqual(len(frames.images), VIDEO_KEYFRAME_COUNT)

    def test_a_long_clip_is_sampled_only_over_its_opening_span(self) -> None:
        # 50 seconds at 5 fps; frames 0 to 74 are the opening 15.
        frames = self._extract(FakeCapture(decodable=250, fps=5))

        assert frames is not None
        shades = _shades(frames)
        self.assertEqual(len(shades), 2 * int(VIDEO_MAX_SECONDS) + 2)
        self.assertEqual(shades[0], 0)
        self.assertEqual(shades[-1], 74)
        self.assertEqual(len(set(shades)), len(shades))
        assert frames.timestamps is not None
        self.assertAlmostEqual(frames.timestamps[-1], 74 / 5)

    def test_a_streamed_long_clip_stops_reading_at_its_opening_span(self) -> None:
        capture = FakeCapture(decodable=250, reported=0, fps=5)
        frames = self._extract(capture)

        assert frames is not None
        self.assertEqual(_shades(frames)[-1], 74)
        self.assertEqual(capture.position, 75)

    def test_an_unlimited_span_samples_the_whole_clip(self) -> None:
        frames = self._extract(FakeCapture(decodable=250, fps=5), count=3, max_seconds=None)

        assert frames is not None
        self.assertEqual(_shades(frames), [0, 124, 249])

    def test_a_raised_rate_stops_at_the_cap_and_still_ends_on_the_spans_last_frame(self) -> None:
        # 62 frames; the closing one must survive the clamp.
        with patch.dict(os.environ, {"VIDEO_KEYFRAMES_PER_SECOND": "4"}):
            frames = self._extract(FakeCapture(decodable=250, fps=5))

        assert frames is not None
        shades = _shades(frames)
        self.assertEqual(len(shades), SETTING_DEFAULTS.video_max_keyframes)
        self.assertEqual(shades[0], 0)
        self.assertEqual(shades[-1], 74)
        self.assertEqual(len(set(shades)), len(shades))

    def test_a_named_count_is_never_overridden(self) -> None:
        frames = self._extract(FakeCapture(decodable=250, fps=5), count=VIDEO_KEYFRAME_COUNT)

        assert frames is not None
        self.assertEqual(len(frames.images), VIDEO_KEYFRAME_COUNT)

    def test_a_frame_rate_that_cannot_be_trusted_falls_back_to_the_fixed_count(self) -> None:
        # 90000 is an MPEG timescale reported as fps.
        for fps in (0.0, -30.0, float("nan"), 90_000.0):
            with self.subTest(fps=fps):
                frames = self._extract(FakeCapture(decodable=240, fps=fps))

                assert frames is not None
                self.assertEqual(len(frames.images), VIDEO_KEYFRAME_COUNT)
                self.assertIsNone(frames.timestamps)

    def test_a_derived_count_still_gives_up_on_a_broken_tail(self) -> None:
        # The span ends at frame 149, well past the last decodable one.
        capture = FakeCapture(decodable=40, reported=400, fps=10)
        frames = self._extract(capture)

        assert frames is not None
        self.assertLessEqual(
            len(capture.seeks), SETTING_DEFAULTS.video_max_keyframes + TAIL_SEEK_LIMIT
        )

    def test_a_clip_that_reports_no_frame_count_keeps_the_fixed_count(self) -> None:
        # Streamed decode stays on the smaller budget and skips timestamps.
        frames = self._extract(FakeCapture(decodable=250, reported=0, fps=30))

        assert frames is not None
        self.assertLessEqual(len(frames.images), VIDEO_KEYFRAME_COUNT)
        self.assertIsNone(frames.timestamps)

    def test_frames_come_back_within_the_multi_frame_pixel_budget(self) -> None:
        # Frames are held for the whole model call, so they are capped as read.
        frames = self._extract(FakeCapture(decodable=3, width=1200, height=1200))

        assert frames is not None
        for frame in frames.images:
            self.assertLessEqual(
                frame.width * frame.height, SETTING_DEFAULTS.video_frame_max_pixels
            )
        # A solid frame survives the resize.
        self.assertEqual(_shades(frames), [0, 1, 2])

    def test_a_configured_pixel_budget_reaches_the_decoded_frames(self) -> None:
        # Bound at import, frames come out at the default size.
        budget = SETTING_DEFAULTS.video_frame_max_pixels * 2
        with patch.dict(os.environ, {"VIDEO_FRAME_MAX_PIXELS": str(budget)}):
            frames = self._extract(FakeCapture(decodable=3, width=4000, height=4000))

        assert frames is not None
        for frame in frames.images:
            self.assertLessEqual(frame.width * frame.height, budget)
            self.assertGreater(frame.width * frame.height, SETTING_DEFAULTS.video_frame_max_pixels)

    def test_a_budget_under_the_resize_floor_cannot_shrink_a_frame(self) -> None:
        # Below the floor the knob buys nothing.
        with patch.dict(os.environ, {"VIDEO_FRAME_MAX_PIXELS": "125000"}):
            frames = self._extract(FakeCapture(decodable=1, width=1920, height=1080))

        assert frames is not None
        frame = frames.images[0]
        self.assertEqual(frame.size, (896, QWEN_MIN_SIDE_PX))

    def test_a_seven_second_clip_keeps_the_full_frame_budget(self) -> None:
        frames = self._extract(FakeCapture(decodable=210, fps=30, width=1200, height=1200))

        assert frames is not None
        self.assertEqual(len(frames.images), 16)
        for frame in frames.images:
            pixels = frame.width * frame.height
            self.assertLessEqual(pixels, SETTING_DEFAULTS.video_frame_max_pixels)
            self.assertGreater(pixels, SETTING_DEFAULTS.video_frame_min_pixels)

    def test_a_long_clip_shrinks_frames_to_the_resize_floor(self) -> None:
        frames = self._extract(FakeCapture(decodable=100, fps=5, width=1200, height=1200))

        assert frames is not None
        self.assertEqual(len(frames.images), 2 * int(VIDEO_MAX_SECONDS) + 2)
        for frame in frames.images:
            self.assertLessEqual(
                frame.width * frame.height, SETTING_DEFAULTS.video_frame_min_pixels
            )
            self.assertGreaterEqual(min(frame.size), QWEN_MIN_SIDE_PX)


if __name__ == "__main__":
    unittest.main()
