from __future__ import annotations

import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from testing_fixtures import isolate_test_database

isolate_test_database()

from dataforge.assets.delete import delete_media_with_sidecars
from dataforge.assets.transfer import transfer_media_batch
from dataforge.engine.manager import JobManager
from dataforge.engine.store import get_job as get_job_from_store
from dataforge.library.operations.batch_rename import run_rename_media_job
from dataforge.modules.timeline.constants import VIDEO_PROJECT_EXPORT_TEMP_SUFFIX
from dataforge.modules.timeline.export import (
    MAX_FINISHED_EXPORTS,
    TIMELINE_EXPORT_OPERATION,
    allocate_output_name,
    cancel_export,
    check_sources,
    default_output_stem,
    finished_notice,
    list_exports,
    name_is_taken,
    sanitize_output_stem,
    start_export,
)
from dataforge.modules.timeline.project import new_project_for_video, snapshot_path_for
from dataforge.modules.timeline.wire import (
    VideoProject,
    VideoProjectClip,
    VideoProjectExportSettings,
    VideoProjectExportSpan,
    VideoProjectExportState,
    VideoProjectSource,
    VideoProjectTrack,
)
from dataforge.platform.ffmpeg.binary import ffmpeg_path
from dataforge.platform.ffmpeg.run import FfmpegCancelled
from testing_fixtures import (
    TempMediaFolder,
    create_test_changes,
    create_test_context,
    get_test_context,
    playable_video_bytes,
    write_image,
)


def write_video(root: Path, name: str = "clip.mp4") -> Path:
    media = root / name
    media.write_bytes(playable_video_bytes(audio=True, duration=1))
    return media


def wait_for(engine: JobManager, export_id: str) -> VideoProjectExportState:
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        state = next(s for s in list_exports(engine=engine) if s.id == export_id)
        if state.status != "running":
            return state
        time.sleep(0.05)
    raise AssertionError("The export did not finish")


class FinishedNoticeTests(unittest.TestCase):
    def notice(self, **measured: float) -> tuple[str, str]:
        return finished_notice(
            VideoProjectExportState(
                id="export",
                folder="/media",
                status="completed",
                output_path="/media/trip.mp4",
                output_name="trip.mp4",
                project_name="trip",
                started_at="2026-01-01T00:00:00Z",
                **measured,
            )
        )

    def test_the_measured_sound_is_announced(self) -> None:
        self.assertEqual(self.notice(), ("Exported trip.mp4", "success"))
        self.assertEqual(
            self.notice(loudness_lufs=-14.04, true_peak_db=-1.0),
            ("Exported trip.mp4. -14.0 LUFS, peak -1.0 dB", "success"),
        )

    def test_sound_over_full_scale_is_a_warning(self) -> None:
        message, variant = self.notice(loudness_lufs=-6.0, true_peak_db=2.3)

        self.assertEqual(variant, "warning")
        self.assertIn("peaks at +2.3 dB", message)


