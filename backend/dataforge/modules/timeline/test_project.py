from __future__ import annotations

import json
import os
import unittest
from pathlib import Path
from unittest.mock import patch

from pydantic import ValidationError

from dataforge.assets.probe.dimensions import MediaInfo
from dataforge.assets.probe.video import SourceProbe
from dataforge.assets.project_files import (
    MAX_PROJECT_FILE_BYTES,
    ProjectConflictError,
    new_id,
    resolve_project_source_path,
    serialize_project,
)
from dataforge.modules.editing.wire import MAX_TIMELINE_SECONDS
from dataforge.modules.timeline.project import (
    _draft_stem,
    delete_draft,
    is_draft_file,
    is_snapshot_file,
    list_drafts,
    new_project_for_sequence,
    new_project_for_video,
    probe_source_file,
    read_project_file,
    save_project,
    snapshot_path_for,
    source_from_info,
    source_states,
    start_document,
)
from dataforge.modules.timeline.wire import (
    MAX_PROJECT_SOURCES,
    MAX_PROJECT_TRANSITIONS,
    VideoProject,
    VideoProjectClip,
    VideoProjectKeyframe,
    VideoProjectSource,
    VideoProjectTitle,
    VideoProjectTrack,
    VideoProjectTransition,
)
from dataforge.platform.ffmpeg.binary import ffmpeg_path
from testing_fixtures import (
    TempMediaFolder,
    create_test_changes,
    get_test_context,
    playable_video_bytes,
    write_image,
    write_mp4_video,
    write_wav,
)


def write_video(root: Path, name: str = "clip.mp4", *, audio: bool = True, seconds: float = 2):
    media = root / name
    media.write_bytes(playable_video_bytes(audio=audio, duration=seconds))
    return media


def title_clip(track_id: str, start: float, duration: float) -> VideoProjectClip:
    return VideoProjectClip(
        id=new_id(),
        track_id=track_id,
        kind="title",
        start=start,
        duration=duration,
        title=VideoProjectTitle(text="Hi"),
    )


@unittest.skipUnless(ffmpeg_path(), "ffmpeg is not installed")
class NewProjectTests(unittest.TestCase):
    def test_the_video_starts_at_zero_on_v1_with_its_sound_linked_on_a1(self) -> None:
        with TempMediaFolder() as root:
            media = write_video(root, audio=True)

            project = new_project_for_video(media)

            self.assertEqual([t.name for t in project.tracks], ["V2", "V1", "A1", "A2"])
            video, audio = project.clips
            self.assertEqual((video.kind, video.track_id), ("video", project.tracks[1].id))
            self.assertEqual((audio.kind, audio.track_id), ("audio", project.tracks[2].id))
            self.assertEqual((video.start, audio.start), (0.0, 0.0))
            self.assertIsNotNone(video.link_id)
            self.assertEqual(video.link_id, audio.link_id)
            self.assertEqual(video.duration, audio.duration)
            self.assertEqual((project.width, project.height), (64, 48))
            self.assertEqual(project.frame_rate, 10.0)
            self.assertEqual(project.initial_source_id, project.sources[0].id)

    def test_a_silent_video_gets_no_audio_clip(self) -> None:
        with TempMediaFolder() as root:
            project = new_project_for_video(write_video(root, audio=False))

            self.assertEqual([clip.kind for clip in project.clips], ["video"])
            self.assertIsNone(project.clips[0].link_id)

    def test_the_live_file_is_used_even_when_a_quick_edit_backup_exists(self) -> None:
        with TempMediaFolder() as root:
            media = write_video(root, seconds=2)
            (root / "clip.mp4.bak").write_bytes(playable_video_bytes(duration=4))

            project = new_project_for_video(media)

            self.assertEqual(project.sources[0].name, "clip.mp4")
            self.assertAlmostEqual(project.clips[0].duration, 2.0, places=1)


