from __future__ import annotations

import os
import threading
import unittest
from contextlib import nullcontext
from pathlib import Path
from unittest.mock import patch

from pydantic import BaseModel

from dataforge.assets.edit_state import backup_path_for
from dataforge.engine.folder_view import ScanFolderView
from dataforge.engine.operation import (
    FolderFile,
    Operation,
    PlanContext,
    PlanOutcome,
    PlanPresetInfo,
    PlanServices,
    RunContext,
    RunResult,
    RunStats,
    Scope,
    Verdict,
    build_plan,
    caption_stem_key,
    per_file,
)
from dataforge.engine.runner import FileOutcome
from dataforge.engine.wire import OperationPlan
from testing_fixtures import (
    TempMediaFolder,
    get_test_context,
    isolate_test_database,
    write_media,
    write_mp4_video,
    write_wav,
)

isolate_test_database()


class _EmptySettings(BaseModel):
    pass


class BuildPlanTests(unittest.TestCase):
    def test_sends_legend_once_and_omits_empty_rare_buckets(self) -> None:
        items = [
            FolderFile("a.mp4", Path("/f/a.mp4"), "video", 1.0, 1, 10, duration=8.0),
            FolderFile("b.png", Path("/f/b.png"), "image", 1.0, 1, 10),
        ]
        outcomes = (
            PlanOutcome(key="write", tone="run", label="Shorten", active=True),
            PlanOutcome(key="skip", tone="dim", label="Not a video"),
        )
        plan = build_plan(
            items,
            outcomes,
            lambda item: "write" if item.media_type == "video" else "skip",
        )

        self.assertEqual([entry.key for entry in plan.legend], ["write", "skip"])
        self.assertEqual(plan.action_count, 1)
        self.assertEqual(
            [(f.name, f.effect, f.text) for f in plan.files],
            [
                ("a.mp4", "write", None),
                ("b.png", "skip", None),
            ],
        )

    def test_includes_rare_audio_bucket_only_when_audio_or_models_exist(self) -> None:
        items = [
            FolderFile("a.mp4", Path("/f/a.mp4"), "video", 1.0, 1, 10),
            FolderFile("tone.wav", Path("/f/tone.wav"), "audio", 1.0, 1, 10),
        ]
        outcomes = (PlanOutcome(key="write", tone="run", label="Shorten", active=True),)
        plan = build_plan(items, outcomes, lambda _item: "write")

        self.assertEqual([entry.key for entry in plan.legend], ["write", "audio"])
        self.assertEqual(plan.legend[1].count, 1)
        self.assertEqual(plan.files[1].effect, "audio")

    def test_shared_stem_emits_per_file_ticks_and_deduplicates_counts(self) -> None:
        items = [
            FolderFile("shared.png", Path("/f/shared.png"), "image", 1.0, 1, 10),
            FolderFile("shared.jpg", Path("/f/shared.jpg"), "image", 1.0, 1, 10),
            FolderFile("alone.png", Path("/f/alone.png"), "image", 1.0, 1, 10),
            FolderFile("tone.wav", Path("/f/tone.wav"), "audio", 1.0, 1, 10),
        ]
        outcomes = (
            PlanOutcome(key="write", tone="run", label="Write", active=True),
            PlanOutcome(key="keep", tone="dim", label="Keep"),
        )
        deduped = build_plan(items, outcomes, lambda _item: "write", shared_stem=True)
        self.assertEqual(len(deduped.files), 4)
        self.assertEqual(
            [(f.name, f.effect) for f in deduped.files],
            [
                ("shared.png", "write"),
                ("shared.jpg", "write"),
                ("alone.png", "write"),
                ("tone.wav", "audio"),
            ],
        )
        self.assertEqual(deduped.action_count, 2)
        self.assertEqual(
            {e.key: e.count for e in deduped.legend}, {"write": 2, "keep": 0, "audio": 1}
        )

        per_file_legend = build_plan(
            items,
            outcomes,
            lambda _item: "write",
            shared_stem=True,
            deduplicate_legend=False,
        )
        self.assertEqual(len(per_file_legend.files), 4)
        self.assertEqual(per_file_legend.action_count, 2)
        self.assertEqual(
            {e.key: e.count for e in per_file_legend.legend}, {"write": 3, "keep": 0, "audio": 1}
        )

        # Returning None from count_by counts an item individually without colliding.
        selective = build_plan(
            items[:3],
            outcomes,
            lambda _item: "write",
            count_by=lambda item: None if item.name == "shared.jpg" else caption_stem_key(item),
        )
        self.assertEqual(selective.action_count, 3)

        with self.assertRaises(ValueError):
            build_plan(
                items,
                outcomes,
                lambda _item: "write",
                shared_stem=True,
                count_by=caption_stem_key,
            )

    def test_caption_stem_key_follows_os_path_normcase(self) -> None:
        mixed_items = [
            FolderFile("shared.png", Path("/f/shared.png"), "image", 1.0, 1, 10),
            FolderFile("SHARED.jpg", Path("/f/SHARED.jpg"), "image", 1.0, 1, 10),
        ]
        outcomes = (PlanOutcome(key="write", tone="run", label="Write", active=True),)

        # Native OS case semantics match os.path.normcase.
        expected_native = 1 if os.path.normcase("SHARED") == os.path.normcase("shared") else 2
        native_plan = build_plan(mixed_items, outcomes, lambda _item: "write", shared_stem=True)
        self.assertEqual(native_plan.action_count, expected_native)

        # Case-insensitive OS merges mixed-case stems; case-sensitive OS keeps them distinct.
        with patch("dataforge.engine.operation.os.path.normcase", side_effect=str.lower):
            ci_plan = build_plan(mixed_items, outcomes, lambda _item: "write", shared_stem=True)
        self.assertEqual(ci_plan.action_count, 1)

        with patch("dataforge.engine.operation.os.path.normcase", side_effect=lambda s: s):
            cs_plan = build_plan(mixed_items, outcomes, lambda _item: "write", shared_stem=True)
        self.assertEqual(cs_plan.action_count, 2)