class OutputNameTests(unittest.TestCase):
    def test_an_export_is_named_like_its_project(self) -> None:
        with TempMediaFolder() as root:
            project = new_project_for_video(write_video(root)).model_copy(
                update={"name": "Trip: day 1/2"}
            )

        self.assertEqual(default_output_stem(project, None), "Trip- day 1-2")
        span = VideoProjectExportSpan(start=0, end=1)
        self.assertEqual(default_output_stem(project, span), "Trip- day 1-2-range")

    def test_requested_names_lose_unsafe_characters_and_any_media_extension(self) -> None:
        self.assertEqual(sanitize_output_stem("my/clip.mov", "fallback"), "my-clip")
        self.assertEqual(sanitize_output_stem("final cut", "fallback"), "final cut")
        self.assertEqual(sanitize_output_stem("  ", "fallback"), "fallback")

    def test_any_related_file_makes_a_name_taken(self) -> None:
        companions = get_test_context().companions
        with TempMediaFolder() as root:
            self.assertFalse(name_is_taken(root, "clip-edited.mp4", set(), companions=companions))

            for blocker in (
                "clip-edited.txt",
                "clip-edited.mp4.video-project.json",
                "clip-edited.mp4.bak",
                "clip-edited.png",
            ):
                with self.subTest(blocker=blocker):
                    path = root / blocker
                    path.write_bytes(b"x")
                    self.assertTrue(
                        name_is_taken(root, "clip-edited.mp4", set(), companions=companions)
                    )
                    path.unlink()

            self.assertTrue(
                name_is_taken(root, "clip-edited.mp4", {"clip-edited.mp4"}, companions=companions)
            )

    def test_a_taken_name_moves_on_to_the_next_number(self) -> None:
        companions = get_test_context().companions
        with TempMediaFolder() as root:
            (root / "clip-edited.mp4").write_bytes(b"x")
            (root / "clip-edited-2.txt").write_text("caption", encoding="utf-8")

            self.assertEqual(
                allocate_output_name(root, "clip-edited", set(), companions=companions),
                "clip-edited-3.mp4",
            )


