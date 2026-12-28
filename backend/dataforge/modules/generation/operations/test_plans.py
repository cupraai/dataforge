"""Golden plan parity, native contracts, per-prompt slot tests, and 10k timing for generation."""

from __future__ import annotations

from testing_fixtures import isolate_test_database

isolate_test_database()

import gc
import json
import time
import unittest
from contextlib import contextmanager, nullcontext
from pathlib import Path
from typing import Any
from unittest.mock import MagicMock, patch

from dataforge.assets.constants import STAGING_DIR_NAME
from dataforge.engine.folder_view import ScanFolderView
from dataforge.engine.operation import (
    FolderFile,
    Operation,
    PlanContext,
    PlanPresetInfo,
    PlanServices,
    Resource,
    RunContext,
    Scope,
)
from dataforge.modules.generation.operations.comfy_run import COMFY_RUN_OPERATION
from dataforge.modules.generation.operations.comfy_showcase import COMFY_SHOWCASE_OPERATION
from dataforge.modules.generation.wire import (
    ComfyEditJobSettings,
    ComfyEmbeddedSource,
    ComfyRunRunSettings,
    ComfyShowcaseItem,
    ComfyShowcaseJobSettings,
)
from dataforge.platform.comfy.workflows import ComfyWorkflow, ComfyWorkflowError
from testing_fixtures import TempMediaFolder, get_test_context, write_image

ALL_GENERATION_OPERATIONS: dict[str, Operation[Any]] = {
    "comfy_run": COMFY_RUN_OPERATION,
    "comfy_showcase": COMFY_SHOWCASE_OPERATION,
}

_GOLDEN_PATH = Path(__file__).resolve().parents[4] / "testdata" / "golden_job_plans.json"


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


def _preset_info_map(raw_presets: dict[str, Any]) -> dict[str, PlanPresetInfo]:
    return {
        name: PlanPresetInfo(
            name=name,
            generates=info.get("generates"),
            source_kind=info.get("source_kind"),
            accepts_prompt=info.get("accepts_prompt"),
            accepts_loras=info.get("accepts_loras"),
            custom_input_kinds={entry["name"]: entry["kind"] for entry in info.get("inputs", [])},
        )
        for name, info in raw_presets.items()
    }


def _materialize_generation_folder(
    root: Path,
    raw_items: list[dict[str, Any]],
    folder_name: str,
) -> tuple[Path, list[FolderFile]]:
    target = root / folder_name if folder_name == STAGING_DIR_NAME else root
    target.mkdir(exist_ok=True)
    staging = target / STAGING_DIR_NAME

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
        if item.get("has_candidate"):
            staging.mkdir(exist_ok=True)
            cand_suffix = ".mp4" if item["media_type"] == "video" else ".png"
            (staging / f"{media_path.stem}{cand_suffix}").write_bytes(b"")

    return target, folder_files


def _build_settings(job_type: str, raw_settings: dict[str, Any], context: dict[str, Any]) -> Any:
    if job_type == "comfy_run":
        data = dict(raw_settings)
        # Golden fixture keeps draft seed as string ("" or "-5").
        if data.get("seed") == "":
            data["seed"] = None
        if context.get("comfy_embedded"):
            data["source"] = ComfyEmbeddedSource(path="/dataset/source.png", node_id="9")
        else:
            data.setdefault("source", None)
        return ComfyRunRunSettings.model_construct(**data)

    items = [ComfyShowcaseItem.model_construct(**entry) for entry in raw_settings.get("items", [])]
    return ComfyShowcaseJobSettings.model_construct(**{**raw_settings, "items": items})


