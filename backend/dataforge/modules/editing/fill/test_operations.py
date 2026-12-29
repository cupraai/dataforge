from __future__ import annotations

from testing_fixtures import isolate_test_database

isolate_test_database()

import io
import json
import threading
import time
import unittest
from collections.abc import Callable
from contextlib import suppress
from unittest.mock import patch

import httpx
from PIL import Image

from dataforge.assets import edit_state as edit_sidecars
from dataforge.engine.model import DirectLimitError
from dataforge.modules.editing import image as image_edit
from dataforge.modules.editing.fill.chain import (
    FillUnavailableError,
    file_digest,
    load_result,
    save_result,
)
from dataforge.modules.editing.fill.operations import (
    cancel_fill_operation,
    get_fill_operation,
    start_fill,
)
from dataforge.modules.editing.fill.test_chain import (
    ResultsFolder,
    make_fill,
    mask_png,
    painted,
    solid_asset,
)
from dataforge.modules.editing.fill.workflow import DEFAULT_FILL_INSTRUCTION
from dataforge.modules.editing.wire import FillBox, ImageEditSpec, ImageFillRequest
from dataforge.platform.wire import AppSettingsUpdate
from testing_fixtures import (
    TempMediaFolder,
    clear_direct_runs,
    forget_saved_settings,
    get_test_context,
    mock_comfy_client,
)

PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"


def uploaded_image(request: httpx.Request) -> Image.Image:
    """The PNG inside a multipart upload; Pillow stops reading at its IEND."""
    content = request.content
    with Image.open(io.BytesIO(content[content.index(PNG_SIGNATURE) :])) as opened:
        opened.load()
        return opened.copy()


class FakeComfy:
    """Answers the endpoints one fill uses, finishing the prompt after ``polls`` history reads."""

    def __init__(
        self,
        *,
        polls: int = 1,
        queue: Callable[[], dict] | None = None,
        output: Callable[[Image.Image], Image.Image] | None = None,
        models: dict[str, tuple[str, list[str]]] | None = None,
    ) -> None:
        self.polls = polls
        #: Loader class to its file input and listed files; ComfyUI describes others as `{}`.
        self.models = models or {}
        self.queue = queue or (lambda: {"queue_running": [[0, "p-1", {}]], "queue_pending": []})
        self.output = output or (lambda source: Image.new("RGB", source.size, (255, 0, 255)))
        self.uploads: list[Image.Image] = []
        self.prompts: list[dict] = []
        self.calls: list[tuple[str, str]] = []
        self.interrupted: list[dict] = []
        self.deleted: list[dict] = []
        self.history_reads = 0
        self.statuses: list[str] = []
        self.operation_id: str | None = None

    def handler(self, request: httpx.Request) -> httpx.Response:
        path, method = request.url.path, request.method
        self.calls.append((method, path))
        class_type = path.removeprefix("/object_info/")
        if class_type in self.models:
            key, files = self.models[class_type]
            info = {"input": {"required": {key: [files, {}]}}}
            return httpx.Response(200, json={class_type: info})
        if path.startswith("/object_info/"):
            return httpx.Response(200, json={})
        if path == "/upload/image":
            self.uploads.append(uploaded_image(request))
            return httpx.Response(200, json={"name": f"u{len(self.uploads)}.png", "subfolder": ""})
        if path == "/prompt":
            self.prompts.append(json.loads(request.content)["prompt"])
            return httpx.Response(200, json={"prompt_id": "p-1"})
        if path == "/queue" and method == "GET":
            return httpx.Response(200, json=self.queue())
        if path == "/queue":
            self.deleted.append(json.loads(request.content))
            return httpx.Response(200, json={})
        if path == "/interrupt":
            self.interrupted.append(json.loads(request.content))
            return httpx.Response(200, json={})
        if path == "/history/p-1":
            self.history_reads += 1
            if self.operation_id is not None:
                operation = get_fill_operation(self.operation_id, engine=get_test_context().engine)
                if operation is not None:
                    self.statuses.append(operation.status)
            if self.history_reads <= self.polls:
                return httpx.Response(200, json={})
            entry = {
                "status": {"completed": True, "status_str": "success"},
                "outputs": {
                    "14": {"images": [{"filename": "out.png", "subfolder": "", "type": "output"}]}
                },
            }
            return httpx.Response(200, json={"p-1": entry})
        if path == "/view":
            buffer = io.BytesIO()
            self.output(self.uploads[0]).save(buffer, format="PNG")
            return httpx.Response(200, content=buffer.getvalue())
        return httpx.Response(404, json={})