class OperationContractTests(unittest.TestCase):
    def test_plan_services_helpers_and_sample_mode_invariants(self) -> None:
        preset = PlanPresetInfo(
            name="upscale",
            generates=False,
            source_kind="image",
            accepts_prompt=True,
            accepts_loras=False,
            custom_input_kinds={"strength": "number"},
        )
        services = PlanServices(
            vision="ready",
            comfy="offline",
            comfy_presets={"upscale": preset},
            watermark_image_ready=True,
        )
        self.assertEqual(services.state("vision"), "ready")
        self.assertTrue(services.is_ready("vision"))
        self.assertEqual(services.state("comfy"), "offline")
        self.assertFalse(services.is_ready("comfy"))
        self.assertEqual(services.comfy_presets["upscale"], preset)
        self.assertTrue(services.watermark_image_ready)

        def noop_plan(_ctx: PlanContext, _scope: Scope, _s: _EmptySettings) -> OperationPlan:
            return OperationPlan()

        def noop_run(_ctx: RunContext, _scope: Scope, _s: _EmptySettings, _p: object) -> RunResult:
            return RunResult()

        def ok_verdict(_stats: RunStats, _gen: bool) -> Verdict:
            return Verdict(status="completed")

        op_with_sample = Operation(
            id="demo_sample",
            label="Demo",
            settings=_EmptySettings,
            plan=noop_plan,
            run=noop_run,
            verdict=ok_verdict,
            sample=lambda _c, _sc, _s: _EmptySettings(),
            sample_response=_EmptySettings,
        )
        self.assertEqual(op_with_sample.sample_mode, "manual")

        with self.assertRaises(ValueError):
            Operation(
                id="bad_mode",
                label="Bad",
                settings=_EmptySettings,
                plan=noop_plan,
                run=noop_run,
                verdict=ok_verdict,
                sample_mode="preview",
            )

        with self.assertRaises(ValueError):
            Operation(
                id="bad_response",
                label="Bad",
                settings=_EmptySettings,
                plan=noop_plan,
                run=noop_run,
                verdict=ok_verdict,
                sample_response=_EmptySettings,
            )


