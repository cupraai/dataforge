"""Golden plan parity, native operation contracts, and 10k-file timing for review ops."""

from __future__ import annotations

from testing_fixtures import isolate_test_database

isolate_test_database()

import json
import time
import unittest
from contextlib import nullcontext
from pathlib import Path
from typing import Any

from dataforge.assets import stat_cache
from dataforge.assets.probe.dimensions import MediaInfo
from dataforge.engine.folder_view import ScanFolderView
from dataforge.engine.operation import (
    FolderFile,
    Operation,
    PlanContext,
    RunContext,
    Scope,
)
from dataforge.modules.review.operations.check_quality import CHECK_QUALITY_OPERATION
from dataforge.modules.review.operations.find_duplicates import FIND_DUPLICATES_OPERATION
from dataforge.modules.review.quality_findings import (
    current_quality_findings,
    quality_file_path,
)
from dataforge.modules.review.wire import CheckQualityJobSettings, FindDuplicatesJobSettings
from testing_fixtures import TempMediaFolder, get_test_context, write_image

ALL_REVIEW_OPERATIONS: dict[str, Operation[Any]] = {
    "find_duplicates": FIND_DUPLICATES_OPERATION,
    "check_quality": CHECK_QUALITY_OPERATION,
}

_GOLDEN_PATH = Path(__file__).resolve().parents[4] / "testdata" / "golden_job_plans.json"


class _StubFolderView:
    """In-memory ``FolderView`` returning golden fixture metadata in exact fixture order."""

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


def _make_run_context() -> RunContext:
    ctx = get_test_context()
    return RunContext(
        run_id="review-test",
        changes=ctx.changes,
        compute=None,
        settings=ctx.settings.effective(),
        events=ctx.events,
        media_cache=ctx.media_cache,
        claims=ctx.claims,
        db=ctx.db,
        revisions=ctx.revisions,
        trash=ctx.trash,
        should_cancel=lambda: False,
        on_progress=None,
        slot=lambda _resource: nullcontext(),
        undo_journal=lambda _record: None,
        thinking_recorder=lambda _thinking: None,
    )


class ReviewGoldenPlanTests(unittest.TestCase):
    def test_all_11_golden_review_scenarios_match_server_plans(self) -> None:
        golden = json.loads(_GOLDEN_PATH.read_text(encoding="utf-8"))
        files_by_key = golden["files"]
        file_sets = golden["file_sets"]
        scenarios = [s for s in golden["scenarios"] if s["job_type"] in ALL_REVIEW_OPERATIONS]
        self.assertEqual(len(scenarios), 11)

        folder = Path("/dataset")
        for scenario in scenarios:
            with self.subTest(scenario=scenario["id"]):
                op = ALL_REVIEW_OPERATIONS[scenario["job_type"]]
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
                typed = op.settings.model_construct(**raw_settings)
                ctx = PlanContext(
                    folder_view=_StubFolderView(folder, folder_files),
                    settings=get_test_context().settings.effective(),
                )
                plan = op.plan(ctx, Scope(folder=folder), typed)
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


