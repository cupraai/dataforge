from __future__ import annotations

from testing_fixtures import isolate_test_database

isolate_test_database()

import json
import subprocess
import unittest
from contextlib import nullcontext
from pathlib import Path
from unittest.mock import patch
from urllib.parse import quote

from dataforge.app.api._test_client import client
from dataforge.assets import stat_cache
from dataforge.assets.edit_state import backup_path_for, edit_spec_path
from dataforge.assets.probe.dimensions import MediaInfo
from dataforge.assets.probe.video import SourceProbe
from dataforge.engine.operation import FolderFile, PlanContext, RunContext, Scope
from dataforge.modules.editing.operations.trim_video import (
    TRIM_VIDEO_OPERATION,
    AlreadyTrimmedError,
    plan_trim_video,
    trimmed_spec,
    validate_trim_video_folder,
)
from dataforge.modules.editing.video import read_edit_spec, revert_video_edit
from dataforge.modules.editing.wire import EditCropRect, TrimVideoRunSettings, VideoEditSpec
from dataforge.platform.ffmpeg.binary import ffmpeg_path
from testing_fixtures import (
    TempMediaFolder,
    clear_stat_cache,
    create_test_changes,
    get_test_context,
    reset_job_manager,
    wait_for_job,
    write_edit_backup,
    write_edit_spec,
    write_image,
    write_mp4_video,
)

#: Ten seconds at 24 fps.
PROBE = SourceProbe(frame_rate=24.0, size=(640, 360), seconds=10.0)


def _trim(spec: VideoEditSpec, seconds: float, keep: str = "start", probe=PROBE) -> tuple:
    trimmed = trimmed_spec(spec, probe, seconds, keep)  # type: ignore[arg-type]
    return trimmed.trim_start, trimmed.trim_end


def _run_trim(
    root: Path,
    *,
    max_seconds: float,
    keep: str = "start",
    reset_trim: bool = False,
    ffmpeg: str | None = None,
    changes=None,
) -> dict[str, int]:
    app_ctx = get_test_context()
    run_ctx = RunContext(
        run_id="trim-test",
        changes=changes if changes is not None else app_ctx.changes,
        compute=app_ctx.compute,
        settings=app_ctx.settings.effective(),
        should_cancel=lambda: False,
        on_progress=None,
        slot=lambda _resource: nullcontext(),
        undo_journal=lambda _record: None,
        thinking_recorder=lambda _t: None,
        events=app_ctx.events,
        media_cache=app_ctx.media_cache,
        claims=app_ctx.claims,
        db=app_ctx.db,
        revisions=app_ctx.revisions,
        trash=app_ctx.trash,
    )
    settings = TrimVideoRunSettings(
        max_seconds=max_seconds,
        keep=keep,  # type: ignore[arg-type]
        reset_trim=reset_trim,
    )
    if ffmpeg is not None:
        with patch(
            "dataforge.modules.editing.operations.trim_video.ffmpeg_path", return_value=ffmpeg
        ):
            return TRIM_VIDEO_OPERATION.run(run_ctx, Scope(folder=root), settings, ffmpeg).stats
    resolved = ffmpeg_path()
    return TRIM_VIDEO_OPERATION.run(run_ctx, Scope(folder=root), settings, resolved).stats