@unittest.skipUnless(ffmpeg_path(), "ffmpeg is not installed")
class ExportTests(unittest.TestCase):
    def setUp(self) -> None:
        self.ctx = create_test_context()
        self.engine = self.ctx.engine
        events = patch.object(self.ctx.events, "publish", wraps=self.ctx.events.publish)
        notes = patch(
            "dataforge.engine.notifications.NotificationService.record",
        )
        self.published = events.start()
        self.notified = notes.start()
        self.addCleanup(events.stop)
        self.addCleanup(notes.stop)

    def project(self, root: Path, **export) -> tuple[Path, VideoProject]:
        media = write_video(root)
        project = new_project_for_video(media)
        return media, project.model_copy(
            update={"name": "trip", "export": project.export.model_copy(update=export)}
        )

    def test_an_export_publishes_a_video_and_its_snapshot_and_leaves_the_sources(self) -> None:
        with TempMediaFolder() as root:
            media, project = self.project(root)
            (root / "clip.txt").write_text("A caption.", encoding="utf-8")
            before = media.read_bytes()

            started = start_export(root, project, None, engine=self.engine)
            state = wait_for(self.engine, started.id)

            self.assertEqual(state.status, "completed", state.error)
            # Direct runs never enter SQLite job history.
            self.assertIsNone(get_job_from_store(self.ctx.db, state.id))
            output = root / "trip.mp4"
            self.assertEqual(state.output_path, str(output))
            self.assertTrue(output.stat().st_size > 0)
            recorded = VideoProject.model_validate_json(
                snapshot_path_for(output).read_text(encoding="utf-8")
            )
            self.assertEqual(recorded.export.filename, "trip.mp4")
            self.assertEqual(recorded.clips, project.clips)
            self.assertFalse((root / "trip.txt").exists())
            self.assertEqual(media.read_bytes(), before)
            # Progress goes to Activity events, never notifications; only completion notifies.
            from dataforge.app.wire import RunProgressEvent

            export_events = [
                call.args[0]
                for call in self.published.call_args_list
                if call.args[0]["type"] == "run_progress" and call.args[0]["kind"] == "export"
            ]
            self.assertTrue(export_events)
            for event in export_events:
                RunProgressEvent.model_validate(event)
            self.notified.assert_called_once_with(
                *finished_notice(state), source="job", job_id=state.id
            )

    def test_the_caption_is_copied_only_when_asked_for(self) -> None:
        with TempMediaFolder() as root:
            _, project = self.project(root, copy_caption=True)
            (root / "clip.txt").write_text("A caption.", encoding="utf-8")

            started = start_export(root, project, None, engine=self.engine)
            state = wait_for(self.engine, started.id)

            self.assertEqual(state.status, "completed", state.error)
            self.assertEqual((root / "trip.txt").read_text(encoding="utf-8"), "A caption.")

    def test_a_range_export_gets_its_own_name_and_no_snapshot_or_caption(self) -> None:
        with TempMediaFolder() as root:
            _, project = self.project(root, copy_caption=True)
            (root / "clip.txt").write_text("A caption.", encoding="utf-8")
            span = VideoProjectExportSpan(start=0.2, end=0.7)

            started = start_export(root, project, None, span, engine=self.engine)
            state = wait_for(self.engine, started.id)

            self.assertEqual(state.status, "completed", state.error)
            output = root / "trip-range.mp4"
            self.assertTrue(output.stat().st_size > 0)
            self.assertFalse(snapshot_path_for(output).exists())
            self.assertFalse((root / "trip-range.txt").exists())

    def test_repeated_exports_get_distinct_names_and_snapshots(self) -> None:
        with TempMediaFolder() as root:
            _, project = self.project(root)

            first = wait_for(self.engine, start_export(root, project, None, engine=self.engine).id)
            second = wait_for(self.engine, start_export(root, project, None, engine=self.engine).id)

            self.assertEqual(first.output_name, "trip.mp4")
            self.assertEqual(second.output_name, "trip-2.mp4")
            self.assertTrue(snapshot_path_for(root / "trip-2.mp4").is_file())

    def test_concurrent_exports_have_no_limit_and_reserve_distinct_names(self) -> None:
        self.assertIsNone(TIMELINE_EXPORT_OPERATION.direct.active)  # type: ignore[union-attr]
        self.assertIsNone(TIMELINE_EXPORT_OPERATION.direct.per_target)  # type: ignore[union-attr]
        self.assertEqual(TIMELINE_EXPORT_OPERATION.direct.remembered, MAX_FINISHED_EXPORTS)  # type: ignore[union-attr]

        with TempMediaFolder() as root:
            _, project = self.project(root)
            both_entered = threading.Barrier(2, timeout=10)

            def fake_ffmpeg(command, *, on_progress=None, **_kwargs) -> str:
                if command[-1] == "-":
                    return "I: -14.0 LUFS\nPeak: -1.0 dBFS"
                if on_progress is not None:
                    on_progress(0.5)
                both_entered.wait()
                Path(command[-1]).write_bytes(b"mp4")
                return ""

            with patch("dataforge.modules.timeline.export.run_ffmpeg", fake_ffmpeg):
                first = start_export(root, project, None, engine=self.engine)
                second = start_export(root, project, None, engine=self.engine)
                self.assertEqual(
                    {first.output_name, second.output_name}, {"trip.mp4", "trip-2.mp4"}
                )
                done_first = wait_for(self.engine, first.id)
                done_second = wait_for(self.engine, second.id)

            self.assertEqual(done_first.status, "completed", done_first.error)
            self.assertEqual(done_second.status, "completed", done_second.error)
            # Only the 2 completions notified, never the progress callbacks.
            self.assertEqual(self.notified.call_count, 2)

    def test_remembered_finished_exports_cap_at_twenty_newest_first(self) -> None:
        with TempMediaFolder() as root:
            _, project = self.project(root)

            def instant_ffmpeg(command, **_kwargs) -> str:
                if command[-1] == "-":
                    return "I: -14.0 LUFS\nPeak: -1.0 dBFS"
                Path(command[-1]).write_bytes(b"mp4")
                return ""

            ids: list[str] = []
            with patch("dataforge.modules.timeline.export.run_ffmpeg", instant_ffmpeg):
                for _ in range(MAX_FINISHED_EXPORTS + 3):
                    started = start_export(root, project, None, engine=self.engine)
                    finished = wait_for(self.engine, started.id)
                    self.assertEqual(finished.status, "completed", finished.error)
                    ids.append(finished.id)

            listed = list_exports(root, engine=self.engine)
            self.assertEqual(len(listed), MAX_FINISHED_EXPORTS)
            self.assertEqual(
                [item.id for item in listed], list(reversed(ids[-MAX_FINISHED_EXPORTS:]))
            )

    def test_the_export_renders_the_project_as_it_was_when_started(self) -> None:
        with TempMediaFolder() as root:
            _, project = self.project(root)
            state = start_export(root, project, None, engine=self.engine)
            project.clips.clear()

            finished = wait_for(self.engine, state.id)

            recorded = VideoProject.model_validate_json(
                snapshot_path_for(Path(finished.output_path)).read_text(encoding="utf-8")
            )
            self.assertEqual(len(recorded.clips), 2)

    def test_a_changed_source_refuses_the_export(self) -> None:
        with TempMediaFolder() as root:
            media, project = self.project(root)
            media.write_bytes(media.read_bytes() + b"\0")

            with self.assertRaisesRegex(ValueError, "clip.mp4 is changed"):
                start_export(root, project, None, engine=self.engine)

            self.assertEqual(sorted(p.name for p in root.iterdir()), ["clip.mp4"])

    def test_cancelling_leaves_no_output_snapshot_or_temp_file(self) -> None:
        with TempMediaFolder() as root:
            _, project = self.project(root)

            def wait_for_cancel(command, *, should_cancel, **_kwargs) -> None:
                Path(command[-1]).write_bytes(b"partial")
                while not should_cancel():
                    time.sleep(0.01)
                raise FfmpegCancelled

            with patch("dataforge.modules.timeline.export.run_ffmpeg", wait_for_cancel):
                state = start_export(root, project, None, engine=self.engine)
                cancelled = cancel_export(state.id, engine=self.engine)
                self.assertIsNotNone(cancelled)
                finished = wait_for(self.engine, state.id)

            self.assertEqual(finished.status, "cancelled")
            self.assertEqual(sorted(p.name for p in root.iterdir()), ["clip.mp4"])
            self.notified.assert_not_called()

    def test_a_failed_render_leaves_nothing_behind_and_says_why(self) -> None:
        with TempMediaFolder() as root:
            _, project = self.project(root)

            def fail(command, **_kwargs) -> None:
                Path(command[-1]).write_bytes(b"partial")
                raise RuntimeError("encoder exploded")

            with (
                patch("dataforge.modules.timeline.export.run_ffmpeg", fail),
                self.assertLogs("dataforge.modules.timeline.export", "WARNING"),
            ):
                started = start_export(root, project, None, engine=self.engine)
                finished = wait_for(self.engine, started.id)

            self.assertEqual(finished.status, "failed")
            self.assertIn("encoder exploded", finished.error or "")
            self.assertEqual(sorted(p.name for p in root.iterdir()), ["clip.mp4"])
            self.notified.assert_called_once()
            self.assertEqual(self.notified.call_args.args[1], "danger")

    def test_a_publish_failure_takes_back_the_snapshot_and_caption(self) -> None:
        with TempMediaFolder() as root:
            _, project = self.project(root, copy_caption=True)
            (root / "clip.txt").write_text("A caption.", encoding="utf-8")

            with (
                patch(
                    "dataforge.assets.changes.publish_new_file",
                    side_effect=OSError("locked"),
                ),
                self.assertLogs("dataforge.modules.timeline.export", "WARNING"),
            ):
                started = start_export(root, project, None, engine=self.engine)
                finished = wait_for(self.engine, started.id)

            self.assertEqual(finished.status, "failed")
            self.assertEqual(sorted(p.name for p in root.iterdir()), ["clip.mp4", "clip.txt"])

    def test_a_leftover_temp_file_from_a_crash_is_swept(self) -> None:
        with TempMediaFolder() as root:
            _, project = self.project(root)
            leftover = root / f"old.mp4{VIDEO_PROJECT_EXPORT_TEMP_SUFFIX}"
            leftover.write_bytes(b"x")

            wait_for(self.engine, start_export(root, project, None, engine=self.engine).id)

            self.assertFalse(leftover.exists())

    def test_cancel_export_ignores_unknown_and_non_export_runs(self) -> None:
        self.assertIsNone(cancel_export("no-such-export", engine=self.engine))