class GenerationGoldenPlanTests(unittest.TestCase):
    def test_all_28_golden_generation_scenarios_match_server_plans(self) -> None:
        golden = json.loads(_GOLDEN_PATH.read_text(encoding="utf-8"))
        files_by_key = golden["files"]
        file_sets = golden["file_sets"]
        presets = _preset_info_map(golden["comfy_presets"])
        scenarios = [s for s in golden["scenarios"] if s["job_type"] in ALL_GENERATION_OPERATIONS]
        self.assertEqual(len(scenarios), 28)

        for scenario in scenarios:
            scenario_id = scenario["id"]
            job_type = scenario["job_type"]
            op = ALL_GENERATION_OPERATIONS[job_type]
            raw_input = scenario["input"]
            context = raw_input["context"]
            expected = scenario["expected"]

            with self.subTest(scenario=scenario_id), TempMediaFolder() as root:
                raw_items = [files_by_key[key] for key in file_sets[raw_input["file_set"]]]
                target, folder_files = _materialize_generation_folder(
                    root, raw_items, context.get("folder_name", "dataset")
                )
                typed = _build_settings(job_type, raw_input["settings"], context)
                services = PlanServices(
                    comfy="ready" if context.get("comfy_ready", True) else "offline",
                    comfy_presets=presets,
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
                        "tone": legend_by_key[entry.effect].tone
                        if entry.effect in legend_by_key
                        else "dim",
                        "active": legend_by_key[entry.effect].active
                        if entry.effect in legend_by_key
                        else False,
                        "height": (
                            0.95
                            if entry.effect in legend_by_key and legend_by_key[entry.effect].active
                            else 0.35
                        ),
                        "detail": entry.text
                        or (
                            legend_by_key[entry.effect].label
                            if entry.effect in legend_by_key
                            else ""
                        ),
                    }
                    for entry in plan.files
                ]
                self.assertEqual(ticks, expected["ticks"])
                active_files = [
                    entry.name
                    for entry in plan.files
                    if entry.effect in legend_by_key and legend_by_key[entry.effect].active
                ]
                self.assertEqual(active_files, expected["active_files"])


