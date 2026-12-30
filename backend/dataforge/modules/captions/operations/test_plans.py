"""Golden plan parity, native operation contracts, and 10k-file timing for caption ops."""

from __future__ import annotations

from testing_fixtures import isolate_test_database

isolate_test_database()

import json
import unittest
from contextlib import contextmanager, nullcontext
from pathlib import Path
from typing import Any
from unittest.mock import patch

from dataforge.assets.constants import (
    CAPTION_BACKUP_DIR_NAME,
    CAPTION_RULES_FILENAME,
    SYSPROMPT_FILENAME,
)
from dataforge.engine.folder_view import ScanFolderView
from dataforge.engine.operation import (
    FolderFile,
    Operation,
    PlanContext,
    PlanServices,
    RunContext,
    Scope,
    ServiceState,
)
from dataforge.modules.captions.operations.auto_caption import AUTO_CAPTION_OPERATION
from dataforge.modules.captions.operations.backup_captions import BACKUP_CAPTIONS_OPERATION
from dataforge.modules.captions.operations.check_caption_rules import CHECK_CAPTION_RULES_OPERATION
from dataforge.modules.captions.operations.edit_captions import EDIT_CAPTIONS_OPERATION
from dataforge.modules.captions.operations.replace_captions import (
    REPLACE_CAPTIONS_OPERATION,
    PatternTooSlowError,
)
from dataforge.modules.captions.operations.restore_captions import RESTORE_CAPTIONS_OPERATION
from dataforge.modules.captions.operations.set_captions import SET_CAPTIONS_OPERATION
from dataforge.modules.captions.operations.verify_captions import VERIFY_CAPTIONS_OPERATION
from dataforge.modules.captions.wire import (
    AutoCaptionJobSettings,
    BackupCaptionsRunSettings,
    CheckCaptionRulesJobSettings,
    EditCaptionsPreviewResponse,
    EditCaptionsRunSettings,
    ReplaceCaptionsPreviewResponse,
    ReplaceCaptionsRunSettings,
    RestoreCaptionsJobSettings,
    SetCaptionsRunSettings,
    VerifyCaptionsJobSettings,
)
from dataforge.platform.model_server.client import ModelSettings
from testing_fixtures import (
    TempMediaFolder,
    clear_stat_cache,
    get_test_context,
    write_image,
    write_media,
    write_txt_caption,
)


def _settings():
    return get_test_context().settings.effective()


ALL_CAPTION_OPERATIONS: dict[str, Operation[Any]] = {
    "auto_caption": AUTO_CAPTION_OPERATION,
    "set_captions": SET_CAPTIONS_OPERATION,
    "replace_captions": REPLACE_CAPTIONS_OPERATION,
    "edit_captions": EDIT_CAPTIONS_OPERATION,
    "verify_captions": VERIFY_CAPTIONS_OPERATION,
    "check_caption_rules": CHECK_CAPTION_RULES_OPERATION,
    "backup_captions": BACKUP_CAPTIONS_OPERATION,
    "restore_captions": RESTORE_CAPTIONS_OPERATION,
}

_GOLDEN_PATH = Path(__file__).resolve().parents[4] / "testdata" / "golden_job_plans.json"
_VALID_SYSPROMPT = "# Caption instructions\nDescribe every scene factually.\n"
_VALID_RULES = "words:\n  min: 3\n"


class _OrderedFolderView:
    """``FolderView`` returning real on-disk paths in golden fixture order."""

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


def _vision_state(context: dict[str, Any]) -> ServiceState:
    if context.get("vision_unreachable"):
        return "offline"
    if context.get("vision_ready", True):
        return "ready"
    return "checking"


def _materialize_fixture_folder(
    root: Path,
    raw_items: list[dict[str, Any]],
    context: dict[str, Any],
    preview: dict[str, Any] | None,
) -> list[FolderFile]:
    """Create real media placeholders, caption sidecars, instruction files, and backups."""
    if context.get("sysprompt_ready", True):
        (root / SYSPROMPT_FILENAME).write_text(_VALID_SYSPROMPT, encoding="utf-8")
    if context.get("rules_ready", True):
        (root / CAPTION_RULES_FILENAME).write_text(_VALID_RULES, encoding="utf-8")

    folder_files: list[FolderFile] = []
    written_stems: set[str] = set()
    by_name: dict[str, dict[str, Any]] = {}
    for item in raw_items:
        name = item["name"]
        by_name[name] = item
        media_path = root / name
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

        stem = media_path.stem
        if stem in written_stems or not item["has_caption_file"]:
            continue
        written_stems.add(stem)
        ext = item["caption_extension"] or ".txt"
        sidecar = root / f"{stem}{ext}"
        status = item["caption_status"]
        if status == "unreadable":
            sidecar.write_bytes(b"\xff\xfe invalid utf-8")
        elif status == "empty":
            sidecar.write_text("   \n", encoding="utf-8")
        else:
            sidecar.write_text(item["description"] or "", encoding="utf-8")

    if context.get("has_caption_backup"):
        backup_dir = root / CAPTION_BACKUP_DIR_NAME
        backup_dir.mkdir(exist_ok=True)
        restore_preview = (preview or {}).get("restore_captions")
        if restore_preview is not None:
            for sample in restore_preview["samples"]:
                stem = Path(sample["file"]).stem
                (backup_dir / f"{stem}.txt").write_text(sample["backup"], encoding="utf-8")
            for unchanged_name in restore_preview["unchanged_files"]:
                item = by_name[unchanged_name]
                stem = Path(unchanged_name).stem
                ext = item["caption_extension"] or ".txt"
                (backup_dir / f"{stem}{ext}").write_text(
                    item["description"] or "", encoding="utf-8"
                )
            for idx in range(restore_preview["orphaned"]):
                (backup_dir / f"orphan_{idx}.txt").write_text(
                    f"Orphaned caption {idx}.", encoding="utf-8"
                )
            if not list(backup_dir.iterdir()):
                # Keep the backup non-empty for empty-selection scenarios.
                (backup_dir / "other_folder_file.txt").write_text("Backed up.", encoding="utf-8")
        else:
            (backup_dir / "placeholder.txt").write_text("Backed up.", encoding="utf-8")

    return folder_files


