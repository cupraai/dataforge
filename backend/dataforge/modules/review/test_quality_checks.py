from __future__ import annotations

import io
import struct
import unittest
from pathlib import Path

import numpy as np
from PIL import Image, ImageCms

from dataforge.modules.review.constants import QUALITY_CHECK_LABELS
from dataforge.modules.review.quality_checks import (
    FrameRhythm,
    QualityTarget,
    check_image_file,
    check_video_parts,
    jpeg_quality,
)
from dataforge.modules.review.quality_video import (
    OpenCvClip,
    Timeline,
    VideoProbe,
    parse_video_probe,
)
from testing_fixtures import TempMediaFolder

TARGET = QualityTarget(
    resolution=1024, video_resolution=512, fps=24, min_seconds=1.0, max_seconds=10.0
)


def textured(width: int = 1024, height: int = 1024, *, seed: int = 1) -> np.ndarray:
    """Sharp edges over smooth gradients with a little sensor-like grain, like a clean photo."""
    rng = np.random.default_rng(seed)
    ys, xs = np.mgrid[0:height, 0:width]
    pixels = np.stack(
        [
            xs / width * 200 + 30,
            ys / height * 180 + 40,
            (xs + ys) / (width + height) * 160 + 50,
        ],
        axis=-1,
    )
    for _ in range(500):
        w = int(rng.integers(width // 40, width // 6))
        h = int(rng.integers(height // 40, height // 6))
        x, y = int(rng.integers(-w // 2, width)), int(rng.integers(-h // 2, height))
        pixels[max(y, 0) : y + h, max(x, 0) : x + w] = rng.integers(10, 245, 3)
    pixels += rng.normal(0, 1.2, pixels.shape)
    return pixels.clip(0, 255).astype(np.uint8)


def checks(path: Path) -> dict[str, str]:
    return {finding.check: finding.severity for finding in check_image_file(path, TARGET)}


def saved(root: Path, name: str, image: Image.Image, **options: object) -> Path:
    path = root / name
    image.save(path, **options)
    return path


def swapped_primaries_profile() -> bytes:
    """sRGB with its red and green colorants swapped: a valid profile that is not sRGB."""
    data = bytearray(ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes())
    (count,) = struct.unpack_from(">I", data, 128)
    entries = {}
    for index in range(count):
        offset = 132 + index * 12
        entries[bytes(data[offset : offset + 4])] = offset
    red, green = entries[b"rXYZ"], entries[b"gXYZ"]
    data[red + 4 : red + 12], data[green + 4 : green + 12] = (
        data[green + 4 : green + 12],
        data[red + 4 : red + 12],
    )
    return bytes(data)


class ImageCheckTests(unittest.TestCase):
    def test_a_clean_picture_has_no_findings(self) -> None:
        with TempMediaFolder() as root:
            picture = Image.fromarray(textured())
            self.assertEqual(checks(saved(root, "clean.png", picture)), {})
            self.assertEqual(checks(saved(root, "clean.jpg", picture, quality=92)), {})

    def test_an_upscale_reads_soft_with_its_real_detail(self) -> None:
        with TempMediaFolder() as root:
            small = Image.fromarray(textured()).resize((256, 256), Image.Resampling.LANCZOS)
            path = saved(root, "up.png", small.resize((1024, 1024), Image.Resampling.BICUBIC))

            [finding] = check_image_file(path, TARGET)

            self.assertEqual((finding.check, finding.severity), ("soft", "error"))
            self.assertRegex(finding.message, r"detail holds up to about \d+ px, not 1024 px")

    def test_a_small_file_trains_at_its_own_size(self) -> None:
        with TempMediaFolder() as root:
            small = saved(root, "small.png", Image.fromarray(textured(400, 400)))
            near = saved(root, "near.png", Image.fromarray(textured(760, 760)))

            [finding] = check_image_file(small, TARGET)
            self.assertEqual((finding.check, finding.severity), ("low_resolution", "error"))
            self.assertIn("400 \N{MULTIPLICATION SIGN} 400", finding.message)
            self.assertEqual(checks(near), {"low_resolution": "warning"})

    def test_a_very_wide_file_is_flagged(self) -> None:
        with TempMediaFolder() as root:
            path = saved(root, "wide.png", Image.fromarray(textured(3200, 800)))
            self.assertEqual(checks(path), {"extreme_aspect": "warning"})

    def test_grain_is_flagged(self) -> None:
        with TempMediaFolder() as root:
            grain = np.random.default_rng(2).normal(0, 9, (1024, 1024, 3))
            noisy = (textured() + grain).clip(0, 255).astype(np.uint8)
            self.assertEqual(
                checks(saved(root, "noisy.png", Image.fromarray(noisy))), {"noise": "warning"}
            )

    def test_heavy_jpeg_compression_names_the_quality(self) -> None:
        with TempMediaFolder() as root:
            path = saved(root, "blocky.jpg", Image.fromarray(textured()), quality=15)

            [finding] = check_image_file(path, TARGET)

            self.assertEqual((finding.check, finding.severity), ("compression", "error"))
            self.assertRegex(finding.message, r"JPEG quality about 1\d\b")

    def test_jpeg_quality_reads_the_encoder_setting(self) -> None:
        for quality in (40, 75, 95):
            buffer = io.BytesIO()
            Image.fromarray(textured(64, 64)).save(buffer, format="JPEG", quality=quality)
            with Image.open(buffer) as image:
                estimate = jpeg_quality(image)
            assert estimate is not None
            self.assertLessEqual(abs(estimate - quality), 2, quality)

    def test_missing_levels_read_as_banding(self) -> None:
        with TempMediaFolder() as root:
            stepped = (textured() // 26 * 26).astype(np.uint8)
            self.assertEqual(
                checks(saved(root, "steps.png", Image.fromarray(stepped))),
                {"posterized": "warning"},
            )

    def test_a_small_palette_is_flagged_once(self) -> None:
        with TempMediaFolder() as root:
            path = saved(root, "palette.png", Image.fromarray(textured()).quantize(16))

            [finding] = check_image_file(path, TARGET)

            self.assertEqual(finding.check, "palette")
            self.assertIn("Only 16 colors", finding.message)

    def test_uniform_bars_are_flagged(self) -> None:
        with TempMediaFolder() as root:
            barred = textured()
            barred[:110] = 0
            barred[-110:] = 0
            path = saved(root, "bars.png", Image.fromarray(barred))

            [finding] = check_image_file(path, TARGET)

            self.assertEqual(finding.check, "borders")
            self.assertIn("top and bottom", finding.message)

    def test_a_dark_file_is_not_also_low_contrast(self) -> None:
        with TempMediaFolder() as root:
            dark = (textured() * 0.12).astype(np.uint8)
            self.assertEqual(
                checks(saved(root, "dark.png", Image.fromarray(dark))), {"dark": "warning"}
            )

    def test_greyscale_is_monochrome_not_a_palette(self) -> None:
        with TempMediaFolder() as root:
            grey = Image.fromarray(textured()).convert("L")
            self.assertEqual(checks(saved(root, "grey.png", grey)), {"monochrome": "warning"})

    def test_transparency_names_what_it_trains_as(self) -> None:
        with TempMediaFolder() as root:
            pixels = np.dstack([textured(), np.full((1024, 1024), 255, np.uint8)])
            pixels[:, :400] = 0
            path = saved(root, "cutout.png", Image.fromarray(pixels, "RGBA"))

            findings = {finding.check: finding for finding in check_image_file(path, TARGET)}

            self.assertIn("train as black", findings["transparency"].message)
            self.assertNotIn("posterized", findings)

    def test_cmyk_is_flagged(self) -> None:
        with TempMediaFolder() as root:
            path = saved(root, "print.jpg", Image.fromarray(textured()).convert("CMYK"), quality=92)
            self.assertEqual(checks(path), {"cmyk": "warning"})

    def test_only_a_profile_that_is_not_srgb_is_flagged(self) -> None:
        with TempMediaFolder() as root:
            picture = Image.fromarray(textured())
            srgb = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
            plain = saved(root, "srgb.png", picture, icc_profile=srgb)
            odd = saved(root, "odd.png", picture, icc_profile=swapped_primaries_profile())

            self.assertEqual(checks(plain), {})
            self.assertEqual(checks(odd), {"color_profile": "warning"})

    def test_only_an_animated_webp_points_to_the_mp4_conversion(self) -> None:
        with TempMediaFolder() as root:
            first = Image.fromarray(textured())
            for name in ("loop.webp", "loop.png"):
                first.save(root / name, save_all=True, append_images=[first.rotate(90)])

            def animated(path: Path) -> str:
                [finding] = [f for f in check_image_file(path, TARGET) if f.check == "animated"]
                self.assertEqual(finding.severity, "warning")
                return finding.message

            self.assertIn("Convert it to MP4", animated(root / "loop.webp"))
            self.assertNotIn("MP4", animated(root / "loop.png"))

    def test_files_ai_toolkit_skips(self) -> None:
        with TempMediaFolder() as root:
            picture = Image.fromarray(textured(64, 64))
            bitmap = saved(root, "scan.bmp", picture)
            gif = saved(root, "loop.gif", picture)
            hidden = saved(root, ".hidden.png", picture)

            self.assertEqual(checks(bitmap), {"trainer_skips": "error"})
            self.assertEqual(checks(hidden), {"trainer_skips": "error"})
            [gif_finding] = check_image_file(gif, TARGET)
            self.assertIn("Convert it to MP4", gif_finding.message)

    def test_damaged_files_are_errors_without_paths(self) -> None:
        with TempMediaFolder() as root:
            whole = saved(root, "whole.jpg", Image.fromarray(textured()), quality=92)
            cut = root / "cut.jpg"
            cut.write_bytes(whole.read_bytes()[: whole.stat().st_size // 2])
            junk = root / "junk.png"
            junk.write_bytes(b"not an image")

            self.assertEqual(checks(cut), {"truncated": "error"})
            [unreadable] = check_image_file(junk, TARGET)
            self.assertEqual(unreadable.check, "unreadable")
            self.assertNotIn(str(root), unreadable.message)

    def test_errors_come_first(self) -> None:
        with TempMediaFolder() as root:
            path = saved(root, "strip.png", Image.fromarray(textured(2000, 120)))

            severities = [finding.severity for finding in check_image_file(path, TARGET)]

            self.assertEqual(severities, sorted(severities, key=lambda value: value != "error"))
            self.assertEqual(severities[0], "error")


def clip(
    *,
    fps: float = 24.0,
    seconds: float = 4.0,
    size: tuple[int, int] = (768, 512),
    frames: list[np.ndarray] | None = None,
) -> OpenCvClip:
    width, height = size
    return OpenCvClip(width, height, fps, round(fps * seconds), True, frames or [])


def timeline(
    change: list[float], brightness: list[float] | None = None, cuts: list[int] | None = None
) -> Timeline:
    return Timeline(
        frame_rate=24.0,
        brightness=brightness or [0.5] * (len(change) + 1),
        change=change,
        cuts=cuts or [],
    )


def video_checks(**parts: object) -> dict[str, str]:
    found = check_video_parts(
        Path(str(parts.pop("name", "clip.mp4"))),
        TARGET,
        parts.pop("probe", VideoProbe()),  # type: ignore[arg-type]
        parts.pop("clip", clip()),  # type: ignore[arg-type]
        parts.pop("timeline", None),  # type: ignore[arg-type]
        parts.pop("rhythm", None),  # type: ignore[arg-type]
    )
    return {finding.check: finding.severity for finding in found}


MOVING = [2.0, 2.5, 1.5] * 32


class VideoCheckTests(unittest.TestCase):
    def test_a_clean_clip_has_no_findings(self) -> None:
        frames = [textured(768, 512, seed=seed) for seed in range(4)]
        starts = [index / 24 for index in range(96)]
        self.assertEqual(
            video_checks(
                clip=clip(frames=frames), timeline=timeline(MOVING), rhythm=FrameRhythm(starts)
            ),
            {},
        )

    def test_opencv_must_read_the_rate_and_length(self) -> None:
        self.assertEqual(video_checks(clip=None), {"unreadable": "error"})
        self.assertEqual(video_checks(clip=clip(fps=0)), {"unreadable": "error"})

    def test_a_cut_is_an_error_with_its_time(self) -> None:
        found = check_video_parts(
            Path("clip.mp4"), TARGET, VideoProbe(), clip(), timeline(MOVING, cuts=[36]), None
        )
        self.assertEqual(found[0].check, "scene_cut")
        self.assertIn("1.5 s", found[0].message)

    def test_motion_problems(self) -> None:
        self.assertEqual(video_checks(timeline=timeline([0.0] * 95)), {"static": "warning"})
        frozen = MOVING[:72] + [0.0] * 24
        self.assertEqual(video_checks(timeline=timeline(frozen)), {"frozen": "warning"})
        doubled = [2.0, 0.0] * 48
        self.assertEqual(video_checks(timeline=timeline(doubled)), {"repeated_frames": "warning"})

    def test_a_fade_from_black(self) -> None:
        ramp = [index / 24 * 0.5 for index in range(24)] + [0.5] * 73
        found = check_video_parts(
            Path("clip.mp4"), TARGET, VideoProbe(), clip(), timeline(MOVING, ramp), None
        )
        self.assertEqual([finding.check for finding in found], ["fade"])
        self.assertIn("Fades in from black", found[0].message)

    def test_flicker(self) -> None:
        brightness = [0.5 + (0.02 if index % 2 else -0.02) for index in range(97)]
        self.assertEqual(
            video_checks(timeline=timeline(MOVING, brightness)), {"flicker": "warning"}
        )

    def test_uneven_frame_times_read_as_variable(self) -> None:
        starts = [index / 24 for index in range(96) if index % 7 != 3]
        self.assertEqual(
            video_checks(clip=clip(fps=24), rhythm=FrameRhythm(starts)),
            {"variable_frame_rate": "warning"},
        )

    def test_rate_and_length_against_the_target(self) -> None:
        self.assertEqual(video_checks(clip=clip(fps=12)), {"low_frame_rate": "warning"})
        self.assertEqual(video_checks(clip=clip(seconds=0.5)), {"too_short": "warning"})
        self.assertEqual(video_checks(clip=clip(seconds=14)), {"too_long": "warning"})
        self.assertEqual(video_checks(clip=clip(size=(240, 160))), {"low_resolution": "error"})

    def test_what_the_probe_reports(self) -> None:
        self.assertEqual(
            video_checks(probe=VideoProbe(transfer="arib-std-b67")), {"hdr": "warning"}
        )
        self.assertEqual(
            video_checks(probe=VideoProbe(field_order="top first")), {"interlaced": "warning"}
        )
        self.assertEqual(
            video_checks(probe=VideoProbe(sample_aspect=(4, 3))), {"anamorphic": "error"}
        )
        self.assertEqual(video_checks(probe=VideoProbe(sample_aspect=(64, 63))), {})
        self.assertEqual(
            video_checks(
                probe=VideoProbe(kbps=40),
                timeline=timeline(MOVING),
                clip=clip(frames=[textured(768, 512)]),
            ),
            {"low_bitrate": "warning"},
        )

    def test_soft_frames(self) -> None:
        small = Image.fromarray(textured(768, 512)).resize((192, 128), Image.Resampling.LANCZOS)
        soft = np.asarray(small.resize((768, 512), Image.Resampling.BICUBIC))
        self.assertEqual(video_checks(clip=clip(frames=[soft] * 3))["soft"], "error")


class ProbeParseTests(unittest.TestCase):
    def test_hdr_interlaced_and_anamorphic_tags(self) -> None:
        summary = (
            "  Duration: 00:00:04.00, start: 0.000000, bitrate: 5200 kb/s\n"
            "  Stream #0:0[0x1](und): Video: hevc (Main 10) (hvc1 / 0x31637668), "
            "yuv420p10le(tv, bt2020nc/bt2020/arib-std-b67, top first), 1440x1080 "
            "[SAR 4:3 DAR 16:9], 5000 kb/s, 25 fps, 25 tbr, 12800 tbn (default)\n"
            "  Stream #0:1[0x2](und): Audio: aac (LC), 48000 Hz, stereo, fltp, 128 kb/s\n"
        )

        probe = parse_video_probe(summary)

        self.assertEqual(probe.codec, "hevc")
        self.assertEqual(probe.pixel_format, "yuv420p10le")
        self.assertEqual((probe.primaries, probe.transfer), ("bt2020", "arib-std-b67"))
        self.assertEqual(probe.field_order, "top first")
        self.assertEqual(probe.sample_aspect, (4, 3))
        self.assertEqual(probe.kbps, 5000)
        self.assertTrue(probe.has_audio)

    def test_a_plain_stream_falls_back_to_the_container_rate(self) -> None:
        summary = (
            "  Duration: 00:00:02.00, start: 0.000000, bitrate: 900 kb/s\n"
            "  Stream #0:0: Video: h264 (High), yuv420p(progressive), 640x360, 24 fps\n"
        )

        probe = parse_video_probe(summary)

        self.assertEqual(
            (probe.transfer, probe.field_order, probe.sample_aspect), (None, None, None)
        )
        self.assertEqual(probe.kbps, 900)
        self.assertFalse(probe.has_audio)

    def test_check_video_parts_handles_bogus_dimensions_and_fps(self) -> None:
        bad_clip = OpenCvClip(width=0, height=0, fps=float("inf"), frame_count=10, decodes=False)
        findings = check_video_parts(Path("clip.mp4"), TARGET, VideoProbe(), bad_clip, None, None)
        self.assertEqual([f.check for f in findings], ["unreadable"])


class LabelTests(unittest.TestCase):
    def test_every_check_has_a_label(self) -> None:
        from typing import get_args

        from dataforge.modules.review.wire import QualityCheck

        self.assertEqual(list(get_args(QualityCheck.__value__)), list(QUALITY_CHECK_LABELS))


if __name__ == "__main__":
    unittest.main()