def wait_until_finished(operation_id: str, timeout: float = 10.0):
    engine = get_test_context().engine
    terminal = {"succeeded", "failed", "cancelled"}
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        operation = get_fill_operation(operation_id, engine=engine)
        if operation is not None and operation.status in terminal:
            return operation
        time.sleep(0.01)
    raise AssertionError(f"Fill {operation_id} did not finish")


def refused(request: httpx.Request) -> httpx.Response:
    raise httpx.ConnectError("refused", request=request)


class FillJobCase(ResultsFolder):
    def setUp(self) -> None:
        super().setUp()
        self.ctx = get_test_context()
        self.engine = self.ctx.engine
        self.changes = self.ctx.changes
        forget_saved_settings(self.ctx.settings)
        # For the whole test: the worker opens its client after start_fill returns.
        self.comfy_handler: Callable[[httpx.Request], httpx.Response] = refused
        comfy = patch(
            "dataforge.modules.editing.fill.operations.open_comfy_client",
            lambda _timeout, **_kwargs: mock_comfy_client(
                lambda request: self.comfy_handler(request)
            ),
        )
        comfy.start()
        self.addCleanup(comfy.stop)
        clear_direct_runs(self.engine)
        poll = patch("dataforge.platform.comfy.execution.COMFY_POLL_INTERVAL_SECONDS", 0.01)
        poll.start()
        self.addCleanup(poll.stop)
        self.folder = TempMediaFolder()
        self.root = self.folder.__enter__()
        self.addCleanup(self.folder.__exit__, None, None, None)
        self.media = self.root / "scene.png"
        Image.new("RGB", (400, 300), (20, 40, 60)).save(self.media)

    def tearDown(self) -> None:
        # A thread still polling a fake that never finishes would outlive the test.
        runs = self.engine.list_direct("image_fill")
        for run in runs:
            cancel_fill_operation(run.id, engine=self.engine)
        for run in runs:
            with suppress(AssertionError):
                wait_until_finished(run.id)
        clear_direct_runs(self.engine)

    def request(self, **changes) -> ImageFillRequest:
        values = {
            "mask_png": mask_png(painted((400, 300), (150, 100, 220, 160))),
            "preset": "quality",
            "seed": 1234,
            **changes,
        }
        return ImageFillRequest.model_validate(values)

    def run_fill(
        self,
        fake: FakeComfy,
        request: ImageFillRequest | None = None,
        *,
        handler: Callable[[httpx.Request], httpx.Response] | None = None,
    ):
        self.comfy_handler = handler or fake.handler
        operation = start_fill(self.media, request or self.request(), engine=self.engine)
        fake.operation_id = operation.id
        return wait_until_finished(operation.id)