class TrimmedSpecTests(unittest.TestCase):
    def test_keeps_the_start(self) -> None:
        self.assertEqual(_trim(VideoEditSpec(), 4.0), (0.0, 4.0))

    def test_keeps_the_middle_on_a_frame_boundary(self) -> None:
        start, end = _trim(VideoEditSpec(), 4.0, "middle")
        self.assertEqual((start * 24, end * 24), (72, 168))

    def test_keeps_the_end(self) -> None:
        self.assertEqual(_trim(VideoEditSpec(), 4.0, "end"), (6.0, 10.0))

    def test_a_length_between_frames_keeps_only_whole_frames(self) -> None:
        start, end = _trim(VideoEditSpec(), 1.03)
        self.assertEqual((start, round(end * 24, 9)), (0.0, 24))

    def test_lengths_land_on_an_ntsc_grid(self) -> None:
        fps = 30000 / 1001
        probe = SourceProbe(frame_rate=fps, seconds=300 / fps)

        start, end = _trim(VideoEditSpec(), 5.0, "middle", probe)

        self.assertEqual(round(start * fps, 9), 75)
        self.assertEqual(round(end * fps, 9), 224)

    def test_the_length_is_measured_after_the_speed(self) -> None:
        self.assertEqual(_trim(VideoEditSpec(speed=2.0), 2.0), (0.0, 4.0))

    def test_a_manual_trim_is_shortened_from_inside(self) -> None:
        spec = VideoEditSpec(trim_start=1.0, trim_end=9.0, crop=EditCropRect(width=0.5))

        self.assertEqual(_trim(spec, 2.0), (1.0, 3.0))
        self.assertEqual(_trim(spec, 2.0, "end"), (7.0, 9.0))
        self.assertEqual(_trim(spec, 2.0, "middle"), (4.0, 6.0))
        self.assertEqual(trimmed_spec(spec, PROBE, 2.0, "start").crop, spec.crop)

    def test_shortening_a_video_clamps_stored_audio_fades(self) -> None:
        spec = VideoEditSpec(fade_in=2.5, fade_out=2.5)
        shortened = trimmed_spec(spec, PROBE, 3.0, "start")
        self.assertAlmostEqual(shortened.fade_in, 2.5, places=6)
        self.assertAlmostEqual(shortened.fade_out, 0.5, places=6)

    def test_a_video_already_short_enough_is_left_alone(self) -> None:
        with self.assertRaises(AlreadyTrimmedError):
            trimmed_spec(VideoEditSpec(), PROBE, 10.0, "start")
        with self.assertRaises(AlreadyTrimmedError):
            trimmed_spec(VideoEditSpec(trim_end=3.0), PROBE, 5.0, "end")

    def test_an_unreadable_rate_or_length_is_an_error(self) -> None:
        with self.assertRaisesRegex(ValueError, "frame rate"):
            trimmed_spec(VideoEditSpec(), SourceProbe(), 2.0, "start")
        with self.assertRaisesRegex(ValueError, "length"):
            trimmed_spec(VideoEditSpec(), SourceProbe(frame_rate=24.0), 2.0, "end")

    def test_a_trimmed_out_point_needs_no_length(self) -> None:
        probe = SourceProbe(frame_rate=24.0)

        self.assertEqual(_trim(VideoEditSpec(trim_end=6.0), 2.0, "end", probe), (4.0, 6.0))