class ReviewOperationContractTests(unittest.TestCase):
    def test_metadata_and_memory_round_trip(self) -> None:
        self.assertEqual(FIND_DUPLICATES_OPERATION.id, "find_duplicates")
        self.assertEqual(FIND_DUPLICATES_OPERATION.label, "Find duplicates")
        self.assertEqual(FIND_DUPLICATES_OPERATION.slot, "cpu")
        self.assertEqual(FIND_DUPLICATES_OPERATION.undo_kind, "none")
        self.assertIsNone(FIND_DUPLICATES_OPERATION.needs)
        self.assertIs(FIND_DUPLICATES_OPERATION.step_settings, FindDuplicatesJobSettings)

        self.assertEqual(CHECK_QUALITY_OPERATION.id, "check_quality")
        self.assertEqual(CHECK_QUALITY_OPERATION.label, "Check quality")
        self.assertEqual(CHECK_QUALITY_OPERATION.slot, "cpu")
        self.assertEqual(CHECK_QUALITY_OPERATION.undo_kind, "none")
        self.assertIsNone(CHECK_QUALITY_OPERATION.needs)
        self.assertIs(CHECK_QUALITY_OPERATION.step_settings, CheckQualityJobSettings)

        folder_key = "/review-memory-test"
        db = get_test_context().db
        assert FIND_DUPLICATES_OPERATION.memory is not None
        FIND_DUPLICATES_OPERATION.memory.save(
            db, folder_key, FindDuplicatesJobSettings(threshold="exact")
        )
        self.assertEqual(
            FIND_DUPLICATES_OPERATION.memory.load(db, folder_key).model_dump(),
            {"threshold": "exact"},
        )

        assert CHECK_QUALITY_OPERATION.memory is not None
        CHECK_QUALITY_OPERATION.memory.save(
            db,
            folder_key,
            CheckQualityJobSettings(
                resolution=768, video_resolution=512, fps=16, min_seconds=2.0, max_seconds=8.0
            ),
        )
        self.assertEqual(
            CHECK_QUALITY_OPERATION.memory.load(db, folder_key).model_dump(),
            {
                "resolution": 768,
                "video_resolution": 512,
                "fps": 16,
                "min_seconds": 2.0,
                "max_seconds": 8.0,
            },
        )

    def test_native_runs_and_verdicts(self) -> None:
        with TempMediaFolder() as root:
            first = write_image(root, "a.png", width=64, height=64, color=(120, 40, 200))
            write_image(root, "b.png", width=64, height=64, color=(120, 40, 200))
            scope = Scope(folder=root)
            ctx = _make_run_context()

            # Find duplicates: hashes then groups identical images.
            dup_settings = FindDuplicatesJobSettings(threshold="exact")
            assert FIND_DUPLICATES_OPERATION.prepare is not None
            FIND_DUPLICATES_OPERATION.prepare(ctx, scope, dup_settings)
            dup_res = FIND_DUPLICATES_OPERATION.run(ctx, scope, dup_settings, None)
            self.assertEqual(dup_res.stats["duplicate"], 2)
            self.assertEqual(dup_res.stats["group"], 1)
            dup_verdict = FIND_DUPLICATES_OPERATION.verdict(dup_res.stats, False)
            self.assertEqual(dup_verdict.status, "completed")
            self.assertTrue(dup_verdict.lets_next_start)

            failed_dup = FIND_DUPLICATES_OPERATION.verdict({"read_error": 1}, False)
            self.assertEqual(failed_dup.status, "failed")
            self.assertFalse(failed_dup.lets_next_start)

            # Check quality: flags low-res image and hides findings once file changes.
            qual_settings = CheckQualityJobSettings(resolution=1024)
            assert CHECK_QUALITY_OPERATION.prepare is not None
            CHECK_QUALITY_OPERATION.prepare(ctx, scope, qual_settings)
            qual_res = CHECK_QUALITY_OPERATION.run(ctx, scope, qual_settings, None)
            self.assertEqual(qual_res.stats["success"], 2)
            self.assertEqual(qual_res.stats["flagged"], 2)
            qual_verdict = CHECK_QUALITY_OPERATION.verdict(qual_res.stats, False)
            self.assertEqual(qual_verdict.status, "completed")
            self.assertTrue(qual_verdict.lets_next_start)
            sidecar = quality_file_path(first)
            sidecar_stat = sidecar.stat()
            first_stat = first.stat()
            self.assertTrue(
                current_quality_findings(
                    sidecar,
                    sidecar_stat.st_mtime_ns,
                    sidecar_stat.st_size,
                    first_stat.st_mtime_ns,
                    first_stat.st_size,
                )
            )

            # Modifying the image invalidates the stamped quality findings.
            write_image(root, "a.png", width=128, height=128, color=(10, 20, 30))
            changed_stat = first.stat()
            self.assertEqual(
                current_quality_findings(
                    sidecar,
                    sidecar_stat.st_mtime_ns,
                    sidecar_stat.st_size,
                    changed_stat.st_mtime_ns,
                    changed_stat.st_size,
                ),
                [],
            )


class ReviewPlanScalePerformanceTests(unittest.TestCase):
    def test_review_plans_for_10000_cached_files_answer_under_200ms(self) -> None:
        stat_cache.clear_caption_cache_for_tests()
        self.addCleanup(stat_cache.clear_caption_cache_for_tests)

        with TempMediaFolder() as root:
            resolved_root = root.resolve()
            for index in range(10_000):
                if index < 2_000:
                    path = resolved_root / f"clip_{index:05d}.mp4"
                    path.write_bytes(b"")
                    stat = path.stat()
                    duration = 12.0 if index < 1_000 else 4.0
                    stat_cache.cached_by_stat(
                        "media-info",
                        path,
                        stat.st_mtime_ns,
                        stat.st_size,
                        lambda d=duration: MediaInfo(width=1280, height=720, duration=d),
                        MediaInfo,
                    )
                else:
                    path = resolved_root / f"img_{index:05d}.png"
                    path.write_bytes(b"")
                    stat = path.stat()
                    width = 512 if index < 5_000 else 1024
                    stat_cache.cached_by_stat(
                        "media-info",
                        path,
                        stat.st_mtime_ns,
                        stat.st_size,
                        lambda w=width: MediaInfo(width=w, height=w, duration=None),
                        MediaInfo,
                    )

            ctx = PlanContext(
                folder_view=ScanFolderView(resolved_root),
                settings=get_test_context().settings.effective(),
            )
            scope = Scope(folder=resolved_root)

            # Warm folder_view + dimensions/duration lookup cache.
            FIND_DUPLICATES_OPERATION.plan(ctx, scope, FindDuplicatesJobSettings())
            CHECK_QUALITY_OPERATION.plan(ctx, scope, CheckQualityJobSettings())

            started = time.perf_counter()
            dup_plan = FIND_DUPLICATES_OPERATION.plan(ctx, scope, FindDuplicatesJobSettings())
            dup_ms = (time.perf_counter() - started) * 1000.0
            self.assertEqual(len(dup_plan.files), 10_000)
            self.assertEqual(dup_plan.action_count, 10_000)
            self.assertLess(
                dup_ms, 200.0, f"find_duplicates 10k plan took {dup_ms:.1f} ms (budget: < 200 ms)"
            )

            started = time.perf_counter()
            qual_plan = CHECK_QUALITY_OPERATION.plan(ctx, scope, CheckQualityJobSettings())
            qual_ms = (time.perf_counter() - started) * 1000.0
            self.assertEqual(len(qual_plan.files), 10_000)
            self.assertEqual(qual_plan.action_count, 10_000)
            self.assertEqual(
                {entry.key: entry.count for entry in qual_plan.legend},
                {"write": 6_000, "small": 3_000, "length": 1_000},
            )
            self.assertLess(
                qual_ms, 200.0, f"check_quality 10k plan took {qual_ms:.1f} ms (budget: < 200 ms)"
            )


if __name__ == "__main__":
    unittest.main()
