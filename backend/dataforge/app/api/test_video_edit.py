from __future__ import annotations

import threading
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.parse import quote

from dataforge.app.api._test_client import client
from dataforge.assets import edit_state as edit_sidecars
from dataforge.assets.probe.video import SourceProbe
from dataforge.modules.editing.wire import VideoEditSpec
from dataforge.platform.ffmpeg.run import FfmpegCancelled
from testing_fixtures import (
    TempMediaFolder,
    get_test_context,
    write_edit_backup,
    write_edit_spec,
    write_gif,
    write_media,
    write_mp4_video,
)

EDIT_URL = "/api/media/video-edit"


def edit_url(media: Path, suffix: str = "", **params: str) -> str:
    query = "&".join(f"{key}={quote(value)}" for key, value in params.items())
    base = f"{EDIT_URL}{suffix}?path={quote(str(media))}"
    return f"{base}&{query}" if query else base


def render_into(command, **_kwargs) -> None:
    Path(command[-1]).write_bytes(b"rendered-bytes")


class VideoEditStateTests(unittest.TestCase):
    def test_an_unedited_video_reports_no_backup_and_no_spec(self) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")

            response = client.get(edit_url(media))

            self.assertEqual(response.status_code, 200)
            payload = response.json()
            self.assertEqual(payload["path"], str(media))
            self.assertFalse(payload["has_backup"])
            self.assertIsNone(payload["spec"])

    def test_an_edited_video_reports_the_spec_it_was_rendered_with(self) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")
            edit_sidecars.backup_path_for(media).write_bytes(b"original")
            write_edit_spec(media, VideoEditSpec(trim_start=1.0, trim_end=4.0))

            payload = client.get(edit_url(media)).json()

            self.assertTrue(payload["has_backup"])
            self.assertEqual(payload["spec"]["trim_start"], 1.0)
            self.assertEqual(payload["spec"]["trim_end"], 4.0)

    def test_the_probed_frame_rate_reaches_the_editor(self) -> None:
        """No browser API reports the rate."""
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")

            with patch(
                "dataforge.app.api.video_edits.probe_source",
                return_value=SourceProbe(frame_rate=25.0),
            ):
                payload = client.get(edit_url(media)).json()

            self.assertEqual(payload["frame_rate"], 25.0)

    def test_an_edited_video_is_probed_through_its_original(self) -> None:
        """The handles use the original's rate."""
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")
            backup = edit_sidecars.backup_path_for(media)
            backup.write_bytes(b"original")

            with patch(
                "dataforge.app.api.video_edits.probe_source", return_value=SourceProbe()
            ) as probe:
                payload = client.get(edit_url(media)).json()

            probe.assert_called_once_with(backup)
            self.assertIsNone(payload["frame_rate"])

    def test_rejects_uneditable_media(self) -> None:
        """Uneditable containers, still images, and GIFs (frame capture) return 400."""
        with TempMediaFolder() as root:
            avi = root / "clip.avi"
            avi.write_bytes(b"\x00" * 16)
            cases = (
                ("avi container", avi),
                ("still image", write_media(root, "sunset.png")),
                ("gif", write_gif(root, "loop.gif")),
            )
            for label, media in cases:
                with self.subTest(label):
                    self.assertEqual(client.get(edit_url(media)).status_code, 400)


