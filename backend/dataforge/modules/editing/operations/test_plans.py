"""Golden plan parity, native operation contracts, and 10k-file timing for editing ops."""

from __future__ import annotations

from testing_fixtures import isolate_test_database

isolate_test_database()

import gc
import json
import time
import unittest
from contextlib import nullcontext
from pathlib import Path
from typing import Any
from unittest.mock import MagicMock, patch

from dataforge.assets import stat_cache
from dataforge.assets.edit_state import original_path_for
from dataforge.assets.probe.dimensions import MediaInfo
from dataforge.engine.folder_view import ScanFolderView
from dataforge.engine.operation import (
    FolderFile,
    Operation,
    PlanContext,
    PlanServices,
    RunContext,
    Scope,
)
from dataforge.modules.editing.operations.auto_adjust import AUTO_ADJUST_OPERATION
from dataforge.modules.editing.operations.resize import RESIZE_OPERATION
from dataforge.modules.editing.operations.split_video import SPLIT_VIDEO_OPERATION
from dataforge.modules.editing.operations.strip_metadata import STRIP_METADATA_OPERATION
from dataforge.modules.editing.operations.watermark import WATERMARK_OPERATION
from dataforge.modules.editing.wire import (
    AutoAdjustRunSettings,
    ColorAdjust,
    ImageEditSpec,
    ResizePreviewResponse,
    ResizeRunSettings,
    SplitVideoJobSettings,
    StripMetadataJobSettings,
    VideoEditSpec,
    WatermarkJobSettings,
)
from dataforge.platform.wire import SizeFit
from testing_fixtures import (
    TempMediaFolder,
    create_test_changes,
    get_test_context,
    write_edit_backup,
    write_edit_spec,
    write_image,
)

ALL_EDITING_OPERATIONS: dict[str, Operation[Any]] = {
    "auto_adjust": AUTO_ADJUST_OPERATION,
    "resize": RESIZE_OPERATION,
    "split_video": SPLIT_VIDEO_OPERATION,
    "watermark": WATERMARK_OPERATION,
    "strip_metadata": STRIP_METADATA_OPERATION,
}

_GOLDEN_PATH = Path(__file__).resolve().parents[4] / "testdata" / "golden_job_plans.json"


class _OrderedFolderView:
    """``FolderView`` returning real on-disk paths with golden metadata in fixture order."""

    def __init__(self, folder: Path, items: list[FolderFile]) -> None:
        self._folder = folder
        self._items = items

    @property
    def folder(self) -> Path:
        return self._folder

    def files(self, scope: Scope) -> list[FolderFile]:
        if scope.files is None:
            return list(self._items)
        wanted = {path.resolve() for path in scope.files}
        return [item for item in self._items if item.path.resolve() in wanted]

    def resolve_paths(self, _requested: list[str] | None) -> list[Path] | None:
        return None

    def duration_of(self, item: FolderFile) -> float | None:
        return item.duration

    def dimensions_of(self, item: FolderFile) -> tuple[int, int] | None:
        if item.width is None or item.height is None:
            return None
        return (item.width, item.height)