@patch("dataforge.modules.editing.operations.trim_video.probe_source", return_value=PROBE)
class TrimJobTests(unittest.TestCase):
    def setUp(self) -> None:
        self.changes = create_test_changes()

    def test_stores_the_trim_and_renders_with_the_probe(self, probe) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root)
            write_edit_spec(media, VideoEditSpec(scale=0.5))

            with patch("dataforge.modules.editing.operations.spec_batch.apply_video_edit") as apply:
                stats = _run_trim(
                    root, max_seconds=3.0, keep="end", ffmpeg="ffmpeg", changes=self.changes
                )

            self.assertEqual(stats["success"], 1)
            spec = apply.call_args.args[1]
            self.assertEqual((spec.trim_start, spec.trim_end, spec.scale), (7.0, 10.0, 0.5))
            self.assertIs(apply.call_args.kwargs["probe"], probe.return_value)

    def test_images_are_not_listed(self, _probe) -> None:
        with TempMediaFolder() as root:
            write_mp4_video(root)
            write_image(root, "still.png")

            with patch("dataforge.modules.editing.operations.spec_batch.apply_video_edit"):
                stats = _run_trim(root, max_seconds=3.0, ffmpeg="ffmpeg", changes=self.changes)

            self.assertEqual(stats["total"], 1)

    def test_a_short_video_is_counted_unchanged(self, _probe) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root)

            with patch("dataforge.modules.editing.operations.spec_batch.apply_video_edit") as apply:
                stats = _run_trim(root, max_seconds=20.0, ffmpeg="ffmpeg", changes=self.changes)

            self.assertEqual(stats["unchanged"], 1)
            apply.assert_not_called()
            self.assertIsNone(read_edit_spec(media))

    def test_an_unreadable_video_is_a_read_error(self, probe) -> None:
        probe.return_value = SourceProbe()
        with TempMediaFolder() as root:
            write_mp4_video(root)

            stats = _run_trim(root, max_seconds=3.0, ffmpeg="ffmpeg", changes=self.changes)

            self.assertEqual(stats["read_error"], 1)

    def test_reset_clears_the_trim_and_keeps_other_edits_without_probing(self, probe) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root)
            write_edit_backup(media)
            write_edit_spec(media, VideoEditSpec(trim_start=1.0, trim_end=4.0, scale=0.5))

            with patch("dataforge.modules.editing.operations.spec_batch.apply_video_edit") as apply:
                stats = _run_trim(
                    root, max_seconds=3.0, reset_trim=True, ffmpeg="ffmpeg", changes=self.changes
                )

            self.assertEqual(stats["success"], 1)
            spec = apply.call_args.args[1]
            self.assertEqual((spec.trim_start, spec.trim_end, spec.scale), (0.0, None, 0.5))
            probe.assert_not_called()

    def test_clearing_the_only_edit_restores_the_original(self, _probe) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root)
            original = media.read_bytes()
            write_edit_backup(media)
            media.write_bytes(b"rendered")
            write_edit_spec(media, VideoEditSpec(trim_end=4.0))

            with patch("dataforge.modules.editing.operations.spec_batch.apply_video_edit") as apply:
                stats = _run_trim(
                    root, max_seconds=3.0, reset_trim=True, ffmpeg="ffmpeg", changes=self.changes
                )

            self.assertEqual(stats["success"], 1)
            apply.assert_not_called()
            self.assertEqual(media.read_bytes(), original)
            self.assertFalse(edit_spec_path(media).exists())

    def test_reset_leaves_untrimmed_videos_untouched(self, _probe) -> None:
        with TempMediaFolder() as root:
            write_mp4_video(root)

            stats = _run_trim(
                root, max_seconds=3.0, reset_trim=True, ffmpeg="ffmpeg", changes=self.changes
            )

            self.assertEqual(stats["unchanged"], 1)


def _frame_count(executable: str, media: Path) -> int:
    result = subprocess.run(
        [executable, "-nostdin", "-i", str(media), "-map", "0:v:0", "-f", "null", "-"],
        capture_output=True,
        text=True,
        timeout=60,
    ).stderr
    return int(result.rsplit("frame=", 1)[1].split()[0])


class RenderTests(unittest.TestCase):
    def setUp(self) -> None:
        executable = ffmpeg_path()
        if executable is None:
            self.skipTest("ffmpeg is not available")
        self.ffmpeg = executable

    def test_renders_the_kept_frames_and_reverts_to_the_original(self) -> None:
        with TempMediaFolder() as root:
            media = root / "count.mp4"
            subprocess.run(
                [
                    self.ffmpeg,
                    *("-nostdin", "-v", "error", "-f", "lavfi"),
                    *("-i", "testsrc=size=160x90:rate=24:duration=3", "-pix_fmt", "yuv420p"),
                    str(media),
                ],
                check=True,
                timeout=60,
            )
            original = media.read_bytes()

            changes = create_test_changes()
            stats = _run_trim(root, max_seconds=1.0, keep="middle", changes=changes)

            self.assertEqual(stats["success"], 1)
            self.assertEqual(_frame_count(self.ffmpeg, media), 24)
            self.assertEqual(backup_path_for(media).read_bytes(), original)

            revert_video_edit(media, changes=changes)
            self.assertEqual(media.read_bytes(), original)


class ValidationTests(unittest.TestCase):
    def test_a_folder_without_videos_is_refused(self) -> None:
        with TempMediaFolder() as root:
            write_image(root, "still.png")

            with self.assertRaises(ValueError):
                validate_trim_video_folder(root)