class SuccessTests(FillJobCase):
    def test_a_generation_stores_its_patch_and_reports_the_fill(self) -> None:
        fake = FakeComfy(polls=2)

        operation = self.run_fill(fake)

        self.assertEqual(operation.status, "succeeded", operation.error)
        fill = operation.fill
        assert fill is not None
        self.assertIsNone(fill.parent_id)
        self.assertEqual(fill.seed, 1234)
        self.assertEqual(fill.source_digest, file_digest(self.media))
        self.assertTrue(fill.workflow.startswith("qwen21_fill_quality@"))
        stored = load_result(self.media, fill.id)
        assert stored is not None
        self.assertEqual(
            stored.generated.getpixel((stored.blend.width // 2, stored.blend.height // 2)),
            (255, 0, 255, 255),
        )
        # Running is reported once ComfyUI picks the prompt up, not merely when it is queued.
        self.assertIn("running", fake.statuses)

    def test_the_prompt_carries_the_mask_models_steps_cfg_and_seed(self) -> None:
        fake = FakeComfy()

        self.run_fill(fake, self.request(instruction="a wooden bench."))

        prompt = fake.prompts[0]
        by_class = {node["class_type"]: node["inputs"] for node in prompt.values()}
        self.assertEqual(by_class["LoadImage"]["image"], "u1.png")
        self.assertEqual(by_class["LoadImageMask"]["image"], "u2.png")
        self.assertEqual(
            by_class["UNETLoader"]["unet_name"], "qwen_image_2.1_int8_convrot.safetensors"
        )
        self.assertIn("a wooden bench", by_class["TextEncodeQwenImage21"]["prompt"])
        self.assertNotIn("LoraLoaderModelOnly", by_class)
        titled = {node.get("_meta", {}).get("title"): node["inputs"] for node in prompt.values()}
        self.assertEqual(titled["DataForge Seed"]["value"], 1234)
        self.assertEqual(titled["DataForge Steps"]["value"], 30)
        self.assertEqual(by_class["KSampler"]["cfg"], 3.0)
        # The mask that went up is binary and the size of the image beside it.
        image, mask = fake.uploads
        self.assertEqual(image.size, mask.size)
        self.assertEqual(set(mask.convert("L").get_flattened_data()), {0, 255})

    def test_a_saved_quality_cfg_reaches_the_sampler(self) -> None:
        self.ctx.settings.update(AppSettingsUpdate(fill_quality_cfg=5.5))
        fake = FakeComfy()

        self.run_fill(fake)

        by_class = {node["class_type"]: node["inputs"] for node in fake.prompts[0].values()}
        self.assertEqual(by_class["KSampler"]["cfg"], 5.5)

    def test_subfolder_files_are_sent_as_comfyui_lists_them(self) -> None:
        self.ctx.settings.update(
            AppSettingsUpdate(
                fill_diffusion_model="QW21/model.safetensors",
                fill_turbo_lora="QW21/turbo.safetensors",
            )
        )
        fake = FakeComfy(
            models={
                "UNETLoader": ("unet_name", ["QW21\\model.safetensors"]),
                "LoraLoaderModelOnly": ("lora_name", ["QW21\\turbo.safetensors"]),
                "VAELoader": ("vae_name", ["QW21\\other_vae.safetensors"]),
            }
        )

        operation = self.run_fill(fake, self.request(preset="fast"))

        self.assertEqual(operation.status, "succeeded", operation.error)
        by_class = {node["class_type"]: node["inputs"] for node in fake.prompts[0].values()}
        self.assertEqual(by_class["UNETLoader"]["unet_name"], "QW21\\model.safetensors")
        self.assertEqual(by_class["LoraLoaderModelOnly"]["lora_name"], "QW21\\turbo.safetensors")
        # A file ComfyUI does not list is sent as set, so ComfyUI names it.
        self.assertEqual(by_class["VAELoader"]["vae_name"], "qwen_image_2.1_vae_bf16.safetensors")

    def test_a_second_fill_is_generated_on_top_of_the_first(self) -> None:
        first = solid_asset(
            make_fill(
                FillBox(left=0, top=0, width=400, height=300), digest=file_digest(self.media)
            ),
            color=(0, 255, 0, 255),
        )
        save_result(self.media, first)
        fake = FakeComfy()

        operation = self.run_fill(fake, self.request(fills=[first.fill.model_dump()]))

        assert operation.fill is not None
        self.assertEqual(operation.fill.parent_id, first.fill.id)
        # The crop the model saw already shows the first fill.
        self.assertEqual(fake.uploads[0].convert("RGB").getpixel((0, 0)), (0, 255, 0))

    def test_websocket_steps_report_progress_and_clear_on_completion(self) -> None:
        from contextlib import contextmanager

        from dataforge.platform.comfy.progress import StepProgress

        fake = FakeComfy(polls=2)
        published: list[dict[str, object]] = []
        observed: list[tuple[str, int | None, int | None, float | None, float | None]] = []
        plans: list[object] = []

        @contextmanager
        def fake_watch(_client_id: str, on_progress, **kwargs):
            plans.append(kwargs.get("plan"))
            on_progress(StepProgress(1, 30, None, "2026-01-01T00:00:01Z"))
            on_progress(StepProgress(6, 30, 1.5, "2026-01-01T00:00:08.5Z", 36.0, 45.0))
            yield

        original_handler = fake.handler

        def handler(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/history/p-1" and fake.operation_id is not None:
                op = get_fill_operation(fake.operation_id, engine=self.engine)
                if op is not None:
                    observed.append(
                        (
                            op.status,
                            op.step,
                            op.steps,
                            op.seconds_per_step,
                            op.step_remaining_seconds,
                        )
                    )
            return original_handler(request)

        with (
            patch("dataforge.modules.editing.fill.operations.watch_step_progress", fake_watch),
            patch.object(
                self.ctx.events,
                "publish_to_tabs",
                lambda _tabs, payload: published.append(payload),
            ),
        ):
            self.comfy_handler = handler
            started = start_fill(self.media, self.request(), tab="tab-1", engine=self.engine)
            fake.operation_id = started.id
            finished = wait_until_finished(started.id)

        self.assertEqual(finished.status, "succeeded", finished.error)
        self.assertIsNone(finished.step)
        self.assertIsNone(finished.steps)
        self.assertIsNone(finished.seconds_per_step)
        self.assertIsNone(finished.step_updated_at)
        self.assertIsNone(finished.step_remaining_seconds)
        self.assertEqual(len(plans), 1)
        self.assertIsNotNone(plans[0])
        # Neither queued nor a late on_running poll overwrote the WebSocket step snapshot.
        self.assertIn(("running", 6, 30, 1.5, 36.0), observed)
        step_events = [
            e for e in published if isinstance(e.get("fill"), dict) and e["fill"].get("step") == 6
        ]
        self.assertEqual(len(step_events), 1)
        self.assertAlmostEqual(float(step_events[0]["progress"]), 6 / 30)
        self.assertEqual(step_events[0]["fill"]["seconds_per_step"], 1.5)
        self.assertEqual(step_events[0]["fill"]["step_remaining_seconds"], 36.0)
        self.assertEqual(published[-1]["status"], "completed")
        self.assertIsNone(published[-1]["fill"]["step"])
        self.assertIsNone(published[-1]["fill"]["step_remaining_seconds"])


class RefusalTests(FillJobCase):
    def test_a_missing_parent_fill_is_refused_before_anything_is_queued(self) -> None:
        missing = make_fill(
            FillBox(left=0, top=0, width=40, height=30), digest=file_digest(self.media)
        )
        fake = FakeComfy()

        with self.assertRaises(FillUnavailableError):
            self.run_fill(fake, self.request(fills=[missing.model_dump()]))

        self.assertEqual(fake.calls, [])
        self.assertEqual(self.engine.list_direct("image_fill"), [])

    def test_one_file_generates_one_fill_at_a_time(self) -> None:
        self.comfy_handler = FakeComfy(polls=10_000).handler

        start_fill(self.media, self.request(), engine=self.engine)
        with self.assertRaises(DirectLimitError):
            start_fill(self.media, self.request(), engine=self.engine)

    def test_global_active_limit_caps_fills_at_four(self) -> None:
        self.comfy_handler = FakeComfy(polls=10_000).handler
        extras = []
        for idx in range(5):
            path = self.root / f"extra_{idx}.png"
            Image.new("RGB", (400, 300), (20, 40, 60)).save(path)
            extras.append(path)

        for path in extras[:4]:
            start_fill(path, self.request(), engine=self.engine)

        with self.assertRaises(DirectLimitError):
            start_fill(extras[4], self.request(), engine=self.engine)

    def test_an_empty_instruction_sends_the_default_removal(self) -> None:
        fake = FakeComfy()

        operation = self.run_fill(fake, self.request(instruction="  "))

        assert operation.fill is not None
        self.assertEqual(operation.fill.instruction, "")
        by_class = {node["class_type"]: node["inputs"] for node in fake.prompts[0].values()}
        self.assertIn(DEFAULT_FILL_INSTRUCTION, by_class["TextEncodeQwenImage21"]["prompt"])


class FailureTests(FillJobCase):
    def test_an_answer_of_the_wrong_size_fails_and_stores_nothing(self) -> None:
        fake = FakeComfy(output=lambda _source: Image.new("RGB", (17, 17)))

        operation = self.run_fill(fake)

        self.assertEqual(operation.status, "failed")
        self.assertIn("17 x 17", operation.error or "")
        self.assertIsNone(load_result(self.media, operation.id))

    def test_something_that_is_not_an_image_fails(self) -> None:
        fake = FakeComfy()
        original = fake.handler

        def handler(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/view":
                return httpx.Response(200, content=b"not a png")
            return original(request)

        operation = self.run_fill(fake, handler=handler)

        self.assertEqual(operation.status, "failed")
        self.assertIn("not an image", operation.error or "")

    def test_a_timeout_stops_the_prompt_and_fails(self) -> None:
        fake = FakeComfy(polls=10_000)

        with patch(
            "dataforge.modules.editing.fill.operations.get_comfy_image_timeout", return_value=0.05
        ):
            operation = self.run_fill(fake)

        self.assertEqual(operation.status, "failed")
        self.assertIn("did not finish", operation.error or "")
        self.assertEqual(fake.interrupted, [{"prompt_id": "p-1"}])

    def test_an_unreachable_comfyui_fails_with_that_reason(self) -> None:
        operation = self.run_fill(FakeComfy(), handler=refused)

        self.assertEqual(operation.status, "failed")
        self.assertIn("not reachable", operation.error or "")

    def test_an_execution_error_is_reported_from_history(self) -> None:
        fake = FakeComfy()
        original = fake.handler

        def handler(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/history/p-1":
                entry = {
                    "status": {
                        "status_str": "error",
                        "messages": [
                            [
                                "execution_error",
                                {"exception_message": "OOM", "node_type": "KSampler"},
                            ]
                        ],
                    }
                }
                return httpx.Response(200, json={"p-1": entry})
            return original(request)

        operation = self.run_fill(fake, handler=handler)

        self.assertEqual(operation.status, "failed")
        self.assertEqual(operation.error, "KSampler: OOM")


class CancelTests(FillJobCase):
    def _cancel_midway(self, fake: FakeComfy):
        self.comfy_handler = fake.handler
        operation = start_fill(self.media, self.request(), engine=self.engine)
        deadline = time.monotonic() + 5
        while fake.history_reads == 0 and time.monotonic() < deadline:
            time.sleep(0.01)
        cancel_fill_operation(operation.id, engine=self.engine)
        return wait_until_finished(operation.id)

    def test_cancel_while_queued_drops_only_our_prompt(self) -> None:
        fake = FakeComfy(
            polls=10_000,
            queue=lambda: {
                "queue_running": [[0, "someone-else", {}]],
                "queue_pending": [[1, "p-1", {}]],
            },
        )

        operation = self._cancel_midway(fake)

        self.assertEqual(operation.status, "cancelled")
        self.assertEqual(fake.deleted, [{"delete": ["p-1"]}])
        self.assertEqual(fake.interrupted, [])

    def test_cancel_while_running_interrupts_our_prompt(self) -> None:
        fake = FakeComfy(polls=10_000)

        operation = self._cancel_midway(fake)

        self.assertEqual(operation.status, "cancelled")
        self.assertEqual(fake.interrupted, [{"prompt_id": "p-1"}])

    def test_cancel_never_touches_a_prompt_that_is_not_ours(self) -> None:
        fake = FakeComfy(
            polls=10_000,
            queue=lambda: {"queue_running": [[0, "someone-else", {}]], "queue_pending": []},
        )

        operation = self._cancel_midway(fake)

        self.assertEqual(operation.status, "cancelled")
        self.assertEqual((fake.interrupted, fake.deleted), ([], []))

    def test_cancel_while_waiting_for_comfy_slot_queues_nothing(self) -> None:
        fake = FakeComfy()
        self.comfy_handler = fake.handler
        hold = threading.Event()
        acquired = threading.Event()

        def hold_comfy_slot() -> None:
            with self.engine._resources.acquire("comfy", threading.Event()):
                acquired.set()
                hold.wait(timeout=5)

        holder = threading.Thread(target=hold_comfy_slot, daemon=True)
        holder.start()
        self.assertTrue(acquired.wait(timeout=5))
        try:
            operation = start_fill(self.media, self.request(), engine=self.engine)
            current = get_fill_operation(operation.id, engine=self.engine)
            assert current is not None
            self.assertEqual(current.status, "waiting")
            cancel_fill_operation(operation.id, engine=self.engine)
            finished = wait_until_finished(operation.id)
        finally:
            hold.set()
            holder.join(timeout=5)

        self.assertEqual(finished.status, "cancelled")
        self.assertEqual(fake.prompts, [])

    def test_lost_race_cancel_preserves_succeeded_fill_details(self) -> None:
        from dataforge.engine.operation import Run
        from dataforge.modules.editing.fill.operations import fill_response_from_run
        from dataforge.modules.editing.wire import ImageFillOperationResponse

        fill = make_fill(
            FillBox(left=0, top=0, width=10, height=10), digest=file_digest(self.media)
        )
        succeeded_details = ImageFillOperationResponse(
            id=fill.id,
            path=str(self.media),
            status="succeeded",
            preset="quality",
            fill=fill,
        )
        run = Run(
            id=fill.id,
            operation="image_fill",
            folder=str(self.root),
            target=str(self.media),
            status="cancelled",
            details=succeeded_details,
            direct=True,
        )
        response = fill_response_from_run(run)
        self.assertEqual(response.status, "succeeded")
        self.assertEqual(response.fill, fill)

        waiting_details = succeeded_details.model_copy(update={"status": "waiting", "fill": None})
        waiting_run = Run(
            id=fill.id,
            operation="image_fill",
            folder=str(self.root),
            target=str(self.media),
            status="cancelled",
            details=waiting_details,
            direct=True,
        )
        self.assertEqual(fill_response_from_run(waiting_run).status, "cancelled")


class StaleResultTests(FillJobCase):
    def test_a_result_made_before_an_external_replacement_cannot_be_applied(self) -> None:
        operation = self.run_fill(FakeComfy())
        assert operation.fill is not None
        image_edit.apply_image_edit(self.media, ImageEditSpec(rotate=180), changes=self.changes)
        Image.new("RGB", (400, 300), (200, 0, 0)).save(self.media)
        replacement = self.media.read_bytes()

        with self.assertRaisesRegex(FillUnavailableError, "original changed"):
            image_edit.apply_image_edit(
                self.media, ImageEditSpec(fills=[operation.fill]), changes=self.changes
            )

        # Adopted as the new original, and left clean without an orphaned backup.
        self.assertEqual(self.media.read_bytes(), replacement)
        self.assertFalse(edit_sidecars.backup_path_for(self.media).exists())

    def test_the_source_is_not_held_while_the_model_runs(self) -> None:
        fake = FakeComfy(polls=10_000)
        self.comfy_handler = fake.handler
        start_fill(self.media, self.request(), engine=self.engine)
        deadline = time.monotonic() + 5
        while fake.history_reads == 0 and time.monotonic() < deadline:
            time.sleep(0.01)

        # An edit from another request goes through while the fill waits on ComfyUI.
        done = threading.Event()

        def edit() -> None:
            image_edit.apply_image_edit(self.media, ImageEditSpec(rotate=90), changes=self.changes)
            done.set()

        threading.Thread(target=edit, daemon=True).start()
        self.assertTrue(done.wait(5))


if __name__ == "__main__":
    unittest.main()