class ApplyVideoEditTests(unittest.TestCase):
    def test_a_valid_spec_renders_and_reports_the_new_file(self) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")

            with patch("dataforge.modules.editing.video.run_ffmpeg", side_effect=render_into):
                response = client.post(
                    edit_url(media), json={"trim_start": 1.0, "trim_end": 4.0, "speed": 2.0}
                )

            self.assertEqual(response.status_code, 200)
            payload = response.json()
            self.assertEqual(payload["path"], str(media))
            self.assertTrue(payload["has_backup"])
            self.assertEqual(payload["size"], len(b"rendered-bytes"))
            self.assertEqual(media.read_bytes(), b"rendered-bytes")

    def test_an_edit_that_changes_nothing_is_refused(self) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")

            with patch("dataforge.modules.editing.video.run_ffmpeg") as runner:
                response = client.post(edit_url(media), json={})

            self.assertEqual(response.status_code, 400)
            runner.assert_not_called()

    def test_an_out_of_range_speed_is_rejected_by_the_schema(self) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")

            self.assertEqual(client.post(edit_url(media), json={"speed": 10}).status_code, 422)

    def test_a_missing_ffmpeg_is_a_503(self) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")

            with patch("dataforge.platform.ffmpeg.binary.ffmpeg_path", return_value=None):
                response = client.post(edit_url(media), json={"scale": 0.5})

            self.assertEqual(response.status_code, 503)

    def test_an_ffmpeg_failure_surfaces_its_own_message(self) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")

            with patch(
                "dataforge.modules.editing.video.run_ffmpeg",
                side_effect=RuntimeError("Invalid filter"),
            ):
                response = client.post(edit_url(media), json={"scale": 0.5})

            self.assertEqual(response.status_code, 500)
            self.assertEqual(response.json()["detail"], "Invalid filter")

    def test_a_cancelled_render_answers_409(self) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")

            with patch("dataforge.modules.editing.video.run_ffmpeg", side_effect=FfmpegCancelled):
                response = client.post(edit_url(media), json={"scale": 0.5})

            self.assertEqual(response.status_code, 409)

    def test_a_second_render_of_the_same_file_answers_409(self) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")
            started = threading.Event()
            release = threading.Event()
            second: dict[str, int] = {}

            def blocking_render(command, **kwargs):
                started.set()
                release.wait(timeout=5)
                render_into(command, **kwargs)

            def post_second() -> None:
                started.wait(timeout=5)
                second["status"] = client.post(edit_url(media), json={"speed": 2.0}).status_code
                release.set()

            with patch("dataforge.modules.editing.video.run_ffmpeg", side_effect=blocking_render):
                worker = threading.Thread(target=post_second)
                worker.start()
                first = client.post(edit_url(media), json={"scale": 0.5})
                worker.join(timeout=5)

            self.assertEqual(first.status_code, 200)
            self.assertEqual(second["status"], 409)

    def test_progress_reaches_only_the_tab_that_asked(self) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")
            published: list[tuple[list[str], dict]] = []

            def render_with_progress(command, **kwargs):
                on_progress = kwargs.get("on_progress")
                assert on_progress is not None
                on_progress(1.25)
                render_into(command, **kwargs)

            with patch(
                "dataforge.modules.editing.video.run_ffmpeg", side_effect=render_with_progress
            ):
                from dataforge.app.api._test_client import context

                with patch.object(
                    context.events,
                    "publish_to_tabs",
                    side_effect=lambda tabs, event: published.append((list(tabs), event)),
                ):
                    client.post(
                        edit_url(media, tab="tab-7"),
                        json={"trim_start": 0.0, "trim_end": 4.0, "speed": 2.0},
                    )

            from dataforge.app.wire import RunProgressEvent

            self.assertEqual(len(published), 1)
            tabs, event = published[0]
            RunProgressEvent.model_validate(event)
            self.assertEqual(tabs, ["tab-7"])
            self.assertEqual(event["type"], "run_progress")
            self.assertEqual(event["kind"], "edit")
            self.assertEqual(event["target"], str(media))
            self.assertEqual(event["seconds"], 1.25)
            self.assertEqual(event["duration"], 2.0)

    def test_a_speed_only_edit_still_reports_a_length_to_render_against(self) -> None:
        """Without it an untrimmed retime leaves the bar indeterminate."""
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")
            published: list[dict] = []

            def render_with_progress(command, **kwargs):
                kwargs["on_progress"](1.0)
                render_into(command, **kwargs)

            with patch(
                "dataforge.modules.editing.video.run_ffmpeg", side_effect=render_with_progress
            ):
                with patch(
                    "dataforge.app.api.video_edits.probe_source",
                    return_value=SourceProbe(seconds=10.0),
                ):
                    from dataforge.app.api._test_client import context

                    with patch.object(
                        context.events,
                        "publish_to_tabs",
                        side_effect=lambda tabs, event: published.append(event),
                    ):
                        client.post(edit_url(media, tab="tab-9"), json={"speed": 2.0})

            self.assertEqual(len(published), 1)
            self.assertEqual(published[0]["duration"], 5.0)

    def test_no_tab_means_no_progress_frames(self) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")
            reported: list[object] = []

            def render(command, **kwargs):
                reported.append(kwargs.get("on_progress"))
                render_into(command, **kwargs)

            with patch("dataforge.modules.editing.video.run_ffmpeg", side_effect=render):
                client.post(edit_url(media), json={"scale": 0.5})

            self.assertEqual(reported, [None])