class SequenceTests(unittest.TestCase):
    def test_files_follow_each_other_on_frames_with_their_sound_and_a_marker_per_chapter(self):
        with TempMediaFolder() as root:
            media = [
                write_image(root, "title.png", width=65, height=48),
                write_video(root, "quay.mp4", seconds=1.5),
                write_wav(root, "bell.wav", seconds=1.27),
                write_video(root, "storm.mp4", audio=False),
            ]
            project = new_project_for_sequence(
                "Harbor nights", media, chapters={0: "Arrival", 3: "The storm"}
            )

        # The first film sets the canvas and the rate, which is 10 here.
        self.assertEqual((project.width, project.height, project.frame_rate), (64, 48, 10.0))
        names = {source.id: source.name for source in project.sources}
        tracks = {track.id: track.name for track in project.tracks}
        placed = [
            (names[clip.source_id or ""], tracks[clip.track_id], clip.start, clip.duration)
            for clip in project.clips
        ]
        self.assertEqual(
            placed,
            [
                ("title.png", "V1", 0.0, 5.0),
                ("quay.mp4", "V1", 5.0, 1.5),
                ("quay.mp4", "A1", 5.0, 1.5),
                ("bell.wav", "A1", 6.5, 1.2),
                ("storm.mp4", "V1", 7.7, 2.0),
            ],
        )
        self.assertEqual(project.clips[1].link_id, project.clips[2].link_id)
        self.assertIsNone(project.clips[4].link_id)
        markers = [(marker.name, marker.time) for marker in project.markers]
        self.assertEqual(markers, [("Arrival", 0.0), ("The storm", 7.7)])
        self.assertEqual(_draft_stem(project), "Harbor nights")

    def test_pictures_alone_set_the_canvas(self) -> None:
        with TempMediaFolder() as root:
            project = new_project_for_sequence(
                "Stills", [write_image(root, "a.png", width=101, height=70)], chapters={}
            )
        self.assertEqual((project.width, project.height, project.frame_rate), (100, 70, 24.0))


class ProjectStructureTests(unittest.TestCase):
    def base(self, clips: list[VideoProjectClip], transitions=()) -> dict:
        return {
            "id": "p",
            "name": "Edit",
            "created_at": "now",
            "updated_at": "now",
            "width": 64,
            "height": 48,
            "frame_rate": 10,
            "tracks": [
                {"id": "v1", "kind": "video", "name": "V1"},
                {"id": "a1", "kind": "audio", "name": "A1"},
            ],
            "clips": [clip.model_dump() for clip in clips],
            "transitions": [t.model_dump() for t in transitions],
        }

    def test_two_overlapping_clips_on_one_track_are_refused(self) -> None:
        clips = [title_clip("v1", 0, 2), title_clip("v1", 1, 2)]

        with self.assertRaisesRegex(ValidationError, "overlap on V1"):
            VideoProject.model_validate(self.base(clips))

    def test_a_dissolve_makes_its_overlap_legal(self) -> None:
        first, second = title_clip("v1", 0, 2), title_clip("v1", 1.5, 2)
        dissolve = VideoProjectTransition(id="d", from_clip_id=first.id, to_clip_id=second.id)

        project = VideoProject.model_validate(self.base([first, second], [dissolve]))

        self.assertEqual(len(project.transitions), 1)

    def test_a_dissolve_without_an_overlap_is_refused(self) -> None:
        first, second = title_clip("v1", 0, 2), title_clip("v1", 2, 2)
        dissolve = VideoProjectTransition(id="d", from_clip_id=first.id, to_clip_id=second.id)

        with self.assertRaisesRegex(ValidationError, "overlap the end"):
            VideoProject.model_validate(self.base([first, second], [dissolve]))

    def test_markers_are_kept_in_time_order_with_ids_of_their_own(self) -> None:
        data = self.base([])
        data["markers"] = [{"id": "m1", "time": 2.0, "name": "Drop"}, {"id": "m2", "time": 1.0}]
        with self.assertRaisesRegex(ValidationError, "time order"):
            VideoProject.model_validate(data)

        data["markers"] = [{"id": "m", "time": 1.0}, {"id": "m", "time": 2.0}]
        with self.assertRaisesRegex(ValidationError, "Two markers share an id"):
            VideoProject.model_validate(data)

        data["markers"] = [{"id": "m1", "time": 1.0}, {"id": "m2", "time": 2.0, "note": "Cut"}]
        self.assertEqual(VideoProject.model_validate(data).markers[1].note, "Cut")

    def test_a_title_cannot_sit_on_an_audio_track(self) -> None:
        with self.assertRaisesRegex(ValidationError, "title clip cannot sit on a audio track"):
            VideoProject.model_validate(self.base([title_clip("a1", 0, 1)]))

    def test_the_shortest_clip_may_miss_its_length_by_a_rounding_error(self) -> None:
        self.assertEqual(title_clip("v1", 1, 0.04 - 1e-9).duration, 0.04 - 1e-9)
        with self.assertRaises(ValidationError):
            title_clip("v1", 1, 0.03)

    def test_fades_longer_than_the_clip_are_refused(self) -> None:
        with self.assertRaisesRegex(ValidationError, "fades cannot be longer"):
            title_clip("v1", 0, 1).model_validate(
                {**title_clip("v1", 0, 1).model_dump(), "fade_in": 0.8, "fade_out": 0.5}
            )