def _plan_ticks(plan: Any) -> list[dict[str, Any]]:
    legend_by_key = {entry.key: entry for entry in plan.legend}
    return [
        {
            "name": entry.name,
            "tone": legend_by_key[entry.effect].tone,
            "active": legend_by_key[entry.effect].active,
            "height": 0.95 if legend_by_key[entry.effect].active else 0.35,
            "detail": entry.text or legend_by_key[entry.effect].label,
        }
        for entry in plan.files
    ]


def _plan_legend(plan: Any) -> list[dict[str, Any]]:
    return [
        {
            "key": entry.key,
            "tone": entry.tone,
            "label": entry.label,
            "count": entry.count,
        }
        for entry in plan.legend
    ]


def _make_run_context(
    *,
    undo_records: list[dict[str, object]] | None = None,
    thinking_values: list[str] | None = None,
) -> RunContext:
    ctx = get_test_context()
    return RunContext(
        run_id="test-run",
        changes=ctx.changes,
        compute=ctx.compute,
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
        undo_journal=undo_records.append if undo_records is not None else lambda _r: None,
        thinking_recorder=thinking_values.append
        if thinking_values is not None
        else lambda _t: None,
    )


class CaptionGoldenPlanTests(unittest.TestCase):
    def setUp(self) -> None:
        clear_stat_cache()
        self.addCleanup(clear_stat_cache)

    def test_all_44_golden_caption_scenarios_match_server_plans(self) -> None:
        golden = json.loads(_GOLDEN_PATH.read_text(encoding="utf-8"))
        files_by_key = golden["files"]
        file_sets = golden["file_sets"]
        scenarios = [s for s in golden["scenarios"] if s["job_type"] in ALL_CAPTION_OPERATIONS]
        self.assertEqual(len(scenarios), 44)

        # Client-only pre-preview heuristic cases where server plan() computes true captions.
        client_loading_auto_caption = {
            "auto_caption/loading_fallback",
            "auto_caption/missing_sysprompt",
            "auto_caption/vision_unreachable",
            "auto_caption/vision_checking",
            "auto_caption/editing_step_bypasses_server_checks",
        }

        for scenario in scenarios:
            scenario_id = scenario["id"]
            job_type = scenario["job_type"]
            op = ALL_CAPTION_OPERATIONS[job_type]
            raw_input = scenario["input"]
            context = raw_input["context"]
            preview = raw_input.get("preview")
            expected = scenario["expected"]

            with self.subTest(scenario=scenario_id), TempMediaFolder() as root:
                raw_items = [files_by_key[key] for key in file_sets[raw_input["file_set"]]]
                folder_files = _materialize_fixture_folder(root, raw_items, context, preview)
                typed = op.settings.model_validate(raw_input["settings"])

                scope_files = [] if raw_input["file_set"] == "empty" else None
                scope = Scope(
                    folder=root,
                    files=scope_files,
                    as_step=bool(context.get("editing_step")),
                )
                ctx = PlanContext(
                    folder_view=_OrderedFolderView(root, folder_files),
                    settings=_settings(),
                    services=PlanServices(vision=_vision_state(context)),
                )
                plan = op.plan(ctx, scope, typed)

                expected_problem = (
                    expected["problems"][0]["message"] if expected["problems"] else None
                )
                self.assertEqual(plan.makes, expected["makes"])
                self.assertEqual(plan.generates, expected["generates"])
                self.assertEqual(plan.verb, expected["verb"])

                if scenario_id == "restore_captions/preview_error_fallback":
                    # Client-only HTTP-error fallback; server computes the true disk plan.
                    self.assertEqual(plan.problem, expected_problem)
                    self.assertEqual(plan.action_count, 0)
                    continue

                self.assertEqual(plan.note, expected["note"])

                if scenario_id == "replace_captions/server_invalid_regex":
                    # Real backend ``regex`` reports the exact error position (9 vs synthetic 0).
                    self.assertIsNotNone(plan.problem)
                    assert plan.problem is not None
                    self.assertTrue(
                        plan.problem.startswith(
                            "Invalid regular expression: unterminated character set"
                        )
                    )
                    self.assertEqual(plan.action_count, expected["action_count"])
                    self.assertEqual(_plan_legend(plan), expected["legend"])
                    self.assertEqual(_plan_ticks(plan), expected["ticks"])
                    continue

                self.assertEqual(plan.problem, expected_problem)

                if scenario_id == "edit_captions/default":
                    # Section 5 shared-stem fix (shared_valley.{png,jpg} counts once: 8 not 9).
                    self.assertEqual(plan.action_count, 8)
                    self.assertEqual(
                        _plan_legend(plan),
                        [
                            {"key": "write", "tone": "run", "label": "Rewrite", "count": 8},
                            {
                                "key": "keep",
                                "tone": "dim",
                                "label": "Skip, no caption",
                                "count": 12,
                            },
                            {"key": "audio", "tone": "dim", "label": "Skip, audio", "count": 2},
                        ],
                    )
                    self.assertEqual(_plan_ticks(plan), expected["ticks"])
                    continue

                if scenario_id == "backup_captions/default":
                    # Section 5 shared-stem fix (shared_valley.{png,jpg} counts once: 10 not 11).
                    self.assertEqual(plan.action_count, 10)
                    self.assertEqual(
                        _plan_legend(plan),
                        [
                            {"key": "write", "tone": "run", "label": "Copy", "count": 10},
                            {
                                "key": "skip",
                                "tone": "dim",
                                "label": "Skip, no caption",
                                "count": 10,
                            },
                            {"key": "audio", "tone": "dim", "label": "Skip, audio", "count": 2},
                        ],
                    )
                    self.assertEqual(_plan_ticks(plan), expected["ticks"])
                    continue

                if scenario_id == "restore_captions/with_preview_and_orphan":
                    # Section 5 shared-stem fix: both shared_valley siblings match the backup.
                    self.assertEqual(plan.action_count, 2)
                    self.assertEqual(
                        _plan_legend(plan),
                        [
                            {"key": "write", "tone": "run", "label": "Restore", "count": 2},
                            {
                                "key": "keep",
                                "tone": "dim",
                                "label": "Same as the backup",
                                "count": 2,
                            },
                            {
                                "key": "skip",
                                "tone": "dim",
                                "label": "Not in the backup",
                                "count": 16,
                            },
                            {"key": "audio", "tone": "dim", "label": "Skip, audio", "count": 2},
                        ],
                    )
                    ticks = {tick["name"]: tick["detail"] for tick in _plan_ticks(plan)}
                    self.assertEqual(ticks["shared_valley.png"], "Same as the backup")
                    self.assertEqual(ticks["shared_valley.jpg"], "Same as the backup")
                    self.assertEqual(ticks["meadow_dawn.jpg"], "Restore")
                    self.assertEqual(ticks["alpine_peak.png"], "Restore")
                    continue

                if scenario_id in client_loading_auto_caption:
                    # Server always knows draft lengths (never falls back to client heuristic).
                    if scenario_id == "auto_caption/loading_fallback":
                        self.assertEqual(plan.action_count, 11)
                        self.assertEqual(
                            {entry.key: entry.count for entry in plan.legend},
                            {
                                "from_scratch": 7,
                                "draft": 4,
                                "keep": 1,
                                "unsupported": 8,
                                "audio": 2,
                            },
                        )
                    else:
                        # no_audio has 3 uncaptioned + 1 short draft (meadow_dawn.jpg).
                        self.assertEqual(plan.action_count, 4)
                        self.assertEqual(
                            {entry.key: entry.count for entry in plan.legend},
                            {"from_scratch": 3, "draft": 1, "keep": 0},
                        )
                    continue

                self.assertEqual(plan.action_count, expected["action_count"])
                self.assertEqual(_plan_legend(plan), expected["legend"])
                self.assertEqual(_plan_ticks(plan), expected["ticks"])
                legend_by_key = {entry.key: entry for entry in plan.legend}
                active_files = [
                    entry.name for entry in plan.files if legend_by_key[entry.effect].active
                ]
                self.assertEqual(active_files, expected["active_files"])