class GenerationOperationContractTests(unittest.TestCase):
    def test_metadata_labels_generates_and_verdicts(self) -> None:
        self.assertEqual(COMFY_RUN_OPERATION.id, "comfy_run")
        self.assertEqual(COMFY_RUN_OPERATION.label, "Run ComfyUI workflow")
        self.assertEqual(COMFY_RUN_OPERATION.needs, "comfy")
        self.assertIsNone(COMFY_RUN_OPERATION.slot)
        self.assertEqual(COMFY_RUN_OPERATION.undo_kind, "none")
        self.assertIs(COMFY_RUN_OPERATION.step_settings, ComfyEditJobSettings)

        self.assertEqual(COMFY_SHOWCASE_OPERATION.id, "comfy_showcase")
        self.assertEqual(COMFY_SHOWCASE_OPERATION.label, "LoRA showcase")
        self.assertEqual(COMFY_SHOWCASE_OPERATION.needs, "comfy")
        self.assertIsNone(COMFY_SHOWCASE_OPERATION.slot)
        self.assertEqual(COMFY_SHOWCASE_OPERATION.undo_kind, "none")
        self.assertIsNone(COMFY_SHOWCASE_OPERATION.step_settings)
        self.assertTrue(COMFY_SHOWCASE_OPERATION.generates(ComfyShowcaseJobSettings()))
        self.assertEqual(
            COMFY_SHOWCASE_OPERATION.run_label(ComfyShowcaseJobSettings(preset="portrait_lora")),
            "portrait_lora",
        )

        # Embedded source uses the source file leaf name as run_label and always generates.
        embedded = ComfyRunRunSettings(
            source=ComfyEmbeddedSource(path="/dataset/render_001.png", node_id="9")
        )
        self.assertEqual(COMFY_RUN_OPERATION.run_label(embedded), "render_001.png")
        self.assertTrue(COMFY_RUN_OPERATION.generates(embedded))
        self.assertEqual(
            COMFY_RUN_OPERATION.run_label(ComfyRunRunSettings(preset="upscale")), "upscale"
        )

        # Verdict dispatches between edit and generation failure messages using `generates`.
        edit_fail = COMFY_RUN_OPERATION.verdict({"comfy_error": 1}, False)
        gen_fail = COMFY_RUN_OPERATION.verdict({"comfy_error": 1}, True)
        self.assertEqual(edit_fail.status, "failed")
        self.assertIn("process 1 file", edit_fail.error or "")
        self.assertEqual(gen_fail.status, "failed")
        self.assertIn("finish 1 generation", gen_fail.error or "")

        sheet_fail = COMFY_SHOWCASE_OPERATION.verdict({"sheet_error": 1}, True)
        self.assertEqual(sheet_fail.status, "failed")
        self.assertIn("showcase sheet", sheet_fail.error or "")

    def test_memory_keeps_start_path_across_edit_runs_and_skips_embedded(self) -> None:
        folder_key = "/comfy-memory-test"
        db = get_test_context().db
        assert COMFY_RUN_OPERATION.memory is not None

        with patch(
            "dataforge.modules.generation.operation_settings.comfy_run_generates",
            return_value=True,
        ):
            COMFY_RUN_OPERATION.memory.save(
                db,
                folder_key,
                ComfyRunRunSettings(
                    preset="hybrid",
                    mode="generate",
                    prompt_text="sunrise",
                    start_path="/dataset/start.png",
                    count=3,
                ),
            )

        with patch(
            "dataforge.modules.generation.operation_settings.comfy_run_generates",
            return_value=False,
        ):
            COMFY_RUN_OPERATION.memory.save(
                db,
                folder_key,
                ComfyRunRunSettings(
                    preset="hybrid",
                    mode="edit",
                    prompt_text="sharpen",
                    overwrite_candidates=True,
                ),
            )

        # Embedded source run must not overwrite remembered preset settings.
        COMFY_RUN_OPERATION.memory.save(
            db,
            folder_key,
            ComfyRunRunSettings(
                preset="",
                source=ComfyEmbeddedSource(path="/dataset/oneoff.png", node_id="9"),
                count=9,
            ),
        )

        loaded = COMFY_RUN_OPERATION.memory.load(db, folder_key).model_dump()
        self.assertEqual(loaded["preset"], "hybrid")
        self.assertTrue(loaded["overwrite_candidates"])
        self.assertEqual(loaded["by_preset"]["hybrid"]["start_path"], "/dataset/start.png")
        self.assertEqual(loaded["by_preset"]["hybrid"]["prompt_text"], "sharpen")

        assert COMFY_SHOWCASE_OPERATION.memory is not None
        COMFY_SHOWCASE_OPERATION.memory.save(
            db,
            folder_key,
            ComfyShowcaseJobSettings(preset="portrait_lora", subject_loras=["a.safetensors"]),
        )
        self.assertEqual(
            COMFY_SHOWCASE_OPERATION.memory.load(db, folder_key).model_dump()["preset"],
            "portrait_lora",
        )

    def test_comfy_run_acquires_comfy_slot_per_prompt_in_edit_and_generate_modes(self) -> None:
        slot_events: list[tuple[str, str]] = []

        @contextmanager
        def spy_slot(resource: Resource):
            slot_events.append(("enter", resource))
            try:
                yield
            finally:
                slot_events.append(("exit", resource))

        edit_workflow = ComfyWorkflow(
            preset="upscale",
            prompt={
                "1": {"class_type": "LoadImage", "inputs": {"image": "a.png"}},
                "2": {"class_type": "SaveImage", "inputs": {"images": ["1", 0]}},
            },
            input_node="1",
            input_key="image",
            output_node="2",
            output_key="filename_prefix",
            seed_nodes=(),
            prompt_node=None,
        )
        gen_workflow = ComfyWorkflow(
            preset="txt2img",
            prompt={
                "2": {"class_type": "SaveImage", "inputs": {"images": ["1", 0]}},
            },
            input_node=None,
            input_key=None,
            output_node="2",
            output_key="filename_prefix",
            seed_nodes=(),
            prompt_node=None,
        )

        with TempMediaFolder() as root:
            sample = write_image(root, "a.png")
            png_bytes = sample.read_bytes()
            write_image(root, "b.png")
            app_ctx = get_test_context()
            ctx = RunContext(
                run_id="slot-test",
                changes=app_ctx.changes,
                compute=None,
                settings=app_ctx.settings.effective(),
                events=app_ctx.events,
                media_cache=app_ctx.media_cache,
                claims=app_ctx.claims,
                db=app_ctx.db,
                revisions=app_ctx.revisions,
                trash=app_ctx.trash,
                should_cancel=lambda: False,
                on_progress=None,
                slot=spy_slot,
                undo_journal=lambda _r: None,
                thinking_recorder=lambda _t: None,
            )

            def fake_download(_client: Any, _ref: Any, dest: Path, **_kw: Any) -> None:
                dest.write_bytes(png_bytes)

            # Edit mode: 2 files -> slot entered & exited TWICE (once per prompt).
            with (
                patch(
                    "dataforge.modules.generation.operations.comfy_run.load_comfy_workflow",
                    return_value=edit_workflow,
                ),
                patch(
                    "dataforge.modules.generation.operations.process.load_comfy_workflow",
                    return_value=edit_workflow,
                ),
                patch(
                    "dataforge.modules.generation.operations.process.open_comfy_client",
                    return_value=MagicMock(),
                ),
                patch(
                    "dataforge.modules.generation.operations.process.upload_media",
                    return_value="up.png",
                ),
                patch(
                    "dataforge.modules.generation.operations.process.submit_prompt",
                    return_value="pid",
                ),
                patch(
                    "dataforge.modules.generation.operations.process.await_output",
                    return_value={"filename": "out.png", "subfolder": "", "type": "output"},
                ),
                patch(
                    "dataforge.modules.generation.operations.process.download_view_to",
                    side_effect=fake_download,
                ),
            ):
                edit_res = COMFY_RUN_OPERATION.run(
                    ctx,
                    Scope(folder=root),
                    ComfyRunRunSettings(preset="upscale"),
                    None,
                )

            self.assertEqual(edit_res.stats["success"], 2)
            self.assertEqual(
                slot_events,
                [("enter", "comfy"), ("exit", "comfy"), ("enter", "comfy"), ("exit", "comfy")],
            )

            # Generate mode: count=2 -> slot entered & exited TWICE (once per generation).
            slot_events.clear()
            with (
                patch(
                    "dataforge.modules.generation.operations.comfy_run.load_comfy_workflow",
                    return_value=gen_workflow,
                ),
                patch(
                    "dataforge.modules.generation.operations.generate.load_comfy_workflow",
                    return_value=gen_workflow,
                ),
                patch(
                    "dataforge.modules.generation.operations.generate.open_comfy_client",
                    return_value=MagicMock(),
                ),
                patch(
                    "dataforge.modules.generation.generator.submit_prompt",
                    return_value="pid",
                ),
                patch(
                    "dataforge.modules.generation.generator.await_outputs",
                    return_value=[{"filename": "gen.png", "subfolder": "", "type": "output"}],
                ),
                patch(
                    "dataforge.modules.generation.generator.download_view_to",
                    side_effect=fake_download,
                ),
            ):
                gen_res = COMFY_RUN_OPERATION.run(
                    ctx,
                    Scope(folder=root),
                    ComfyRunRunSettings(preset="txt2img", mode="generate", count=2),
                    None,
                )

            self.assertEqual(gen_res.stats["success"], 2)
            self.assertEqual(
                slot_events,
                [("enter", "comfy"), ("exit", "comfy"), ("enter", "comfy"), ("exit", "comfy")],
            )

            # Showcase mode: 1 item x 2 LoRAs -> slot entered & exited TWICE (once per prompt).
            slot_events.clear()
            lora_workflow = ComfyWorkflow(
                preset="portrait_lora",
                prompt={
                    "1": {"class_type": "CheckpointLoaderSimple", "inputs": {}},
                    "2": {"class_type": "SaveImage", "inputs": {"images": ["1", 0]}},
                },
                input_node=None,
                input_key=None,
                output_node="2",
                output_key="filename_prefix",
                seed_nodes=(),
                prompt_node=None,
                model_nodes=("1",),
            )
            with (
                patch(
                    "dataforge.modules.generation.showcase_plan.load_comfy_workflow",
                    return_value=lora_workflow,
                ),
                patch(
                    "dataforge.modules.generation.operations.comfy_showcase.open_comfy_client",
                    return_value=MagicMock(),
                ),
                patch(
                    "dataforge.modules.generation.operations.comfy_showcase.fetch_lora_names",
                    return_value=["a.safetensors", "b.safetensors"],
                ),
                patch(
                    "dataforge.modules.generation.generator.submit_prompt",
                    return_value="pid",
                ),
                patch(
                    "dataforge.modules.generation.generator.await_outputs",
                    return_value=[{"filename": "show.png", "subfolder": "", "type": "output"}],
                ),
                patch(
                    "dataforge.modules.generation.generator.download_view_to",
                    side_effect=fake_download,
                ),
            ):
                show_res = COMFY_SHOWCASE_OPERATION.run(
                    ctx,
                    Scope(folder=root),
                    ComfyShowcaseJobSettings(
                        preset="portrait_lora",
                        items=[ComfyShowcaseItem(label="Dawn")],
                        subject_loras=["a.safetensors", "b.safetensors"],
                    ),
                    None,
                )

            self.assertEqual(show_res.stats["success"], 2)
            self.assertEqual(
                slot_events,
                [("enter", "comfy"), ("exit", "comfy"), ("enter", "comfy"), ("exit", "comfy")],
            )

    def test_comfy_run_step_refuses_generating_preset_on_prepare(self) -> None:
        gen_workflow = ComfyWorkflow(
            preset="txt2img",
            prompt={"2": {"class_type": "SaveImage", "inputs": {"images": ["1", 0]}}},
            input_node=None,
            input_key=None,
            output_node="2",
            output_key="filename_prefix",
            seed_nodes=(),
            prompt_node=None,
        )
        app_ctx = get_test_context()
        ctx = RunContext(
            run_id="step-test",
            changes=app_ctx.changes,
            compute=None,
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
        with (
            TempMediaFolder() as root,
            patch(
                "dataforge.modules.generation.operations.comfy_run.load_comfy_workflow",
                return_value=gen_workflow,
            ),
        ):
            assert COMFY_RUN_OPERATION.prepare is not None
            with self.assertRaisesRegex(ValueError, "cannot be a workflow step"):
                COMFY_RUN_OPERATION.prepare(
                    ctx,
                    Scope(folder=root, as_step=True),
                    ComfyRunRunSettings(preset="txt2img"),
                )

    def test_comfy_workflow_error_maps_to_non_generating_for_unknown_preset(self) -> None:
        with patch(
            "dataforge.modules.generation.operations.comfy_run.load_comfy_workflow",
            side_effect=ComfyWorkflowError("missing"),
        ):
            self.assertFalse(COMFY_RUN_OPERATION.generates(ComfyRunRunSettings(preset="missing")))


class GenerationPlanScalePerformanceTests(unittest.TestCase):
    def test_generation_plans_for_10000_cached_files_answer_under_200ms(self) -> None:
        with TempMediaFolder() as root:
            resolved_root = root.resolve()
            staging = resolved_root / STAGING_DIR_NAME
            staging.mkdir()
            for index in range(10_000):
                ext = ".mp4" if index < 2_000 else ".png"
                (resolved_root / f"media_{index:05d}{ext}").write_bytes(b"")
                if 2_000 <= index < 4_500:
                    (staging / f"media_{index:05d}.png").write_bytes(b"")

            presets = {
                "upscale": PlanPresetInfo(name="upscale", generates=False, source_kind="image"),
                "txt2img": PlanPresetInfo(name="txt2img", generates=True, source_kind=None),
            }
            ctx = PlanContext(
                folder_view=ScanFolderView(resolved_root),
                settings=get_test_context().settings.effective(),
                services=PlanServices(comfy="ready", comfy_presets=presets),
            )
            scope = Scope(folder=resolved_root)

            edit_settings = ComfyRunRunSettings(preset="upscale")
            gen_settings = ComfyRunRunSettings(preset="txt2img", mode="generate", count=4)
            showcase_settings = ComfyShowcaseJobSettings(
                preset="txt2img",
                items=[ComfyShowcaseItem(label="Dawn", prompt_text="valley")],
                subject_loras=["a.safetensors", "b.safetensors"],
            )

            # Warm folder_view scan, then clear warmup garbage before timing.
            COMFY_RUN_OPERATION.plan(ctx, scope, edit_settings)
            COMFY_RUN_OPERATION.plan(ctx, scope, gen_settings)
            COMFY_SHOWCASE_OPERATION.plan(ctx, scope, showcase_settings)
            gc.collect()

            started = time.perf_counter()
            edit_plan = COMFY_RUN_OPERATION.plan(ctx, scope, edit_settings)
            edit_ms = (time.perf_counter() - started) * 1000.0
            self.assertEqual(len(edit_plan.files), 10_000)
            self.assertEqual(edit_plan.action_count, 5_500)
            self.assertEqual(
                {entry.key: entry.count for entry in edit_plan.legend},
                {"write": 5_500, "keep": 2_500, "skip": 2_000},
            )
            self.assertLess(
                edit_ms, 200.0, f"comfy_run edit 10k plan took {edit_ms:.1f} ms (budget: < 200 ms)"
            )

            gc.collect()
            started = time.perf_counter()
            gen_plan = COMFY_RUN_OPERATION.plan(ctx, scope, gen_settings)
            gen_ms = (time.perf_counter() - started) * 1000.0
            self.assertEqual(len(gen_plan.files), 10_000)
            self.assertEqual(gen_plan.makes, 4)
            self.assertLess(
                gen_ms,
                200.0,
                f"comfy_run generate 10k plan took {gen_ms:.1f} ms (budget: < 200 ms)",
            )

            gc.collect()
            started = time.perf_counter()
            show_plan = COMFY_SHOWCASE_OPERATION.plan(ctx, scope, showcase_settings)
            show_ms = (time.perf_counter() - started) * 1000.0
            self.assertEqual(len(show_plan.files), 10_000)
            self.assertEqual(show_plan.makes, 2)
            self.assertLess(
                show_ms,
                200.0,
                f"comfy_showcase 10k plan took {show_ms:.1f} ms (budget: < 200 ms)",
            )


if __name__ == "__main__":
    unittest.main()