def _materialize_editing_folder(
    root: Path,
    raw_items: list[dict[str, Any]],
    folder_name: str,
    resize_preview: dict[str, Any] | None,
) -> tuple[Path, list[FolderFile]]:
    target = root / folder_name if folder_name in ("clips", "watermarked") else root
    target.mkdir(exist_ok=True)
    sources = (resize_preview or {}).get("sources", {})

    folder_files: list[FolderFile] = []
    for item in raw_items:
        name = item["name"]
        media_path = target / name
        media_path.write_bytes(b"")
        stat = media_path.stat()
        folder_files.append(
            FolderFile(
                name=name,
                path=media_path,
                media_type=item["media_type"],
                mtime=stat.st_mtime,
                mtime_ns=stat.st_mtime_ns,
                size=item["size"],
                has_backup=item["has_backup"],
                duration=item["duration"],
                width=item["width"],
                height=item["height"],
            )
        )
        if name in sources:
            src = sources[name]
            write_edit_backup(media_path)
            orig = original_path_for(media_path)
            orig_stat = orig.stat()
            orig_w, orig_h = src["width"], src["height"]
            fit = SizeFit.model_validate(src["fit"]) if src.get("fit") else None
            if item["media_type"] == "video":
                write_edit_spec(
                    media_path,
                    VideoEditSpec(
                        fit=fit,
                        scale=src.get("scale", 1.0),
                        frame_rate=src.get("frame_rate"),
                    ),
                )
                stat_cache.cached_by_stat(
                    "resize-source",
                    orig,
                    orig_stat.st_mtime_ns,
                    orig_stat.st_size,
                    lambda s=(orig_w, orig_h): s,
                    lambda: None,
                )
            else:
                write_edit_spec(
                    media_path,
                    ImageEditSpec(fit=fit, scale=src.get("scale", 1.0)),
                )
                stat_cache.cached_by_stat(
                    "media-info",
                    orig,
                    orig_stat.st_mtime_ns,
                    orig_stat.st_size,
                    lambda s=(orig_w, orig_h): MediaInfo(width=s[0], height=s[1], duration=None),
                    MediaInfo,
                )

    return target, folder_files


class EditingGoldenPlanTests(unittest.TestCase):
    def setUp(self) -> None:
        stat_cache.clear_caption_cache_for_tests()
        self.addCleanup(stat_cache.clear_caption_cache_for_tests)

    def test_all_34_golden_editing_scenarios_match_server_plans(self) -> None:
        golden = json.loads(_GOLDEN_PATH.read_text(encoding="utf-8"))
        files_by_key = golden["files"]
        file_sets = golden["file_sets"]
        scenarios = [s for s in golden["scenarios"] if s["job_type"] in ALL_EDITING_OPERATIONS]
        self.assertEqual(len(scenarios), 34)

        for scenario in scenarios:
            scenario_id = scenario["id"]
            job_type = scenario["job_type"]
            op = ALL_EDITING_OPERATIONS[job_type]
            raw_input = scenario["input"]
            context = raw_input["context"]
            preview = raw_input.get("preview")
            expected = scenario["expected"]

            with self.subTest(scenario=scenario_id), TempMediaFolder() as root:
                raw_items = [files_by_key[key] for key in file_sets[raw_input["file_set"]]]
                target, folder_files = _materialize_editing_folder(
                    root,
                    raw_items,
                    context.get("folder_name", "dataset"),
                    (preview or {}).get("resize"),
                )
                # Construct directly so out-of-range golden scenarios also exercise plan().
                typed = op.settings.model_construct(**raw_input["settings"])
                services = PlanServices(
                    watermark_image_ready=bool(context.get("watermark_image_ready"))
                )
                ctx = PlanContext(
                    folder_view=_OrderedFolderView(target, folder_files),
                    settings=get_test_context().settings.effective(),
                    services=services,
                )
                scope = Scope(folder=target, as_step=bool(context.get("editing_step")))
                plan = op.plan(ctx, scope, typed)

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