class _StubFolderView:
    """In-memory ``FolderView`` for verifying golden plan scenarios."""

    def __init__(self, folder: Path, items: list[FolderFile]) -> None:
        self._folder = folder
        self._items = items

    @property
    def folder(self) -> Path:
        return self._folder

    def files(self, _scope: Scope) -> list[FolderFile]:
        return list(self._items)

    def resolve_paths(self, _requested: list[str] | None) -> list[Path] | None:
        return None

    def duration_of(self, item: FolderFile) -> float | None:
        return item.duration

    def dimensions_of(self, item: FolderFile) -> tuple[int, int] | None:
        if item.width is None or item.height is None:
            return None
        return (item.width, item.height)


class TrimVideoGoldenPlanTests(unittest.TestCase):
    def test_server_plan_matches_every_golden_trim_video_scenario(self) -> None:
        golden_path = Path(__file__).resolve().parents[4] / "testdata" / "golden_job_plans.json"
        golden = json.loads(golden_path.read_text(encoding="utf-8"))
        files_by_key = golden["files"]
        file_sets = golden["file_sets"]
        scenarios = [s for s in golden["scenarios"] if s["job_type"] == "trim_video"]
        self.assertEqual(len(scenarios), 8)

        folder = Path("/dataset")
        for scenario in scenarios:
            with self.subTest(scenario=scenario["id"]):
                raw_items = [files_by_key[key] for key in file_sets[scenario["input"]["file_set"]]]
                folder_files = [
                    FolderFile(
                        name=item["name"],
                        path=folder / item["name"],
                        media_type=item["media_type"],
                        mtime=0.0,
                        mtime_ns=0,
                        size=item["size"],
                        has_backup=item["has_backup"],
                        duration=item["duration"],
                        width=item["width"],
                        height=item["height"],
                    )
                    for item in raw_items
                ]
                raw_settings = scenario["input"]["settings"]
                # Construct directly so out-of-range golden scenarios also exercise plan().
                typed = TrimVideoRunSettings.model_construct(**raw_settings)
                ctx = PlanContext(
                    folder_view=_StubFolderView(folder, folder_files),
                    settings=get_test_context().settings.effective(),
                )
                plan = plan_trim_video(ctx, Scope(folder=folder), typed)
                expected = scenario["expected"]

                expected_problem = (
                    expected["problems"][0]["message"] if expected["problems"] else None
                )
                self.assertEqual(plan.problem, expected_problem)
                self.assertEqual(plan.action_count, expected["action_count"])
                self.assertEqual(plan.makes, expected["makes"])
                self.assertEqual(plan.generates, expected["generates"])
                self.assertEqual(plan.verb, expected["verb"])
                self.assertEqual(plan.note, expected["note"])

                self.assertEqual(
                    [
                        {
                            "key": entry.key,
                            "tone": entry.tone,
                            "label": entry.label,
                            "count": entry.count,
                        }
                        for entry in plan.legend
                    ],
                    expected["legend"],
                )

                legend_by_key = {entry.key: entry for entry in plan.legend}
                ticks = [
                    {
                        "name": entry.name,
                        "tone": legend_by_key[entry.effect].tone,
                        "active": legend_by_key[entry.effect].active,
                        "height": 0.95 if legend_by_key[entry.effect].active else 0.35,
                        "detail": entry.text or legend_by_key[entry.effect].label,
                    }
                    for entry in plan.files
                ]
                self.assertEqual(ticks, expected["ticks"])
                active_files = [
                    entry.name for entry in plan.files if legend_by_key[entry.effect].active
                ]
                self.assertEqual(active_files, expected["active_files"])

    def test_generic_plan_route_refuses_out_of_range_settings_before_planning(self) -> None:
        with TempMediaFolder() as root:
            write_mp4_video(root, "clip.mp4")
            for bad_max in (0.25, 3601):
                with self.subTest(max_seconds=bad_max):
                    resp = client.post(
                        f"/api/operations/trim_video/plan?path={quote(str(root))}",
                        json={"settings": {"max_seconds": bad_max, "keep": "start"}},
                    )
                    self.assertEqual(resp.status_code, 422)

    def test_generic_start_and_catalog_routes_run_trim_video_natively(self) -> None:
        reset_job_manager()
        catalog_resp = client.get("/api/operations/catalog")
        self.assertEqual(catalog_resp.status_code, 200)
        by_id = {entry["id"]: entry for entry in catalog_resp.json()["operations"]}
        self.assertEqual(len(by_id), 19)
        self.assertEqual(by_id["trim_video"]["label"], TRIM_VIDEO_OPERATION.label)
        self.assertEqual(by_id["trim_video"]["undo_kind"], "originals")
        self.assertEqual(by_id["trim_video"]["undo_note"], "Originals are kept")

        with TempMediaFolder() as root:
            media = write_mp4_video(root, "long.mp4", sample_count=300)
            plan_resp = client.post(
                f"/api/operations/trim_video/plan?path={quote(str(root))}",
                json={
                    "paths": [str(media)],
                    "settings": {"max_seconds": 5.0, "keep": "start", "reset_trim": False},
                },
            )
            self.assertEqual(plan_resp.status_code, 200, plan_resp.text)
            self.assertEqual(plan_resp.json()["action_count"], 1)

            with (
                patch(
                    "dataforge.modules.editing.operations.trim_video.probe_source",
                    return_value=PROBE,
                ),
                patch("dataforge.modules.editing.operations.spec_batch.apply_video_edit") as apply,
            ):
                start_resp = client.post(
                    f"/api/operations/trim_video/start?path={quote(str(root))}",
                    json={
                        "paths": [str(media)],
                        "settings": {"max_seconds": 4.0, "keep": "end", "reset_trim": False},
                    },
                )
                self.assertEqual(start_resp.status_code, 200, start_resp.text)
                finished = wait_for_job(start_resp.json()["id"])

            self.assertEqual(finished.status, "completed")
            self.assertEqual(finished.stats["success"], 1)
            apply.assert_called_once()
            remembered = client.get(f"/api/preferences/automation?path={quote(str(root))}").json()[
                "trim_video"
            ]
            self.assertEqual(remembered, {"max_seconds": 4.0, "keep": "end"})