class CaptionOperationContractTests(unittest.TestCase):
    def setUp(self) -> None:
        clear_stat_cache()
        self.addCleanup(clear_stat_cache)

    def test_all_eight_operations_declare_expected_metadata(self) -> None:
        self.assertEqual(len(ALL_CAPTION_OPERATIONS), 8)
        expected_meta = {
            "auto_caption": ("Auto-caption", "undo", "vision", "none", None),
            "set_captions": ("Set captions", "undo", None, "none", None),
            "replace_captions": (
                "Find & replace",
                "undo",
                None,
                "preview",
                ReplaceCaptionsPreviewResponse,
            ),
            "edit_captions": (
                "Edit captions",
                "undo",
                "vision",
                "manual",
                EditCaptionsPreviewResponse,
            ),
            "verify_captions": ("Verify captions", "none", "vision", "none", None),
            "check_caption_rules": ("Lint captions", "none", None, "none", None),
            "backup_captions": ("Backup captions", "none", None, "none", None),
            "restore_captions": ("Restore captions", "undo", None, "none", None),
        }
        for op_id, (label, undo_kind, needs, sample_mode, sample_resp) in expected_meta.items():
            op = ALL_CAPTION_OPERATIONS[op_id]
            with self.subTest(op=op_id):
                self.assertEqual(op.id, op_id)
                self.assertEqual(op.label, label)
                self.assertEqual(op.undo_kind, undo_kind)
                self.assertEqual(op.undo is not None, undo_kind == "undo")
                self.assertEqual(op.needs, needs)
                self.assertEqual(op.slot, "vision" if needs == "vision" else None)
                self.assertEqual(op.sample_mode, sample_mode)
                self.assertIs(op.sample_response, sample_resp)
                self.assertIsNotNone(op.step_settings)

        self.assertEqual(
            AUTO_CAPTION_OPERATION.instruction_files(AutoCaptionJobSettings()),
            frozenset({SYSPROMPT_FILENAME}),
        )
        self.assertEqual(
            CHECK_CAPTION_RULES_OPERATION.instruction_files(CheckCaptionRulesJobSettings()),
            frozenset({CAPTION_RULES_FILENAME}),
        )
        self.assertEqual(
            EDIT_CAPTIONS_OPERATION.instruction_files(
                EditCaptionsRunSettings(sysprompt_placement="off")
            ),
            frozenset(),
        )
        self.assertEqual(
            EDIT_CAPTIONS_OPERATION.instruction_files(
                EditCaptionsRunSettings(sysprompt_placement="before")
            ),
            frozenset({SYSPROMPT_FILENAME}),
        )
        self.assertEqual(
            VERIFY_CAPTIONS_OPERATION.instruction_files(
                VerifyCaptionsJobSettings(sysprompt_placement="after")
            ),
            frozenset({SYSPROMPT_FILENAME}),
        )

    def test_scan_folder_view_works_for_all_eight_plans(self) -> None:
        with TempMediaFolder() as root:
            first = write_image(root, "alpha.png")
            write_image(root, "alpha.jpg")
            write_image(root, "beta.png")
            write_txt_caption(first, "A sunlit ridge at dawn.")
            (root / SYSPROMPT_FILENAME).write_text(_VALID_SYSPROMPT, encoding="utf-8")
            (root / CAPTION_RULES_FILENAME).write_text(_VALID_RULES, encoding="utf-8")
            backup_dir = root / CAPTION_BACKUP_DIR_NAME
            backup_dir.mkdir()
            (backup_dir / "alpha.txt").write_text("An older ridge caption.", encoding="utf-8")

            ctx = PlanContext(
                folder_view=ScanFolderView(root),
                settings=_settings(),
                services=PlanServices(vision="ready"),
            )
            scope = Scope(folder=root)

            self.assertEqual(
                AUTO_CAPTION_OPERATION.plan(ctx, scope, AutoCaptionJobSettings()).action_count, 2
            )
            self.assertEqual(
                SET_CAPTIONS_OPERATION.plan(
                    ctx, scope, SetCaptionsRunSettings(caption="New caption.")
                ).action_count,
                1,
            )
            self.assertEqual(
                REPLACE_CAPTIONS_OPERATION.plan(
                    ctx, scope, ReplaceCaptionsRunSettings(search="ridge", replacement="peak")
                ).action_count,
                1,
            )
            self.assertEqual(
                EDIT_CAPTIONS_OPERATION.plan(
                    ctx, scope, EditCaptionsRunSettings(instruction="Shorten.")
                ).action_count,
                1,
            )
            self.assertEqual(
                VERIFY_CAPTIONS_OPERATION.plan(
                    ctx, scope, VerifyCaptionsJobSettings()
                ).action_count,
                2,
            )
            self.assertEqual(
                CHECK_CAPTION_RULES_OPERATION.plan(
                    ctx, scope, CheckCaptionRulesJobSettings()
                ).action_count,
                2,
            )
            self.assertEqual(
                BACKUP_CAPTIONS_OPERATION.plan(
                    ctx, scope, BackupCaptionsRunSettings(overwrite=False)
                ).action_count,
                0,
            )
            self.assertEqual(
                BACKUP_CAPTIONS_OPERATION.plan(
                    ctx, scope, BackupCaptionsRunSettings(overwrite=True)
                ).action_count,
                1,
            )
            self.assertEqual(
                RESTORE_CAPTIONS_OPERATION.plan(
                    ctx, scope, RestoreCaptionsJobSettings()
                ).action_count,
                1,
            )

    def test_memory_strips_never_remembered_run_flags(self) -> None:
        folder_key = "/memory-test-folder"
        db = get_test_context().db
        assert SET_CAPTIONS_OPERATION.memory is not None
        SET_CAPTIONS_OPERATION.memory.save(
            db,
            folder_key,
            SetCaptionsRunSettings(
                caption="Remember me.", caption_format="ideogram", overwrite=True
            ),
        )
        loaded_set = SET_CAPTIONS_OPERATION.memory.load(db, folder_key).model_dump()
        self.assertEqual(loaded_set, {"caption": "Remember me.", "caption_format": "ideogram"})
        self.assertNotIn("overwrite", loaded_set)

        assert REPLACE_CAPTIONS_OPERATION.memory is not None
        REPLACE_CAPTIONS_OPERATION.memory.save(
            db,
            folder_key,
            ReplaceCaptionsRunSettings(search="old", replacement="new", backup=False),
        )
        loaded_replace = REPLACE_CAPTIONS_OPERATION.memory.load(db, folder_key).model_dump()
        self.assertEqual(loaded_replace["search"], "old")
        self.assertNotIn("backup", loaded_replace)

        assert EDIT_CAPTIONS_OPERATION.memory is not None
        EDIT_CAPTIONS_OPERATION.memory.save(
            db,
            folder_key,
            EditCaptionsRunSettings(instruction="Trim.", vision=True, backup=False),
        )
        loaded_edit = EDIT_CAPTIONS_OPERATION.memory.load(db, folder_key).model_dump()
        self.assertEqual(loaded_edit["instruction"], "Trim.")
        self.assertTrue(loaded_edit["vision"])
        self.assertNotIn("backup", loaded_edit)

        assert BACKUP_CAPTIONS_OPERATION.memory is not None
        BACKUP_CAPTIONS_OPERATION.memory.save(
            db,
            folder_key,
            BackupCaptionsRunSettings(overwrite=True),
        )
        loaded_backup = BACKUP_CAPTIONS_OPERATION.memory.load(db, folder_key).model_dump()
        self.assertEqual(loaded_backup, {})
        self.assertNotIn("overwrite", loaded_backup)

        self.assertIsNone(CHECK_CAPTION_RULES_OPERATION.memory)
        self.assertIsNone(RESTORE_CAPTIONS_OPERATION.memory)

    def test_native_run_undo_backup_restore_and_lint(self) -> None:
        with TempMediaFolder() as root:
            photo = write_media(root, "valley.png")
            (root / CAPTION_RULES_FILENAME).write_text(_VALID_RULES, encoding="utf-8")
            scope = Scope(folder=root)

            # 1. Set captions journals undo and can be undone.
            undo_records: list[dict[str, object]] = []
            ctx = _make_run_context(undo_records=undo_records)
            set_settings = SetCaptionsRunSettings(caption="Initial meadow caption.")
            assert SET_CAPTIONS_OPERATION.prepare is not None
            prepared = SET_CAPTIONS_OPERATION.prepare(ctx, scope, set_settings)
            result = SET_CAPTIONS_OPERATION.run(ctx, scope, set_settings, prepared)
            self.assertEqual(result.stats["success"], 1)
            self.assertEqual(len(undo_records), 1)
            verdict = SET_CAPTIONS_OPERATION.verdict(result.stats, False)
            self.assertEqual(verdict.status, "completed")
            self.assertTrue(verdict.lets_next_start)

            # 2. Backup captions copies into .backup/.
            assert BACKUP_CAPTIONS_OPERATION.prepare is not None
            backup_settings = BackupCaptionsRunSettings()
            BACKUP_CAPTIONS_OPERATION.prepare(ctx, scope, backup_settings)
            backup_res = BACKUP_CAPTIONS_OPERATION.run(ctx, scope, backup_settings, None)
            self.assertEqual(backup_res.stats["success"], 1)

            # 3. Replace captions edits caption and journals undo.
            replace_undo: list[dict[str, object]] = []
            replace_ctx = _make_run_context(undo_records=replace_undo)
            replace_settings = ReplaceCaptionsRunSettings(
                search="meadow", replacement="glacier", backup=False
            )
            assert REPLACE_CAPTIONS_OPERATION.prepare is not None
            REPLACE_CAPTIONS_OPERATION.prepare(replace_ctx, scope, replace_settings)
            replace_res = REPLACE_CAPTIONS_OPERATION.run(replace_ctx, scope, replace_settings, None)
            self.assertEqual(replace_res.stats["success"], 1)
            self.assertEqual(len(replace_undo), 1)
            self.assertIn("glacier", photo.with_suffix(".txt").read_text(encoding="utf-8"))

            # 4. Restore captions brings back backup and journals undo; undoing restores glacier.
            restore_undo: list[dict[str, object]] = []
            restore_ctx = _make_run_context(undo_records=restore_undo)
            restore_settings = RestoreCaptionsJobSettings()
            assert RESTORE_CAPTIONS_OPERATION.prepare is not None
            RESTORE_CAPTIONS_OPERATION.prepare(restore_ctx, scope, restore_settings)
            restore_res = RESTORE_CAPTIONS_OPERATION.run(restore_ctx, scope, restore_settings, None)
            self.assertEqual(restore_res.stats["success"], 1)
            self.assertIn("meadow", photo.with_suffix(".txt").read_text(encoding="utf-8"))
            assert RESTORE_CAPTIONS_OPERATION.undo is not None
            outcome, retry = RESTORE_CAPTIONS_OPERATION.undo(
                restore_undo, get_test_context().changes
            )
            self.assertEqual(retry, [])
            self.assertEqual(outcome["restored"], [str(photo)])
            self.assertIn("glacier", photo.with_suffix(".txt").read_text(encoding="utf-8"))

            # 5. Lint captions runs cleanly against .captionrules.
            lint_settings = CheckCaptionRulesJobSettings()
            assert CHECK_CAPTION_RULES_OPERATION.prepare is not None
            CHECK_CAPTION_RULES_OPERATION.prepare(ctx, scope, lint_settings)
            lint_res = CHECK_CAPTION_RULES_OPERATION.run(ctx, scope, lint_settings, None)
            self.assertEqual(lint_res.stats["success"], 1)
            self.assertEqual(
                CHECK_CAPTION_RULES_OPERATION.verdict(lint_res.stats, False).status, "completed"
            )

    def test_native_samples_and_thinking_recording(self) -> None:
        with TempMediaFolder() as root:
            photo = write_image(root, "ridge.png")
            write_txt_caption(photo, "A sunlit ridge above a quiet valley.")
            backup_dir = root / CAPTION_BACKUP_DIR_NAME
            backup_dir.mkdir()
            (backup_dir / "ridge.txt").write_text("Old ridge caption.", encoding="utf-8")
            scope = Scope(folder=root)

            # Replace sample: valid match and inline regex error.
            ctx = _make_run_context()
            assert REPLACE_CAPTIONS_OPERATION.sample is not None
            replace_ok = REPLACE_CAPTIONS_OPERATION.sample(
                ctx, scope, ReplaceCaptionsRunSettings(search="ridge", replacement="peak")
            )
            self.assertIsInstance(replace_ok, ReplaceCaptionsPreviewResponse)
            assert isinstance(replace_ok, ReplaceCaptionsPreviewResponse)
            self.assertEqual(replace_ok.matched, 1)
            self.assertIsNone(replace_ok.error)

            replace_err = REPLACE_CAPTIONS_OPERATION.sample(
                ctx,
                scope,
                ReplaceCaptionsRunSettings(search="[unclosed", use_regex=True),
            )
            assert isinstance(replace_err, ReplaceCaptionsPreviewResponse)
            self.assertIsNotNone(replace_err.error)

            # Edit sample accepts EditCaptionsRunSettings (with backup=False) and records thinking.
            @contextmanager
            def fake_session(
                _model: str | None,
                *,
                thinking: str,
                on_thinking=None,
                app_settings=None,
            ):
                if on_thinking is not None:
                    on_thinking("high")
                yield (
                    object(),
                    ModelSettings(
                        app_settings=app_settings,
                        model="fake",
                        thinking="high",
                    ),
                )

            thinking_seen: list[str] = []
            edit_ctx = _make_run_context(thinking_values=thinking_seen)
            assert EDIT_CAPTIONS_OPERATION.sample is not None
            with (
                patch(
                    "dataforge.modules.captions.operations.edit_captions.model_session",
                    fake_session,
                ),
                patch(
                    "dataforge.modules.captions.operations.edit_captions.edit_caption",
                    return_value="A sunlit mountain ridge above a quiet valley.",
                ),
            ):
                edit_sample = EDIT_CAPTIONS_OPERATION.sample(
                    edit_ctx,
                    scope,
                    EditCaptionsRunSettings(instruction="Add mountain.", backup=False),
                )
            self.assertIsInstance(edit_sample, EditCaptionsPreviewResponse)
            assert isinstance(edit_sample, EditCaptionsPreviewResponse)
            self.assertEqual(len(edit_sample.samples), 1)
            self.assertEqual(
                edit_sample.samples[0].after, "A sunlit mountain ridge above a quiet valley."
            )
            self.assertEqual(thinking_seen, ["high"])

    def test_native_model_runs_record_thinking_and_undo(self) -> None:
        @contextmanager
        def fake_session(
            _model: str | None,
            *,
            thinking: str,
            on_thinking=None,
            app_settings=None,
        ):
            if on_thinking is not None:
                on_thinking("medium")
            yield (
                object(),
                ModelSettings(
                    app_settings=app_settings,
                    model="fake",
                    thinking="medium",
                ),
            )

        with TempMediaFolder() as root:
            photo = write_image(root, "peak.png")
            (root / SYSPROMPT_FILENAME).write_text(_VALID_SYSPROMPT, encoding="utf-8")
            scope = Scope(folder=root)

            # Auto-caption records thinking and undo.
            auto_undo: list[dict[str, object]] = []
            auto_thinking: list[str] = []
            auto_ctx = _make_run_context(undo_records=auto_undo, thinking_values=auto_thinking)
            long_caption = "A" * (_settings().draft_caption_threshold + 20)
            with (
                patch(
                    "dataforge.modules.captions.operations.auto_caption.model_session",
                    fake_session,
                ),
                patch(
                    "dataforge.modules.captions.operations.auto_caption.complete_caption",
                    return_value=long_caption,
                ),
            ):
                auto_res = AUTO_CAPTION_OPERATION.run(
                    auto_ctx, scope, AutoCaptionJobSettings(), None
                )
            self.assertEqual(auto_res.stats["success"], 1)
            self.assertEqual(auto_thinking, ["medium"])
            self.assertEqual(len(auto_undo), 1)

            # Verify captions records thinking (no undo).
            verify_thinking: list[str] = []
            verify_ctx = _make_run_context(thinking_values=verify_thinking)
            with (
                patch(
                    "dataforge.modules.captions.operations.verify_captions.model_session",
                    fake_session,
                ),
                patch(
                    "dataforge.modules.captions.operations.verify_captions.verify_caption",
                    return_value='{"correct": true, "issues": "None"}',
                ),
            ):
                verify_res = VERIFY_CAPTIONS_OPERATION.run(
                    verify_ctx, scope, VerifyCaptionsJobSettings(), None
                )
            self.assertEqual(verify_res.stats["success"], 1)
            self.assertEqual(verify_thinking, ["medium"])

            # Edit captions records thinking and undo.
            edit_undo: list[dict[str, object]] = []
            edit_thinking: list[str] = []
            edit_ctx = _make_run_context(undo_records=edit_undo, thinking_values=edit_thinking)
            rewritten_caption = "B" * (_settings().draft_caption_threshold + 20)
            with (
                patch(
                    "dataforge.modules.captions.operations.edit_captions.model_session",
                    fake_session,
                ),
                patch(
                    "dataforge.modules.captions.operations.edit_captions.edit_caption",
                    return_value=rewritten_caption,
                ),
            ):
                edit_res = EDIT_CAPTIONS_OPERATION.run(
                    edit_ctx,
                    scope,
                    EditCaptionsRunSettings(instruction="Rewrite.", backup=False),
                    None,
                )
            self.assertEqual(edit_res.stats["success"], 1)
            self.assertEqual(edit_thinking, ["medium"])
            self.assertEqual(len(edit_undo), 1)
            self.assertEqual(
                photo.with_suffix(".txt").read_text(encoding="utf-8").strip(), rewritten_caption
            )

    def test_replace_plan_handles_slow_pattern_and_restore_plan_selection_ignores_orphans(
        self,
    ) -> None:
        with TempMediaFolder() as root:
            photo = write_image(root, "sunset.png")
            write_txt_caption(photo, "A warm sunset.")
            backup_dir = root / CAPTION_BACKUP_DIR_NAME
            backup_dir.mkdir()
            (backup_dir / "sunset.txt").write_text("Old sunset.", encoding="utf-8")
            (backup_dir / "orphan.txt").write_text("Orphan.", encoding="utf-8")

            ctx = PlanContext(folder_view=ScanFolderView(root), settings=_settings())

            def slow_replacer(_text: str) -> str | None:
                raise PatternTooSlowError("Too slow.")

            with patch(
                "dataforge.modules.captions.operations.replace_captions.build_caption_replacer",
                return_value=slow_replacer,
            ):
                plan = REPLACE_CAPTIONS_OPERATION.plan(
                    ctx, Scope(folder=root), ReplaceCaptionsRunSettings(search="sunset")
                )
            self.assertEqual(plan.problem, "Too slow.")
            self.assertEqual(plan.action_count, 0)

            selected_plan = RESTORE_CAPTIONS_OPERATION.plan(
                ctx, Scope(folder=root, files=[photo]), RestoreCaptionsJobSettings()
            )
            self.assertEqual(selected_plan.action_count, 1)
            self.assertIsNone(selected_plan.note)

    def test_plans_ignore_unrelated_sidecars_and_audio_captions(self) -> None:
        with TempMediaFolder() as root:
            photo = write_image(root, "sunset.png")
            write_txt_caption(photo, "A warm sunset over cliffs.")
            other = write_image(root, "harbor.png")
            write_txt_caption(other, "Boats moored at dusk.")
            # Audio file with its own caption + unrelated .txt/.json files.
            (root / "ambient_rain.wav").write_bytes(b"")
            (root / "ambient_rain.txt").write_text("TRIGGER_BAD_GROUP", encoding="utf-8")
            (root / "notes.txt").write_text("TRIGGER_BAD_GROUP", encoding="utf-8")
            (root / "manifest.json").write_text('{"note": "TRIGGER_BAD_GROUP"}', encoding="utf-8")

            backup_dir = root / CAPTION_BACKUP_DIR_NAME
            backup_dir.mkdir()
            (backup_dir / "sunset.txt").write_text("Old sunset.", encoding="utf-8")
            (backup_dir / "harbor.txt").write_text("Old harbor.", encoding="utf-8")

            ctx = PlanContext(folder_view=ScanFolderView(root), settings=_settings())

            # A regex with an invalid group reference (\9) only fails if evaluated against a match.
            plan = REPLACE_CAPTIONS_OPERATION.plan(
                ctx,
                Scope(folder=root),
                ReplaceCaptionsRunSettings(
                    search="TRIGGER_BAD_GROUP",
                    replacement=r"\9",
                    use_regex=True,
                ),
            )
            self.assertIsNone(plan.problem)
            self.assertEqual(plan.action_count, 0)

            # A 1-file restore selection reads only that selected stem's current caption.
            read_stems: list[set[str]] = []
            from dataforge.modules.captions.operations import restore_captions as restore_mod

            orig_read = restore_mod.read_folder_captions

            def spy_read(folder: Path, stems=None, *, normalized: bool = False):
                if stems is not None:
                    read_stems.append(set(stems))
                return orig_read(folder, stems, normalized=normalized)

            with patch.object(restore_mod, "read_folder_captions", side_effect=spy_read):
                selected = RESTORE_CAPTIONS_OPERATION.plan(
                    ctx, Scope(folder=root, files=[photo]), RestoreCaptionsJobSettings()
                )
            self.assertEqual(selected.action_count, 1)
            self.assertEqual(read_stems, [{"sunset"}])