@unittest.skipUnless(ffmpeg_path(), "ffmpeg is not installed")
class SaveAndReopenTests(unittest.TestCase):
    def setUp(self) -> None:
        self.changes = create_test_changes()
        self.claims = get_test_context().claims

    def test_the_first_save_allocates_a_draft_and_later_saves_bump_the_revision(self) -> None:
        with TempMediaFolder() as root:
            project = new_project_for_video(write_video(root))

            path, saved = save_project(root, None, None, project, changes=self.changes)
            self.assertEqual(path.name, "clip-edit.video-project.json")
            self.assertEqual(saved.revision, 1)

            path_again, saved_again = save_project(root, path, 1, saved, changes=self.changes)
            self.assertEqual(path_again, path)
            self.assertEqual(saved_again.revision, 2)
            self.assertEqual(read_project_file(path).revision, 2)

    def test_a_save_from_a_stale_revision_is_refused(self) -> None:
        with TempMediaFolder() as root:
            project = new_project_for_video(write_video(root))
            path, saved = save_project(root, None, None, project, changes=self.changes)
            save_project(root, path, 1, saved, changes=self.changes)

            with self.assertRaises(ProjectConflictError):
                save_project(root, path, 1, saved, changes=self.changes)

            self.assertEqual(read_project_file(path).revision, 2)

    def test_a_second_draft_of_the_same_video_gets_a_numbered_name(self) -> None:
        with TempMediaFolder() as root:
            media = write_video(root)
            save_project(root, None, None, new_project_for_video(media), changes=self.changes)

            path, _ = save_project(
                root, None, None, new_project_for_video(media), changes=self.changes
            )

            self.assertEqual(path.name, "clip-edit-2.video-project.json")

    def test_snapshots_are_not_drafts_and_cannot_be_saved_over(self) -> None:
        with TempMediaFolder() as root:
            project = new_project_for_video(write_video(root))
            snapshot = root / "clip-edited.mp4.video-project.json"
            snapshot.write_text(serialize_project(project), encoding="utf-8")

            self.assertTrue(is_snapshot_file(snapshot))
            self.assertFalse(is_draft_file(snapshot))
            self.assertEqual(list_drafts(root), [])
            with self.assertRaisesRegex(ValueError, "export's record"):
                save_project(root, snapshot, 0, project, changes=self.changes)
            with self.assertRaisesRegex(ValueError, "export's record"):
                delete_draft(root, snapshot, changes=self.changes)

    def test_deleting_a_draft_leaves_its_sources(self) -> None:
        with TempMediaFolder() as root:
            media = write_video(root)
            path, _ = save_project(
                root, None, None, new_project_for_video(media), changes=self.changes
            )

            delete_draft(root, path, changes=self.changes)

            self.assertFalse(path.exists())
            self.assertTrue(media.is_file())

    def test_listing_reports_each_draft(self) -> None:
        with TempMediaFolder() as root:
            media = write_video(root)
            path, _ = save_project(
                root, None, None, new_project_for_video(media), changes=self.changes
            )

            (summary,) = list_drafts(root)

            self.assertEqual(summary.path, str(path))
            self.assertEqual(summary.initial_source_name, "clip.mp4")
            self.assertEqual(summary.thumbnail_path, str(media))
            self.assertEqual(summary.clip_count, 2)
            self.assertEqual(summary.frame_rate, 10)

    def test_a_project_whose_first_video_is_gone_shows_its_earliest_remaining_picture(self) -> None:
        with TempMediaFolder() as root:
            first = write_video(root, "first.mp4")
            later = write_video(root, "later.mp4")
            write_image(root, "card.png")
            project = new_project_for_video(first)
            sources = [
                source_from_info(probe_source_file(root / name), name)
                for name in ("later.mp4", "card.png")
            ]
            v1 = next(track.id for track in project.tracks if track.name == "V1")
            clips = [
                VideoProjectClip(
                    id=name, track_id=v1, kind=kind, source_id=name, start=start, duration=1
                )
                for name, kind, start in (("later.mp4", "video", 4.0), ("card.png", "image", 2.0))
            ]
            # The first video is still a source, but no clip uses it any more.
            project = project.model_copy(
                update={"sources": [*project.sources, *sources], "clips": clips}
            )
            save_project(root, None, None, project, changes=self.changes)
            self.assertEqual(list_drafts(root)[0].thumbnail_path, str(first))

            first.unlink()
            (summary,) = list_drafts(root)
            self.assertEqual(summary.thumbnail_path, str(root / "card.png"))

            (root / "card.png").unlink()
            self.assertEqual(list_drafts(root)[0].thumbnail_path, str(later))
            later.unlink()
            self.assertIsNone(list_drafts(root)[0].thumbnail_path)