class EditingOperationContractTests(unittest.TestCase):
    def test_metadata_and_memory_contracts(self) -> None:
        expected_meta = {
            "auto_adjust": ("Auto-adjust", "cpu", "originals", "none", None, False),
            "resize": ("Resize", "cpu", "originals", "preview", ResizePreviewResponse, True),
            "split_video": ("Split into clips", "cpu", "none", "none", None, True),
            "watermark": ("Watermark", "cpu", "none", "none", None, True),
            "strip_metadata": ("Strip metadata", None, "irreversible", "none", None, False),
        }
        for op_id, (
            label,
            slot,
            undo_kind,
            sample_mode,
            sample_resp,
            has_mem,
        ) in expected_meta.items():
            op = ALL_EDITING_OPERATIONS[op_id]
            with self.subTest(op=op_id):
                self.assertEqual(op.id, op_id)
                self.assertEqual(op.label, label)
                self.assertEqual(op.slot, slot)
                self.assertEqual(op.undo_kind, undo_kind)
                self.assertIsNone(op.needs)
                self.assertEqual(op.sample_mode, sample_mode)
                self.assertIs(op.sample_response, sample_resp)
                self.assertEqual(op.memory is not None, has_mem)
                self.assertIsNotNone(op.step_settings)

        folder_key = "/editing-memory-test"
        db = get_test_context().db
        assert RESIZE_OPERATION.memory is not None
        RESIZE_OPERATION.memory.save(
            db,
            folder_key,
            ResizeRunSettings(
                megapixels=1.5, multiple=16, mode="both", frame_rate=24, reset_size=True
            ),
        )
        loaded_resize = RESIZE_OPERATION.memory.load(db, folder_key).model_dump()
        self.assertEqual(
            loaded_resize,
            {"megapixels": 1.5, "multiple": 16, "mode": "both", "frame_rate": 24},
        )
        self.assertNotIn("reset_size", loaded_resize)

        assert SPLIT_VIDEO_OPERATION.memory is not None
        SPLIT_VIDEO_OPERATION.memory.save(
            db, folder_key, SplitVideoJobSettings(mode="interval", interval_seconds=4.0)
        )
        self.assertEqual(
            SPLIT_VIDEO_OPERATION.memory.load(db, folder_key).model_dump()["interval_seconds"], 4.0
        )

        assert WATERMARK_OPERATION.memory is not None
        WATERMARK_OPERATION.memory.save(
            db, folder_key, WatermarkJobSettings(text="Sample Studio", opacity=75)
        )
        self.assertEqual(
            WATERMARK_OPERATION.memory.load(db, folder_key).model_dump()["text"], "Sample Studio"
        )

    def test_auto_adjust_forwards_ctx_compute_and_resize_sample_and_verdicts(self) -> None:
        fake_compute = MagicMock()
        app_ctx = get_test_context()
        ctx = RunContext(
            run_id="edit-test",
            changes=create_test_changes(),
            compute=fake_compute,
            settings=app_ctx.settings.effective(),
            events=app_ctx.events,
            media_cache=app_ctx.media_cache,
            claims=app_ctx.claims,
            db=app_ctx.db,
            revisions=app_ctx.revisions,
            trash=app_ctx.trash,
            should_cancel=lambda: False,
            on_progress=None,
            slot=lambda _resource: nullcontext(),
            undo_journal=lambda _r: None,
            thinking_recorder=lambda _t: None,
        )

        with TempMediaFolder() as root:
            photo = write_image(root, "scene.png", width=128, height=128)
            scope = Scope(folder=root)

            # Auto-adjust forwards ctx.compute as pool= to suggest_image_adjust.
            with patch(
                "dataforge.modules.editing.operations.auto_adjust.suggest_image_adjust",
                return_value=ColorAdjust(exposure=0.2),
            ) as suggest:
                assert AUTO_ADJUST_OPERATION.prepare is not None
                prepared = AUTO_ADJUST_OPERATION.prepare(ctx, scope, AutoAdjustRunSettings())
                res = AUTO_ADJUST_OPERATION.run(ctx, scope, AutoAdjustRunSettings(), prepared)

            self.assertEqual(res.stats["success"], 1)
            self.assertIs(suggest.call_args.kwargs["pool"], fake_compute)
            self.assertEqual(AUTO_ADJUST_OPERATION.verdict(res.stats, False).status, "completed")

            # Resize sample returns typed ResizePreviewResponse for the edited file.
            assert RESIZE_OPERATION.sample is not None
            sample = RESIZE_OPERATION.sample(ctx, scope, ResizeRunSettings())
            self.assertIsInstance(sample, ResizePreviewResponse)
            assert isinstance(sample, ResizePreviewResponse)
            self.assertIn(str(photo), sample.sources)
            self.assertEqual(sample.sources[str(photo)].width, 128)

            # Strip metadata runs natively and completes cleanly.
            assert STRIP_METADATA_OPERATION.prepare is not None
            strip_prepared = STRIP_METADATA_OPERATION.prepare(
                ctx, scope, StripMetadataJobSettings()
            )
            strip_res = STRIP_METADATA_OPERATION.run(
                ctx, scope, StripMetadataJobSettings(), strip_prepared
            )
            self.assertEqual(strip_res.stats["success"], 1)
            self.assertEqual(
                STRIP_METADATA_OPERATION.verdict(strip_res.stats, False).status, "completed"
            )

            # Split video verdict carries skipped-clip warning and failure message.
            split_warn = SPLIT_VIDEO_OPERATION.verdict({"success": 1, "skipped": 1}, False)
            self.assertEqual(split_warn.status, "completed")
            self.assertIn("shortest clip", split_warn.warning or "")
            split_fail = SPLIT_VIDEO_OPERATION.verdict({"ffmpeg_error": 1}, False)
            self.assertEqual(split_fail.status, "failed")
            self.assertFalse(split_fail.lets_next_start)