class ScanFolderViewTests(unittest.TestCase):
    def test_matches_requested_paths_by_name_and_reads_backup_and_duration(self) -> None:
        with TempMediaFolder() as root:
            clip = write_mp4_video(root, "clip.mp4", sample_count=180)
            backup_path_for(clip).write_bytes(b"orig")
            write_media(root, "still.png")
            sound = write_wav(root, "tone.wav")

            view = ScanFolderView(root)
            resolved = view.resolve_paths([str(clip), str(sound)])
            self.assertEqual(resolved, [clip.resolve(), sound.resolve()])

            files = view.files(
                Scope(folder=root, files=resolved, requested=[str(clip), str(sound)])
            )
            by_name = {item.name: item for item in files}
            self.assertEqual(set(by_name), {"clip.mp4", "tone.wav"})
            self.assertTrue(by_name["clip.mp4"].has_backup)
            duration = view.duration_of(by_name["clip.mp4"])
            self.assertIsNotNone(duration)
            assert duration is not None
            self.assertAlmostEqual(duration, 6.0, places=2)
            self.assertNotIn("still.png", by_name)

            all_files = view.files(Scope(folder=root))
            self.assertEqual(
                {item.name for item in all_files}, {"clip.mp4", "still.png", "tone.wav"}
            )
            self.assertEqual(
                view.dimensions_of(next(f for f in all_files if f.name == "still.png")), (64, 48)
            )

    def test_rejects_empty_missing_and_outside_paths(self) -> None:
        with TempMediaFolder() as root:
            outside = write_media(root.parent, "outside.png")
            view = ScanFolderView(root)

            with self.assertRaisesRegex(ValueError, "Select at least one file"):
                view.resolve_paths([])
            with self.assertRaisesRegex(ValueError, "Media file not found"):
                view.resolve_paths([str(root / "missing.png")])
            with self.assertRaisesRegex(ValueError, "outside the selected folder"):
                view.resolve_paths([str(outside)])


class PerFileHelperTests(unittest.TestCase):
    def test_per_file_runs_before_and_records_outcomes(self) -> None:
        with TempMediaFolder() as root:
            a = write_media(root, "a.png")
            b = write_media(root, "b.png")
            seen: list[str] = []
            before_called: list[Path] = []
            undone: list[dict[str, object]] = []
            thought: list[str] = []

            runner = per_file(
                select=lambda _ctx, scope, _s: list(scope.files or []),
                apply=lambda ctx, path, _s, prepared: (
                    seen.append(f"{path.name}:{prepared}"),
                    ctx.undo_journal({"path": str(path)}),
                    ctx.thinking_recorder("low"),
                    FileOutcome.counted("success"),
                )[-1],
                activity="render",
                before=lambda _ctx, scope, _s: before_called.append(scope.folder),
            )
            cancel = threading.Event()
            test_ctx = get_test_context()
            ctx = RunContext(
                run_id="run-1",
                changes=test_ctx.changes,
                compute=test_ctx.compute,
                settings=test_ctx.settings.effective(),
                should_cancel=cancel.is_set,
                on_progress=None,
                slot=lambda _r: nullcontext(),
                undo_journal=undone.append,
                thinking_recorder=thought.append,
                events=test_ctx.events,
                media_cache=test_ctx.media_cache,
                claims=test_ctx.claims,
                db=test_ctx.db,
                revisions=test_ctx.revisions,
                trash=test_ctx.trash,
            )

            result = runner(ctx, Scope(folder=root, files=[a, b]), _EmptySettings(), "prep-val")

        self.assertEqual(before_called, [root])
        self.assertEqual(seen, ["a.png:prep-val", "b.png:prep-val"])
        self.assertEqual(result.total, 2)
        self.assertEqual(result.processed, 2)
        self.assertEqual(result.stats["success"], 2)
        self.assertEqual(len(undone), 2)
        self.assertEqual(thought, ["low", "low"])


if __name__ == "__main__":
    unittest.main()