@unittest.skipUnless(ffmpeg_path(), "ffmpeg is not installed")
class SourceStateTests(unittest.TestCase):
    def test_missing_and_changed_sources_are_reported_by_name(self) -> None:
        with TempMediaFolder() as root:
            media = write_video(root)
            picture = write_image(root, "still.png")
            sound = write_wav(root, "music.wav")
            project = new_project_for_video(media)
            extra = [source_from_info(probe_source_file(p)) for p in (picture, sound)]
            project = project.model_copy(update={"sources": project.sources + extra})

            picture.unlink()
            stat = sound.stat()
            os.utime(sound, ns=(stat.st_atime_ns, stat.st_mtime_ns + 5_000_000_000))

            states = {s.source_id: s.state for s in source_states(root, project)}

            self.assertEqual(states[project.sources[0].id], "ok")
            self.assertEqual(states[extra[0].id], "missing")
            self.assertEqual(states[extra[1].id], "changed")

    def test_a_source_survives_a_round_trip_through_a_browser(self) -> None:
        """The editor holds the project in JavaScript, whose numbers are doubles."""
        with TempMediaFolder() as root:
            picture = write_image(root, "still.png")
            stat = picture.stat()
            os.utime(picture, ns=(stat.st_atime_ns, 1_791_000_000_123_456_789))
            project = new_project_for_video(write_video(root))
            project = project.model_copy(
                update={"sources": [*project.sources, source_from_info(probe_source_file(picture))]}
            )

            as_doubles = json.loads(serialize_project(project), parse_int=float)
            reloaded = VideoProject.model_validate(
                json.loads(json.dumps(as_doubles), parse_float=lambda text: int(float(text)))
            )

            self.assertEqual({s.state for s in source_states(root, reloaded)}, {"ok"})

    def test_sources_resolve_against_the_folder_they_are_moved_to(self) -> None:
        with TempMediaFolder() as root:
            first = root / "first"
            first.mkdir()
            project = new_project_for_video(write_video(first))
            moved = root / "moved"
            os.rename(first, moved)

            (status,) = source_states(moved, project)

            self.assertEqual(status.state, "ok")
            self.assertEqual(Path(status.path).parent, moved)