class CaptionPlanScalePerformanceTests(unittest.TestCase):
    def test_caption_plans_for_10000_cached_files_reuse_folder_view_and_stat_cache(self) -> None:
        clear_stat_cache()
        self.addCleanup(clear_stat_cache)

        with TempMediaFolder() as root:
            resolved_root = root.resolve()
            (resolved_root / SYSPROMPT_FILENAME).write_text(_VALID_SYSPROMPT, encoding="utf-8")
            (resolved_root / CAPTION_RULES_FILENAME).write_text(_VALID_RULES, encoding="utf-8")
            backup_dir = resolved_root / CAPTION_BACKUP_DIR_NAME
            backup_dir.mkdir()

            # 10,000 PNGs: 5,000 captioned (2,500 backed up, half changed) + 5,000 uncaptioned.
            for index in range(10_000):
                stem = f"img_{index:05d}"
                (resolved_root / f"{stem}.png").write_bytes(b"")
                if index < 5_000:
                    (resolved_root / f"{stem}.txt").write_text(
                        f"A sunlit mountain valley scene number {index}.", encoding="utf-8"
                    )
                if index < 2_500:
                    backup_text = (
                        f"A sunlit mountain valley scene number {index}."
                        if index < 1_250
                        else f"Earlier draft caption number {index}."
                    )
                    (backup_dir / f"{stem}.txt").write_text(backup_text, encoding="utf-8")

            folder_view = ScanFolderView(resolved_root)
            scope = Scope(folder=resolved_root)
            ctx = PlanContext(
                folder_view=folder_view,
                settings=_settings(),
                services=PlanServices(vision="ready"),
            )

            cases: list[tuple[str, Operation[Any], Any, int]] = [
                ("auto_caption", AUTO_CAPTION_OPERATION, AutoCaptionJobSettings(), 10_000),
                (
                    "set_captions",
                    SET_CAPTIONS_OPERATION,
                    SetCaptionsRunSettings(caption="Default."),
                    5_000,
                ),
                (
                    "replace_captions",
                    REPLACE_CAPTIONS_OPERATION,
                    ReplaceCaptionsRunSettings(search="valley", replacement="ridge"),
                    5_000,
                ),
                (
                    "edit_captions",
                    EDIT_CAPTIONS_OPERATION,
                    EditCaptionsRunSettings(instruction="Shorten."),
                    5_000,
                ),
                ("verify_captions", VERIFY_CAPTIONS_OPERATION, VerifyCaptionsJobSettings(), 5_000),
                (
                    "check_caption_rules",
                    CHECK_CAPTION_RULES_OPERATION,
                    CheckCaptionRulesJobSettings(),
                    5_000,
                ),
                (
                    "backup_captions_keep",
                    BACKUP_CAPTIONS_OPERATION,
                    BackupCaptionsRunSettings(overwrite=False),
                    2_500,
                ),
                (
                    "backup_captions_overwrite",
                    BACKUP_CAPTIONS_OPERATION,
                    BackupCaptionsRunSettings(overwrite=True),
                    5_000,
                ),
                (
                    "restore_captions",
                    RESTORE_CAPTIONS_OPERATION,
                    RestoreCaptionsJobSettings(),
                    1_250,
                ),
            ]

            # Warm folder_view + stat_cache (matching an already-listed folder).
            for _name, op, settings, _expected in cases:
                op.plan(ctx, scope, settings)

            instruction_names = {SYSPROMPT_FILENAME, CAPTION_RULES_FILENAME}
            real_read_text = Path.read_text

            def read_only_instructions(path: Path, *args: Any, **kwargs: Any) -> str:
                if path.name not in instruction_names:
                    raise AssertionError(f"unexpected caption disk read: {path}")
                return real_read_text(path, *args, **kwargs)

            with (
                patch("dataforge.assets.scan.scan_folder", side_effect=AssertionError("scan")),
                patch.object(Path, "read_text", read_only_instructions),
                patch("pathlib.Path.read_bytes", side_effect=AssertionError("disk read")),
            ):
                for name, op, settings, expected_actions in cases:
                    with self.subTest(op=name):
                        plan = op.plan(ctx, scope, settings)
                        self.assertEqual(len(plan.files), 10_000)
                        self.assertEqual(plan.action_count, expected_actions)


if __name__ == "__main__":
    unittest.main()