class EditingPlanScalePerformanceTests(unittest.TestCase):
    def test_editing_plans_for_10000_cached_files_answer_under_200ms(self) -> None:
        stat_cache.clear_caption_cache_for_tests()
        self.addCleanup(stat_cache.clear_caption_cache_for_tests)

        with TempMediaFolder() as root:
            resolved_root = root.resolve()
            for index in range(10_000):
                if index < 2_000:
                    path = resolved_root / f"clip_{index:05d}.mp4"
                    path.write_bytes(b"")
                    stat = path.stat()
                    stat_cache.cached_by_stat(
                        "media-info",
                        path,
                        stat.st_mtime_ns,
                        stat.st_size,
                        lambda: MediaInfo(width=1920, height=1080, duration=6.0),
                        MediaInfo,
                    )
                else:
                    path = resolved_root / f"img_{index:05d}.png"
                    path.write_bytes(b"")
                    stat = path.stat()
                    stat_cache.cached_by_stat(
                        "media-info",
                        path,
                        stat.st_mtime_ns,
                        stat.st_size,
                        lambda: MediaInfo(width=2048, height=1536, duration=None),
                        MediaInfo,
                    )

            ctx = PlanContext(
                folder_view=ScanFolderView(resolved_root),
                settings=get_test_context().settings.effective(),
                services=PlanServices(watermark_image_ready=True),
            )
            scope = Scope(folder=resolved_root)

            cases: list[tuple[str, Operation[Any], Any, int]] = [
                ("auto_adjust", AUTO_ADJUST_OPERATION, AutoAdjustRunSettings(), 10_000),
                ("resize", RESIZE_OPERATION, ResizeRunSettings(), 10_000),
                ("split_video", SPLIT_VIDEO_OPERATION, SplitVideoJobSettings(), 2_000),
                (
                    "watermark",
                    WATERMARK_OPERATION,
                    WatermarkJobSettings(text="Sample Studio"),
                    10_000,
                ),
                ("strip_metadata", STRIP_METADATA_OPERATION, StripMetadataJobSettings(), 10_000),
            ]

            # Warm folder_view + dimension cache, then clear warmup garbage before timing.
            for _name, op, settings, _expected in cases:
                op.plan(ctx, scope, settings)
            gc.collect()

            for name, op, settings, expected_actions in cases:
                with self.subTest(op=name):
                    gc.collect()
                    started = time.perf_counter()
                    plan = op.plan(ctx, scope, settings)
                    elapsed_ms = (time.perf_counter() - started) * 1000.0
                    self.assertEqual(len(plan.files), 10_000)
                    self.assertEqual(plan.action_count, expected_actions)
                    self.assertLess(
                        elapsed_ms,
                        200.0,
                        f"{name} 10,000-file plan took {elapsed_ms:.1f} ms (budget: < 200 ms)",
                    )


if __name__ == "__main__":
    unittest.main()