@unittest.skipUnless(ffmpeg_path(), "ffmpeg is not installed")
class StartDocumentTests(unittest.TestCase):
    def test_a_plain_video_starts_an_unsaved_project(self) -> None:
        with TempMediaFolder() as root:
            document = start_document(write_video(root))

            self.assertIsNone(document.path)
            self.assertIsNone(document.opened_from_export)
            self.assertEqual(document.sources[0].state, "ok")

    def test_an_exported_video_reopens_its_recorded_edit_as_a_fresh_draft(self) -> None:
        with TempMediaFolder() as root:
            recorded = new_project_for_video(write_video(root)).model_copy(
                update={"name": "Recorded", "revision": 7}
            )
            export = write_video(root, "clip-edited.mp4")
            snapshot = snapshot_path_for(export)
            snapshot.write_text(serialize_project(recorded), encoding="utf-8")
            before = snapshot.read_bytes()

            document = start_document(export)

            self.assertIsNone(document.path)
            self.assertEqual(document.opened_from_export, str(export))
            self.assertEqual(document.project.name, "Recorded")
            self.assertEqual(document.project.revision, 0)
            self.assertNotEqual(document.project.id, recorded.id)
            self.assertEqual(json.loads(snapshot.read_bytes()), json.loads(before))


class VideoProjectValidationAndBoundsTests(unittest.TestCase):
    def _project(
        self,
        sources: list[VideoProjectSource],
        *,
        clips: list[VideoProjectClip] | None = None,
        transitions: list[VideoProjectTransition] | None = None,
        name: str = "Demo",
    ) -> VideoProject:
        track = VideoProjectTrack(id="v1", kind="video", name="V1")
        return VideoProject(
            id="proj-1",
            name=name,
            created_at="2026-01-01T00:00:00Z",
            updated_at="2026-01-01T00:00:00Z",
            width=64,
            height=64,
            frame_rate=24,
            sources=sources,
            tracks=[track],
            clips=clips or [],
            transitions=transitions or [],
        )

    def test_source_name_rejects_traversal_drive_relative_control_reserved_and_wrong_ext(
        self,
    ) -> None:
        bad_names = (
            "../clip.mp4",
            r"sub\clip.mp4",
            r"\\host\share\clip.mp4",
            "C:clip.mp4",
            r"C:\clip.mp4",
            "/etc/clip.mp4",
            "clip\x00.mp4",
            "clip\n.mp4",
            "CON.mp4",
            "clip.mp4:stream",
            "clip.txt",
        )
        for bad in bad_names:
            with self.subTest(name=bad), self.assertRaises(ValidationError):
                VideoProjectSource(id="s1", name=bad, kind="video", size=10, modified_us=10)

    def test_resolve_project_source_path_blocks_traversal_symlinks_and_control_chars(self) -> None:
        with TempMediaFolder() as root:
            for bad in ("../secret.mp4", "C:a.mp4", "a:ads.mp4", "a\x00.mp4", "."):
                with self.subTest(bad=bad), self.assertRaises(ValueError):
                    resolve_project_source_path(root, bad)

            with patch.object(Path, "is_symlink", return_value=True):
                with self.assertRaisesRegex(ValueError, "symbolic link"):
                    resolve_project_source_path(root, "clip.mp4")

    def test_draft_stem_sanitizes_reserved_names_and_ads_colons(self) -> None:
        self.assertEqual(_draft_stem(self._project([], name="CON")), "project")
        stem = _draft_stem(self._project([], name="clip:stream/../../bad"))
        self.assertNotIn(":", stem)
        self.assertNotIn("/", stem)
        self.assertNotIn("..", stem)

    def test_read_project_rejects_oversized_project_file(self) -> None:
        with TempMediaFolder() as root:
            draft = root / "big.draft.video-project.json"
            draft.write_bytes(b"{}")
            fake_stat = os.stat_result(
                (0o100644, 0, 0, 1, 0, 0, MAX_PROJECT_FILE_BYTES + 1, 0, 0, 0)
            )
            with patch.object(Path, "stat", return_value=fake_stat):
                with self.assertRaises(ValueError):
                    read_project_file(draft)

    def test_project_rejects_duplicate_dissolve_pairs(self) -> None:
        src = VideoProjectSource(id="s1", name="a.mp4", kind="video", size=10, modified_us=1)
        c1 = VideoProjectClip(
            id="c1", track_id="v1", kind="video", source_id="s1", start=0, duration=2
        )
        c2 = VideoProjectClip(
            id="c2", track_id="v1", kind="video", source_id="s1", start=1, duration=2
        )
        t1 = VideoProjectTransition(id="t1", from_clip_id="c1", to_clip_id="c2")
        t2 = VideoProjectTransition(id="t2", from_clip_id="c1", to_clip_id="c2")
        with self.assertRaisesRegex(ValidationError, "same pair"):
            self._project([src], clips=[c1, c2], transitions=[t1, t2])

    def test_timeline_collection_and_non_finite_limits_enforced(self) -> None:
        for bad in (float("nan"), float("inf"), float("-inf")):
            with self.subTest(bad=bad):
                with self.assertRaises(ValidationError):
                    VideoProjectClip(
                        id="c1", track_id="v1", kind="image", source_id="s1", start=bad, duration=1
                    )
                with self.assertRaises(ValidationError):
                    VideoProjectKeyframe(time=0.0, value=bad)

        with self.assertRaises(ValidationError):
            VideoProjectClip(
                id="c1",
                track_id="v1",
                kind="image",
                source_id="s1",
                start=MAX_TIMELINE_SECONDS + 1,
                duration=1.0,
            )
        with self.assertRaises(ValidationError):
            VideoProjectClip(
                id="c1",
                track_id="v1",
                kind="image",
                source_id="s1",
                start=0.0,
                duration=MAX_TIMELINE_SECONDS + 1,
            )

        too_many_sources = [
            VideoProjectSource(id=f"s{i}", name=f"f{i}.png", kind="image", size=1, modified_us=1)
            for i in range(MAX_PROJECT_SOURCES + 1)
        ]
        with self.assertRaises(ValidationError):
            self._project(too_many_sources)

        src = VideoProjectSource(id="s1", name="a.png", kind="image", size=1, modified_us=1)
        too_many_transitions = [
            VideoProjectTransition(id=f"t{i}", from_clip_id="c1", to_clip_id="c2")
            for i in range(MAX_PROJECT_TRANSITIONS + 1)
        ]
        with self.assertRaises(ValidationError):
            self._project([src], transitions=too_many_transitions)

        base = self._project([])
        corrupt = VideoProject.model_construct(**{**base.__dict__, "frame_rate": float("inf")})
        with self.assertRaises(ValueError):
            serialize_project(corrupt)

    def test_probe_source_file_prefers_upright_opencv_dimensions_for_rotated_video(self) -> None:
        with TempMediaFolder() as root:
            clip = write_mp4_video(root, "portrait.mp4")
            with (
                patch(
                    "dataforge.modules.timeline.project.media_info",
                    return_value=MediaInfo(width=1920, height=1080, duration=2.0, has_audio=True),
                ),
                patch(
                    "dataforge.modules.timeline.project.probe_source",
                    return_value=SourceProbe(size=(1080, 1920), frame_rate=30.0, seconds=2.0),
                ),
            ):
                info = probe_source_file(clip)
            self.assertEqual((info.width, info.height), (1080, 1920))


if __name__ == "__main__":
    unittest.main()