class SnapshotFollowsItsVideoTests(unittest.TestCase):
    def export_with_snapshot(self, root: Path) -> tuple[Path, Path, Path]:
        source = write_image(root, "source.png")
        video = root / "source-edited.mp4"
        video.write_bytes(b"video")
        snapshot = snapshot_path_for(video)
        snapshot.write_text("{}", encoding="utf-8")
        return source, video, snapshot

    def test_deleting_the_video_deletes_its_snapshot_but_not_its_sources(self) -> None:
        changes = create_test_changes()
        with TempMediaFolder() as root:
            source, video, snapshot = self.export_with_snapshot(root)

            with patch("dataforge.assets.changes.delete_path", lambda path, **_kw: path.unlink()):
                delete_media_with_sidecars(video, changes=changes)

            self.assertFalse(snapshot.exists())
            self.assertTrue(source.is_file())

    def test_moving_and_copying_the_video_carry_its_snapshot(self) -> None:
        changes = create_test_changes()
        for mode in ("move", "copy"):
            with self.subTest(mode=mode), TempMediaFolder() as root:
                source, video, snapshot = self.export_with_snapshot(root)
                destination = root / "elsewhere"
                destination.mkdir()

                transfer_media_batch(destination, [video], mode=mode, changes=changes)

                self.assertTrue((destination / snapshot.name).is_file())
                self.assertEqual(snapshot.exists(), mode == "copy")
                self.assertFalse((destination / source.name).exists())

    def test_renaming_the_video_renames_its_snapshot(self) -> None:
        changes = create_test_changes()
        with TempMediaFolder() as root:
            video = root / "source-edited.mp4"
            video.write_bytes(playable_video_bytes(duration=1))
            snapshot_path_for(video).write_text("{}", encoding="utf-8")

            run_rename_media_job(root, stem="trip", changes=changes)

            self.assertTrue((root / "trip_001.mp4.video-project.json").is_file())
            self.assertFalse(snapshot_path_for(video).exists())

    def test_check_sources_validates_unused_initial_source_when_copy_caption_enabled(self) -> None:
        with TempMediaFolder() as root:
            used_file = write_image(root, "used.png")
            stat = used_file.stat()
            used_src = VideoProjectSource(
                id="s-used",
                name="used.png",
                kind="image",
                size=stat.st_size,
                modified_us=stat.st_mtime_ns // 1000,
            )
            evil_unused = VideoProjectSource.model_construct(
                id="s-init", name="../escape.png", kind="image", size=10, modified_us=1
            )
            clip = VideoProjectClip(
                id="c1", track_id="v1", kind="image", source_id="s-used", start=0.0, duration=1.0
            )
            base = VideoProject(
                id="proj-1",
                name="Demo",
                created_at="2026-01-01T00:00:00Z",
                updated_at="2026-01-01T00:00:00Z",
                width=64,
                height=64,
                frame_rate=24,
                sources=[used_src],
                tracks=[VideoProjectTrack(id="v1", kind="video", name="V1")],
                clips=[clip],
                export=VideoProjectExportSettings(copy_caption=True),
            )
            project = VideoProject.model_construct(
                **{
                    **base.__dict__,
                    "sources": [used_src, evil_unused],
                    "initial_source_id": "s-init",
                }
            )
            with self.assertRaises(ValueError):
                check_sources(root, project)