class CancelVideoEditTests(unittest.TestCase):
    def test_cancelling_an_idle_file_is_not_an_error(self) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")

            response = client.post(edit_url(media, "/cancel"))

            self.assertEqual(response.status_code, 204)

    def test_cancelling_stops_the_running_render(self) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")
            started = threading.Event()

            def watch_for_cancel(command, **kwargs):
                should_cancel = kwargs["should_cancel"]
                started.set()
                for _ in range(500):
                    if should_cancel():
                        raise FfmpegCancelled
                    threading.Event().wait(0.01)
                render_into(command, **kwargs)

            def cancel_once_started() -> None:
                started.wait(timeout=5)
                client.post(edit_url(media, "/cancel"))

            with patch("dataforge.modules.editing.video.run_ffmpeg", side_effect=watch_for_cancel):
                worker = threading.Thread(target=cancel_once_started)
                worker.start()
                response = client.post(edit_url(media), json={"scale": 0.5})
                worker.join(timeout=5)

            self.assertEqual(response.status_code, 409)

    def test_cancelling_reaches_a_job_render_claim_on_the_same_file(self) -> None:
        from dataforge.app.api._test_client import context

        claim = context.claims.claim

        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")
            started = threading.Event()
            cancelled: list[bool] = []

            def run_job_render() -> None:
                with claim([media], "render") as held:
                    started.set()
                    for _ in range(500):
                        if held.should_cancel():
                            cancelled.append(True)
                            return
                        threading.Event().wait(0.01)
                    cancelled.append(False)

            worker = threading.Thread(target=run_job_render, daemon=True)
            worker.start()
            self.assertTrue(started.wait(timeout=5))
            response = client.post(edit_url(media, "/cancel"))
            worker.join(timeout=5)

            self.assertEqual(response.status_code, 204)
            self.assertEqual(cancelled, [True])

    def test_pre_start_cancel_returning_empty_result_answers_409(self) -> None:
        from dataforge.app.api._test_client import context
        from dataforge.engine.operation import RunResult

        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")
            with patch.object(
                context.engine,
                "run_and_wait",
                return_value=RunResult(),
            ):
                response = client.post(edit_url(media), json={"scale": 0.5})

            self.assertEqual(response.status_code, 409)
            self.assertEqual(response.json()["detail"], "The edit was cancelled")


class RevertVideoEditTests(unittest.TestCase):
    def test_reverting_restores_the_original(self) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")
            edit_sidecars.backup_path_for(media).write_bytes(b"pristine-original")
            write_edit_spec(media, VideoEditSpec(scale=0.5))

            response = client.post(edit_url(media, "/revert"))

            self.assertEqual(response.status_code, 200)
            self.assertFalse(response.json()["has_backup"])
            self.assertEqual(media.read_bytes(), b"pristine-original")
            self.assertFalse(edit_sidecars.edit_spec_path(media).exists())

    def test_reverting_without_a_backup_is_a_400(self) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")

            response = client.post(edit_url(media, "/revert"))

            self.assertEqual(response.status_code, 400)
            self.assertEqual(response.json()["detail"], edit_sidecars.NO_BACKUP_MESSAGE)