class TrimVideoScalePerformanceTests(unittest.TestCase):
    def test_plan_for_10000_files_reuses_folder_view_and_media_cache(self) -> None:
        clear_stat_cache()
        self.addCleanup(clear_stat_cache)

        with TempMediaFolder() as root:
            resolved_root = root.resolve()
            selected_paths: list[str] = []
            # 10,000 files: 2,000 MP4s (1,000 over 5s, 1,000 under 5s) + 8,000 PNGs.
            for index in range(10_000):
                if index < 2_000:
                    name = f"clip_{index:05d}.mp4"
                    path = resolved_root / name
                    path.write_bytes(b"")
                    stat = path.stat()
                    duration = 8.0 if index < 1_000 else 3.0
                    stat_cache.cached_by_stat(
                        "media-info",
                        path,
                        stat.st_mtime_ns,
                        stat.st_size,
                        lambda d=duration: MediaInfo(width=640, height=360, duration=d),
                        MediaInfo,
                    )
                else:
                    name = f"img_{index:05d}.png"
                    path = resolved_root / name
                    path.write_bytes(b"")
                selected_paths.append(str(path))

            # Warm up once (matching an already-listed folder), then time selected 10k plan.
            url = f"/api/operations/trim_video/plan?path={quote(str(resolved_root))}"
            payload = {
                "paths": selected_paths,
                "settings": {"max_seconds": 5.0, "keep": "start", "reset_trim": False},
            }
            warmup = client.post(url, json=payload)
            self.assertEqual(warmup.status_code, 200, warmup.text)

            with (
                patch("dataforge.assets.scan.scan_folder", side_effect=AssertionError("scan")),
                patch(
                    "dataforge.assets.probe.dimensions.media_info",
                    side_effect=AssertionError("media probe"),
                ),
            ):
                response = client.post(url, json=payload)

        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertEqual(len(body["files"]), 10_000)
        self.assertEqual(body["action_count"], 1_000)
        legend_counts = {entry["key"]: entry["count"] for entry in body["legend"]}
        self.assertEqual(legend_counts, {"write": 1_000, "keep": 1_000, "skip": 8_000})


if __name__ == "__main__":
    unittest.main()