class TimelineChangesRecoveryTests(unittest.TestCase):
    def test_posix_hardlink_cut_range_export_recovers_cleanly(self) -> None:
        import shutil

        class _HardlinkCrash(RuntimeError):
            pass

        def crash_after_link(staged: Path, target: Path) -> bool:
            shutil.copy2(staged, target)
            raise _HardlinkCrash("simulated POSIX cut after os.link")

        with TempMediaFolder() as root:
            changes = create_test_changes()
            output = root / "clip-range.mp4"
            temp_path = root / f"clip-range.mp4{VIDEO_PROJECT_EXPORT_TEMP_SUFFIX}"
            temp_path.write_bytes(b"mp4-range")

            with (
                patch("dataforge.assets.changes.publish_new_file", side_effect=crash_after_link),
                self.assertRaises(_HardlinkCrash),
                changes.begin([output], "export", direction="create") as change,
            ):
                change.create(output, temp_path)

            self.assertTrue(output.is_file())
            self.assertTrue(temp_path.is_file())
            changes.recover(wait=True)
            self.assertEqual(output.read_bytes(), b"mp4-range")
            self.assertFalse(temp_path.exists())

    def test_posix_hardlink_cut_full_export_rolls_back_before_snapshot_commit(self) -> None:
        import shutil

        class _HardlinkCrash(RuntimeError):
            pass

        def crash_after_link(staged: Path, target: Path) -> bool:
            shutil.copy2(staged, target)
            raise _HardlinkCrash("simulated POSIX cut after os.link")

        with TempMediaFolder() as root:
            changes = create_test_changes()
            output = root / "trip.mp4"
            snapshot = snapshot_path_for(output)
            caption = root / "trip.txt"
            temp_path = root / f"trip.mp4{VIDEO_PROJECT_EXPORT_TEMP_SUFFIX}"
            temp_path.write_bytes(b"mp4-full")

            with (
                patch("dataforge.assets.changes.publish_new_file", side_effect=crash_after_link),
                self.assertRaises(_HardlinkCrash),
                changes.begin([output, snapshot, caption], "export", direction="replace") as change,
            ):
                change.create(output, temp_path, rollback_on_abort=True)

            self.assertTrue(output.is_file())
            self.assertTrue(temp_path.is_file())
            changes.recover(wait=True)
            self.assertFalse(output.exists())
            self.assertFalse(temp_path.exists())
            self.assertFalse(snapshot.exists())
            self.assertFalse(caption.exists())

    def test_full_export_crash_after_snapshot_commit_finishes_caption(self) -> None:
        class _CrashAfterSnapshot(RuntimeError):
            pass

        with TempMediaFolder() as root:
            changes = create_test_changes()
            output = root / "trip.mp4"
            snapshot = snapshot_path_for(output)
            caption = root / "trip.txt"
            temp_path = root / f"trip.mp4{VIDEO_PROJECT_EXPORT_TEMP_SUFFIX}"
            temp_path.write_bytes(b"mp4-full")

            with (
                self.assertRaises(_CrashAfterSnapshot),
                changes.begin([output, snapshot, caption], "export", direction="replace") as change,
            ):
                change.create(output, temp_path, rollback_on_abort=True)
                change.plan_write(snapshot, b'{"ok":true}', commit_point=True)
                change.plan_write(caption, b"Caption text.")
                change.write(snapshot, b'{"ok":true}', commit_point=True)
                raise _CrashAfterSnapshot("simulated crash before caption write")

            self.assertTrue(output.is_file())
            self.assertTrue(snapshot.is_file())
            self.assertFalse(caption.exists())
            changes.recover(wait=True)
            self.assertEqual(output.read_bytes(), b"mp4-full")
            self.assertEqual(snapshot.read_bytes(), b'{"ok":true}')
            self.assertEqual(caption.read_bytes(), b"Caption text.")

    def test_posix_hardlink_cut_compatible_copy_recovers_cleanly(self) -> None:
        import shutil

        from dataforge.modules.timeline.compatible_copy import COMPATIBLE_COPY_TEMP_SUFFIX

        class _HardlinkCrash(RuntimeError):
            pass

        def crash_after_link(staged: Path, target: Path) -> bool:
            shutil.copy2(staged, target)
            raise _HardlinkCrash("simulated POSIX cut after os.link")

        with TempMediaFolder() as root:
            changes = create_test_changes()
            output = root / "clip-h264.mp4"
            temp_path = root / f"clip-h264.mp4{COMPATIBLE_COPY_TEMP_SUFFIX}"
            temp_path.write_bytes(b"compat-mp4")

            with (
                patch("dataforge.assets.changes.publish_new_file", side_effect=crash_after_link),
                self.assertRaises(_HardlinkCrash),
                changes.begin([output], "export", direction="create") as change,
            ):
                change.create(output, temp_path)

            self.assertTrue(output.is_file())
            self.assertTrue(temp_path.is_file())
            changes.recover(wait=True)
            self.assertEqual(output.read_bytes(), b"compat-mp4")
            self.assertFalse(temp_path.exists())

    def test_compatible_copy_direct_runs_reserve_distinct_names(self) -> None:
        from dataforge.app.catalog import create_catalog
        from dataforge.modules.timeline.compatible_copy import (
            COMPATIBLE_COPY_OPERATION_ID,
            CompatibleCopyDetails,
            CompatibleCopySettings,
        )

        with TempMediaFolder() as root:
            source = write_video(root, "source.mp4")
            ctx = create_test_context()
            engine = JobManager(
                catalog=create_catalog(),
                changes=ctx.changes,
                compute=ctx.compute,
                db=ctx.db,
                events=ctx.events,
                settings=ctx.settings,
                revisions=ctx.revisions,
                notifications=ctx.notifications,
                claims=ctx.claims,
                comfy_gate=ctx.comfy_gate,
                trash=ctx.trash,
                media_cache=ctx.media_cache,
            )
            both_entered = threading.Barrier(2, timeout=10)

            def fake_ffmpeg(command, **_kwargs) -> str:
                both_entered.wait()
                Path(command[-1]).write_bytes(b"compat")
                return ""

            with patch("dataforge.modules.timeline.compatible_copy.run_ffmpeg", fake_ffmpeg):
                first = engine.start_direct(
                    COMPATIBLE_COPY_OPERATION_ID,
                    source,
                    CompatibleCopySettings(executable="ffmpeg"),
                )
                second = engine.start_direct(
                    COMPATIBLE_COPY_OPERATION_ID,
                    source,
                    CompatibleCopySettings(executable="ffmpeg"),
                )
                res_first = engine.wait(first.id)
                res_second = engine.wait(second.id)

            assert isinstance(res_first.details, CompatibleCopyDetails)
            assert isinstance(res_second.details, CompatibleCopyDetails)
            self.assertEqual(
                {res_first.details.output_name, res_second.details.output_name},
                {"source-h264.mp4", "source-h264-2.mp4"},
            )
            self.assertTrue((root / "source-h264.mp4").is_file())
            self.assertTrue((root / "source-h264-2.mp4").is_file())

    def test_project_save_mid_write_crash_preserves_old_draft_and_sweeps_temp(self) -> None:
        from dataforge.modules.timeline.project import save_project

        class _WriteCrash(RuntimeError):
            pass

        with TempMediaFolder() as root:
            changes = create_test_changes()
            project = new_project_for_video(write_video(root))
            draft, saved = save_project(root, None, None, project, changes=changes)
            original_text = draft.read_text(encoding="utf-8")
            stray_tmp = root / ".write-project-crash.tmp"

            def crash_write(_target: Path, _data: bytes) -> None:
                stray_tmp.write_bytes(b"partial")
                raise _WriteCrash("simulated crash during draft write")

            with (
                patch("dataforge.assets.changes.write_bytes_atomic", side_effect=crash_write),
                self.assertRaises(_WriteCrash),
            ):
                save_project(
                    root,
                    draft,
                    saved.revision,
                    saved.model_copy(update={"name": "updated"}),
                    changes=changes,
                )

            self.assertTrue(stray_tmp.exists())
            # Normal Python exceptions close clean rows; hard crashes leave the temp for sweep.
            changes.sweep(root)
            self.assertFalse(stray_tmp.exists())
            self.assertEqual(draft.read_text(encoding="utf-8"), original_text)


if __name__ == "__main__":
    unittest.main()