class AutoAdjustVideoTests(unittest.TestCase):
    def test_the_trim_and_crop_of_the_draft_are_read_from_the_original(self) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")
            write_edit_backup(media)
            body = {"trim_start": 1.0, "trim_end": 3.0, "crop": {"width": 0.5}}

            with (
                patch(
                    "dataforge.app.api.video_edits.probe_source",
                    return_value=SourceProbe(seconds=8.0),
                ),
                patch(
                    "dataforge.app.api.video_edits.suggest_video_adjust",
                    side_effect=ValueError("read"),
                ) as read,
            ):
                response = client.post(edit_url(media, "/auto"), json=body)

            self.assertEqual(response.status_code, 400)
            source, masks, crop = read.call_args.args
            self.assertEqual(source, edit_sidecars.backup_path_for(media))
            self.assertEqual(masks, [])
            self.assertEqual(crop.width, 0.5)
            self.assertEqual(
                read.call_args.kwargs,
                {"start": 1.0, "end": 3.0, "duration": 8.0, "pool": get_test_context().compute},
            )

    def test_a_suggestion_comes_back_for_the_sampled_pixels(self) -> None:
        import numpy as np

        from dataforge.modules.editing.color.auto import suggest_adjust

        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")
            dark = np.full((100, 3), 0.1)
            dark[::2] = 0.3

            with (
                patch(
                    "dataforge.app.api.video_edits.probe_source",
                    return_value=SourceProbe(seconds=4.0),
                ),
                patch(
                    "dataforge.app.api.video_edits.suggest_video_adjust",
                    return_value=suggest_adjust(dark, np.ones(100)),
                ),
            ):
                response = client.post(edit_url(media, "/auto"), json={})

            self.assertEqual(response.status_code, 200)
            self.assertGreater(response.json()["suggestion"]["exposure"], 0)


class VideoAudioEditApiTests(unittest.TestCase):
    def test_state_reports_original_has_audio_even_after_live_video_is_muted(self) -> None:
        import subprocess

        from dataforge.platform.ffmpeg.binary import ffmpeg_path

        executable = ffmpeg_path()
        if executable is None:
            self.skipTest("ffmpeg is not available")

        with TempMediaFolder() as root:
            silent = write_mp4_video(root, "silent.mp4")
            sounding = root / "sounding.mp4"
            subprocess.run(
                [
                    executable,
                    "-v",
                    "error",
                    "-y",
                    "-f",
                    "lavfi",
                    "-i",
                    "color=c=black:s=64x64:r=24:d=1",
                    "-f",
                    "lavfi",
                    "-i",
                    "sine=frequency=440:sample_rate=48000:duration=1",
                    "-c:v",
                    "libx264",
                    "-pix_fmt",
                    "yuv420p",
                    "-c:a",
                    "aac",
                    str(sounding),
                ],
                check=True,
                capture_output=True,
            )

            self.assertFalse(client.get(edit_url(silent)).json()["has_audio"])
            self.assertTrue(client.get(edit_url(sounding)).json()["has_audio"])

            muted = client.post(edit_url(sounding), json={"volume": 0.0})
            self.assertEqual(muted.status_code, 200, muted.text)

            # Live file is now silent, but edit state inspects the untouched `.bak` original.
            self.assertFalse(
                client.get(f"/api/media/audio-info?path={quote(str(sounding))}").json()["has_audio"]
            )
            reopened = client.get(edit_url(sounding)).json()
            self.assertTrue(reopened["has_backup"])
            self.assertTrue(reopened["has_audio"])
            self.assertEqual(reopened["spec"]["volume"], 0.0)

    def test_video_loudness_endpoint_measures_audio_and_returns_none_when_muted(self) -> None:
        import subprocess

        from dataforge.platform.ffmpeg.binary import ffmpeg_path

        executable = ffmpeg_path()
        if executable is None:
            self.skipTest("ffmpeg is not available")

        with TempMediaFolder() as root:
            sounding = root / "sounding.mp4"
            subprocess.run(
                [
                    executable,
                    "-v",
                    "error",
                    "-y",
                    "-f",
                    "lavfi",
                    "-i",
                    "color=c=black:s=64x64:r=24:d=1.5",
                    "-f",
                    "lavfi",
                    "-i",
                    "sine=frequency=440:sample_rate=48000:duration=1.5",
                    "-c:v",
                    "libx264",
                    "-pix_fmt",
                    "yuv420p",
                    "-c:a",
                    "aac",
                    str(sounding),
                ],
                check=True,
                capture_output=True,
            )

            plain = client.post(edit_url(sounding, "/loudness"), json={})
            self.assertEqual(plain.status_code, 200, plain.text)
            self.assertIsNotNone(plain.json()["integrated_lufs"])

            muted = client.post(edit_url(sounding, "/loudness"), json={"volume": 0.0})
            self.assertEqual(muted.status_code, 200, muted.text)
            self.assertIsNone(muted.json()["integrated_lufs"])


if __name__ == "__main__":
    unittest.main()
