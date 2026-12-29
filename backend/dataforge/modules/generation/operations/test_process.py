import io
import json
import os
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[4]))

from testing_fixtures import isolate_test_database

isolate_test_database()

import httpx
from PIL import Image

from dataforge.assets.constants import STAGING_DIR_NAME
from dataforge.assets.probe.video import SourceProbe
from dataforge.modules.generation.candidates import candidate_write_path, read_candidate_sidecar
from dataforge.modules.generation.operations.process import (
    run_comfy_process_job,
    validate_comfy_process_folder,
)
from testing_fixtures import COMFY_TEST_URL, playable_video_bytes, write_gif

WORKFLOW = {
    "1": {"class_type": "LoadImage", "inputs": {"image": "example.png"}},
    "3": {"class_type": "SaveImage", "inputs": {"filename_prefix": "out", "images": ["1", 0]}},
}

WORKFLOW_WITH_PROMPT = {
    **WORKFLOW,
    "7": {
        "class_type": "CLIPTextEncode",
        "inputs": {"text": "as saved", "clip": ["4", 0]},
        "_meta": {"title": "DataForge Prompt"},
    },
    "8": {
        "class_type": "PrimitiveFloat",
        "inputs": {"value": 0.5},
        "_meta": {"title": "DataForge Denoise"},
    },
}

WORKFLOW_WITH_STYLE = {
    **WORKFLOW,
    "2": {
        "class_type": "LoadImage",
        "inputs": {"image": "style.png"},
        "_meta": {"title": "DataForge Style"},
    },
    "5": {"class_type": "Restyle", "inputs": {"image": ["1", 0], "style": ["2", 0]}},
    "3": {"class_type": "SaveImage", "inputs": {"filename_prefix": "out", "images": ["5", 0]}},
}


def png_bytes(size: tuple[int, int], colour: str = "blue") -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", size, colour).save(buffer, format="PNG")
    return buffer.getvalue()


class Workspace:
    def __init__(self, names: tuple[str, ...] = ("a.png", "b.png")) -> None:
        self._temp = tempfile.TemporaryDirectory()
        root = Path(self._temp.name)
        self.folder = root / "dataset"
        self.folder.mkdir()
        self.presets = root / "presets"
        self.presets.mkdir()
        (self.presets / "upscale.json").write_text(json.dumps(WORKFLOW), encoding="utf-8")
        (self.presets / "prompted.json").write_text(
            json.dumps(WORKFLOW_WITH_PROMPT), encoding="utf-8"
        )
        (self.presets / "restyle.json").write_text(
            json.dumps(WORKFLOW_WITH_STYLE), encoding="utf-8"
        )

        for name in names:
            Image.new("RGB", (16, 16), "red").save(self.folder / name)

        self._previous = os.environ.get("COMFY_WORKFLOWS_DIR")
        os.environ["COMFY_WORKFLOWS_DIR"] = str(self.presets)

    def __enter__(self) -> Workspace:
        return self

    def __exit__(self, *_exc: object) -> None:
        if self._previous is None:
            os.environ.pop("COMFY_WORKFLOWS_DIR", None)
        else:
            os.environ["COMFY_WORKFLOWS_DIR"] = self._previous
        self._temp.cleanup()


def comfy_handler(*, fail_on: set[str] | None = None):
    failing = fail_on or set()
    state = {"count": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path

        if path == "/upload/image":
            return httpx.Response(200, json={"name": "in.png", "subfolder": "dataforge"})

        if path == "/prompt":
            state["count"] += 1
            return httpx.Response(200, json={"prompt_id": f"p-{state['count']}", "node_errors": {}})

        if path.startswith("/history/"):
            prompt_id = path.rsplit("/", 1)[-1]
            if prompt_id in failing:
                return httpx.Response(
                    200,
                    json={
                        prompt_id: {
                            "status": {
                                "status_str": "error",
                                "messages": [
                                    [
                                        "execution_error",
                                        {"node_type": "SaveImage", "exception_message": "boom"},
                                    ]
                                ],
                            }
                        }
                    },
                )
            return httpx.Response(
                200,
                json={
                    prompt_id: {
                        "status": {"completed": True},
                        "outputs": {
                            "3": {
                                "images": [
                                    {"filename": "out.png", "subfolder": "", "type": "output"}
                                ]
                            }
                        },
                    }
                },
            )

        if path == "/view":
            return httpx.Response(200, content=png_bytes((32, 32)))

        return httpx.Response(200, json={})

    return handler


VIDEO_WORKFLOW = {
    "8": {
        "class_type": "VHS_LoadVideo",
        "inputs": {"video": "example.mp4", "force_rate": ["13", 0]},
        "_meta": {"title": "DataForge Input"},
    },
    "11": {
        "class_type": "VHS_VideoCombine",
        "inputs": {"frame_rate": ["16", 0], "filename_prefix": "out", "images": ["8", 0]},
        "_meta": {"title": "DataForge Output"},
    },
    "13": {
        "class_type": "FloatConstant",
        "inputs": {"value": 24},
        "_meta": {"title": "DataForge Rate"},
    },
    "16": {
        "class_type": "ComfyMathExpression",
        "inputs": {"expression": "round(a * b)", "values.a": ["13", 0]},
    },
}


class VideoWorkspace(Workspace):
    def __init__(self, names: tuple[str, ...] = ("clip.mp4",), **kwargs: object) -> None:
        super().__init__(names=())
        (self.presets / "vfi.json").write_text(json.dumps(VIDEO_WORKFLOW), encoding="utf-8")
        for name in names:
            (self.folder / name).write_bytes(
                playable_video_bytes(audio=bool(kwargs.get("audio", False)))
            )


def video_handler(
    *,
    filename: str = "out.mp4",
    content: bytes | None = None,
    output_key: str = "gifs",
    subfolder: str = "",
):
    state = {"count": 0}
    body = playable_video_bytes() if content is None else content
    if content is None and filename.endswith(".gif"):
        with tempfile.TemporaryDirectory() as raw:
            body = write_gif(Path(raw)).read_bytes()

    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path

        if path == "/upload/image":
            return httpx.Response(200, json={"name": "in.mp4", "subfolder": "dataforge"})

        if path == "/prompt":
            state["count"] += 1
            return httpx.Response(200, json={"prompt_id": f"p-{state['count']}", "node_errors": {}})

        if path.startswith("/history/"):
            prompt_id = path.rsplit("/", 1)[-1]
            return httpx.Response(
                200,
                json={
                    prompt_id: {
                        "status": {"completed": True},
                        "outputs": {
                            "9": {
                                "images": [
                                    {"filename": "preview.png", "subfolder": "", "type": "temp"}
                                ]
                            },
                            "11": {
                                output_key: [
                                    {
                                        "filename": filename,
                                        "subfolder": subfolder,
                                        "type": "output",
                                    }
                                ]
                            },
                        },
                    }
                },
            )

        if path == "/view":
            return httpx.Response(200, content=body)

        return httpx.Response(200, json={})

    return handler


def probes(produced: SourceProbe, original: SourceProbe):
    """The fixture MP4 has no decodable frames."""

    def probe(media: Path) -> SourceProbe:
        return produced if media.parent.name == STAGING_DIR_NAME else original

    return probe


def run_with(handler, folder: Path, *, preset: str = "upscale", **kwargs: object) -> dict:

    # Bound before the patch, or the factory would recurse.
    real_client = httpx.Client

    def make_client(
        *_args: object, base_url: str = COMFY_TEST_URL, **_kwargs: object
    ) -> httpx.Client:
        return real_client(base_url=base_url, transport=httpx.MockTransport(handler))

    with patch("dataforge.modules.generation.operations.process.httpx.Client", make_client):
        from testing_fixtures import get_test_context

        app_ctx = get_test_context()
        return run_comfy_process_job(
            folder,
            preset=preset,
            changes=app_ctx.changes,
            app_settings=app_ctx.settings.effective(),
            **kwargs,
        )


class ValidateTests(unittest.TestCase):
    def test_a_missing_folder_is_refused(self) -> None:
        with Workspace() as workspace, self.assertRaises(ValueError) as caught:
            validate_comfy_process_folder(workspace.folder / "nope", preset="upscale")

        self.assertIn("Folder not found", str(caught.exception))

    def test_the_staging_folder_itself_is_refused(self) -> None:
        # Otherwise a second run would stage candidates of candidates.
        with Workspace() as workspace:
            staging = workspace.folder / STAGING_DIR_NAME
            staging.mkdir()
            Image.new("RGB", (16, 16), "red").save(staging / "a.png")

            with self.assertRaises(ValueError) as caught:
                validate_comfy_process_folder(staging, preset="upscale")

            self.assertIn("staging folder", str(caught.exception))

    def test_an_unknown_preset_surfaces_as_a_value_error(self) -> None:
        # A ComfyWorkflowError escaping here would be a 500.
        with Workspace() as workspace, self.assertRaises(ValueError):
            validate_comfy_process_folder(workspace.folder, preset="nope")

    def test_a_generation_preset_is_refused_by_name(self) -> None:
        with Workspace() as workspace:
            (workspace.presets / "txt2img.json").write_text(
                json.dumps(
                    {"9": {"class_type": "SaveImage", "inputs": {"filename_prefix": "out"}}}
                ),
                encoding="utf-8",
            )

            with self.assertRaises(ValueError) as caught:
                validate_comfy_process_folder(workspace.folder, preset="txt2img")

        self.assertIn("Run ComfyUI workflow", str(caught.exception))

    def test_a_folder_with_no_images_is_refused(self) -> None:
        with Workspace(names=()) as workspace, self.assertRaises(ValueError) as caught:
            validate_comfy_process_folder(workspace.folder, preset="upscale")

        self.assertIn("No media", str(caught.exception))

    def test_a_prompt_is_refused_when_the_preset_has_nowhere_to_put_it(self) -> None:
        # It would drop the text in silence.
        with Workspace() as workspace, self.assertRaises(ValueError) as caught:
            validate_comfy_process_folder(
                workspace.folder, preset="upscale", prompt_text="sharp photograph"
            )

        self.assertIn("DataForge Prompt", str(caught.exception))

    def test_a_blank_prompt_is_no_prompt_at_all(self) -> None:
        """Whitespace is the empty box."""
        with Workspace() as workspace:
            validate_comfy_process_folder(workspace.folder, preset="upscale", prompt_text="   ")

    def test_a_custom_input_the_preset_lacks_is_refused(self) -> None:
        with Workspace() as workspace, self.assertRaises(ValueError) as caught:
            validate_comfy_process_folder(workspace.folder, preset="upscale", inputs={"Denoise": 1})

        self.assertIn("DataForge Denoise", str(caught.exception))

    def test_staging_existing_as_a_file_is_refused(self) -> None:
        with Workspace() as workspace:
            (workspace.folder / STAGING_DIR_NAME).write_text("not a folder", encoding="utf-8")

            with self.assertRaises(ValueError) as caught:
                validate_comfy_process_folder(workspace.folder, preset="upscale")

            self.assertIn("cannot be written", str(caught.exception))


class RunJobTests(unittest.TestCase):
    def test_the_prompt_reaches_the_graph_and_the_record(self) -> None:
        submitted: list[dict] = []

        def capturing(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/prompt":
                submitted.append(json.loads(request.content)["prompt"])
            return comfy_handler()(request)

        with Workspace(names=("a.png",)) as workspace:
            run_with(
                capturing,
                workspace.folder,
                preset="prompted",
                prompt_text="  sharp studio photograph  ",
            )

            self.assertEqual(submitted[0]["7"]["inputs"]["text"], "sharp studio photograph")

            stored = read_candidate_sidecar(candidate_write_path(workspace.folder / "a.png"))
            assert stored is not None
            self.assertEqual(stored.prompt_text, "sharp studio photograph")

    def test_caption_in_the_prompt_is_each_files_own_caption(self) -> None:
        submitted: list[dict] = []

        def capturing(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/prompt":
                submitted.append(json.loads(request.content)["prompt"])
            return comfy_handler()(request)

        with Workspace() as workspace:
            (workspace.folder / "a.txt").write_text("a red barn\n", encoding="utf-8")
            run_with(
                capturing,
                workspace.folder,
                preset="prompted",
                prompt_text="restore: {caption}. Also {caption}",
            )

            texts = [graph["7"]["inputs"]["text"] for graph in submitted]
            self.assertEqual(texts, ["restore: a red barn. Also a red barn", "restore: . Also"])

            stored = read_candidate_sidecar(candidate_write_path(workspace.folder / "a.png"))
            assert stored is not None
            self.assertEqual(stored.prompt_text, "restore: a red barn. Also a red barn")

    def test_a_prompt_of_only_the_caption_writes_an_empty_caption_as_empty(self) -> None:
        """Not the preset's saved prompt: the file has no caption to give."""
        submitted: list[dict] = []

        def capturing(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/prompt":
                submitted.append(json.loads(request.content)["prompt"])
            return comfy_handler()(request)

        with Workspace(names=("a.png",)) as workspace:
            (workspace.folder / "a.txt").write_text("  ", encoding="utf-8")
            run_with(capturing, workspace.folder, preset="prompted", prompt_text="{caption}")

            self.assertEqual(submitted[0]["7"]["inputs"]["text"], "")

    def test_an_unreadable_caption_is_not_run_without_it(self) -> None:
        submitted: list[dict] = []

        def capturing(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/prompt":
                submitted.append(json.loads(request.content)["prompt"])
            return comfy_handler()(request)

        with Workspace() as workspace:
            (workspace.folder / "a.txt").write_bytes(b"\xff\xfe broken")
            result = run_with(
                capturing, workspace.folder, preset="prompted", prompt_text="{caption}"
            )

            self.assertEqual(result["stats"]["read_error"], 1)
            self.assertEqual(result["stats"]["success"], 1)
            self.assertEqual(len(submitted), 1)

    def test_an_empty_prompt_leaves_the_graphs_own_text(self) -> None:
        """Empty is not the same as writing "" into it."""
        submitted: list[dict] = []

        def capturing(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/prompt":
                submitted.append(json.loads(request.content)["prompt"])
            return comfy_handler()(request)

        with Workspace(names=("a.png",)) as workspace:
            run_with(capturing, workspace.folder, preset="prompted")

            self.assertEqual(submitted[0]["7"]["inputs"]["text"], "as saved")

            stored = read_candidate_sidecar(candidate_write_path(workspace.folder / "a.png"))
            assert stored is not None
            self.assertIsNone(stored.prompt_text)

    def test_custom_inputs_reach_the_graph_and_the_record(self) -> None:
        submitted: list[dict] = []

        def capturing(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/prompt":
                submitted.append(json.loads(request.content)["prompt"])
            return comfy_handler()(request)

        with Workspace(names=("a.png",)) as workspace:
            run_with(capturing, workspace.folder, preset="prompted", inputs={"Denoise": 0.25})

            self.assertEqual(submitted[0]["8"]["inputs"]["value"], 0.25)

            stored = read_candidate_sidecar(candidate_write_path(workspace.folder / "a.png"))
            assert stored is not None
            self.assertEqual(stored.inputs, {"Denoise": 0.25})

    def test_a_reference_is_uploaded_once_for_every_edited_file(self) -> None:
        submitted: list[dict] = []
        uploads: list[bytes] = []

        def capturing(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/prompt":
                submitted.append(json.loads(request.content)["prompt"])
            if request.url.path == "/upload/image":
                uploads.append(request.read())
                name = f"in-{len(uploads)}.png"
                return httpx.Response(200, json={"name": name, "subfolder": "dataforge"})
            return comfy_handler()(request)

        with Workspace(names=("a.png", "b.png")) as workspace:
            style = workspace.folder.parent / "style.png"
            Image.new("RGB", (8, 8), "green").save(style)
            result = run_with(
                capturing, workspace.folder, preset="restyle", references={"Style": str(style)}
            )

        self.assertEqual(result["stats"]["success"], 2)
        self.assertEqual(len(uploads), 3)
        self.assertEqual({p["2"]["inputs"]["image"] for p in submitted}, {"dataforge/in-1.png"})
        self.assertEqual(
            [p["1"]["inputs"]["image"] for p in submitted],
            ["dataforge/in-2.png", "dataforge/in-3.png"],
        )

    def test_a_reference_the_workflow_needs_is_refused_before_anything_is_staged(self) -> None:
        with Workspace() as workspace:
            with self.assertRaisesRegex(ValueError, "^Style has no file.*Run ComfyUI workflow"):
                run_with(comfy_handler(), workspace.folder, preset="restyle")

            self.assertFalse((workspace.folder / "staging").exists())

    def test_every_image_is_staged_and_the_originals_are_untouched(self) -> None:
        with Workspace() as workspace:
            result = run_with(comfy_handler(), workspace.folder)

            self.assertEqual(result["stats"]["success"], 2)
            for name in ("a.png", "b.png"):
                candidate = workspace.folder / STAGING_DIR_NAME / name
                self.assertTrue(candidate.is_file())
                with Image.open(candidate) as staged:
                    self.assertEqual(staged.size, (32, 32))
                with Image.open(workspace.folder / name) as original:
                    self.assertEqual(original.size, (16, 16))

    def test_a_run_keeps_the_comfyui_it_started_on(self) -> None:
        hosts: list[str] = []
        serve = comfy_handler()

        def handler(request: httpx.Request) -> httpx.Response:
            hosts.append(request.url.host)
            os.environ["COMFY_BASE_URL"] = "http://moved.test"
            return serve(request)

        with (
            Workspace() as workspace,
            patch.dict(os.environ, {"COMFY_BASE_URL": "http://started.test"}),
        ):
            result = run_with(handler, workspace.folder)

        self.assertEqual(result["stats"]["success"], 2)
        self.assertEqual(set(hosts), {"started.test"})

    def test_a_candidate_records_what_produced_it(self) -> None:
        with Workspace(names=("a.png",)) as workspace:
            result = run_with(comfy_handler(), workspace.folder, seed=4321)

            candidate = candidate_write_path(workspace.folder / "a.png")
            stored = read_candidate_sidecar(candidate)
            self.assertIsNotNone(stored)
            assert stored is not None
            self.assertEqual(stored.preset, "upscale")
            self.assertEqual(stored.seed, 4321)
            self.assertEqual(stored.source_name, "a.png")
            self.assertEqual(stored.prompt_id, "p-1")
            self.assertIsNotNone(stored.difference_percent)
            self.assertEqual(result["results"][0]["preview"], str(candidate))

    def test_a_jpeg_source_is_staged_as_the_png_comfyui_returned(self) -> None:
        with Workspace(names=()) as workspace:
            Image.new("RGB", (16, 16), "red").save(workspace.folder / "photo.jpg")

            run_with(comfy_handler(), workspace.folder)

            candidate = workspace.folder / STAGING_DIR_NAME / "photo.png"
            self.assertTrue(candidate.is_file())
            self.assertFalse((workspace.folder / STAGING_DIR_NAME / "photo.jpg").exists())
            with Image.open(candidate) as staged:
                self.assertEqual(staged.format, "PNG")

    def test_a_failed_prompt_is_counted_without_stopping_the_run(self) -> None:
        with Workspace() as workspace:
            result = run_with(comfy_handler(fail_on={"p-1"}), workspace.folder)

            self.assertEqual(result["stats"]["comfy_error"], 1)
            self.assertEqual(result["stats"]["success"], 1)
            self.assertEqual(result["processed"], 2)
            self.assertIn("boom", result["results"][0]["message"])

    def test_a_run_that_skips_everything_still_finishes_at_the_total(self) -> None:
        """Counting a skipped file as unprocessed stalls the bar."""
        with Workspace(names=("a.png", "b.png")) as workspace:
            run_with(comfy_handler(), workspace.folder)
            result = run_with(comfy_handler(), workspace.folder)

            self.assertEqual(result["stats"]["skipped"], 2)
            self.assertEqual(result["processed"], result["total"])

    def test_a_partly_skipped_run_finishes_at_the_total(self) -> None:
        # Staged candidates count as processed.
        with Workspace(names=("a.png",)) as workspace:
            run_with(comfy_handler(), workspace.folder)
            Image.new("RGB", (16, 16), "red").save(workspace.folder / "b.png")

            result = run_with(comfy_handler(), workspace.folder)

            self.assertEqual(result["stats"]["skipped"], 1)
            self.assertEqual(result["stats"]["success"], 1)
            self.assertEqual(result["processed"], result["total"])

    def test_overwriting_reprocesses_an_existing_candidate(self) -> None:
        with Workspace(names=("a.png",)) as workspace:
            run_with(comfy_handler(), workspace.folder)
            result = run_with(comfy_handler(), workspace.folder, overwrite_candidates=True)

            self.assertEqual(result["stats"]["success"], 1)

    def test_an_unreachable_comfy_reports_itself_per_file(self) -> None:
        def refusing(request: httpx.Request) -> httpx.Response:
            raise httpx.ConnectError("refused", request=request)

        with Workspace() as workspace:
            result = run_with(refusing, workspace.folder)

            self.assertEqual(result["stats"]["comfy_error"], 2)
            self.assertIn("not reachable", result["results"][0]["message"])

    def test_waiting_on_comfy_holds_no_file_claim_and_staging_does(self) -> None:
        from testing_fixtures import get_test_context

        observed: dict[str, bool] = {}
        serve = comfy_handler()
        app_ctx = get_test_context()

        with Workspace(names=("a.png",)) as workspace:
            media = workspace.folder / "a.png"
            dest = candidate_write_path(media)

            def checking_handler(request: httpx.Request) -> httpx.Response:
                if request.url.path.startswith("/history/"):
                    observed["claimed_during_wait"] = app_ctx.claims.is_claimed(
                        media
                    ) or app_ctx.claims.is_claimed(dest)
                elif request.url.path == "/view":
                    observed["claimed_during_stage"] = app_ctx.claims.is_claimed(
                        media
                    ) and app_ctx.claims.is_claimed(dest)
                return serve(request)

            result = run_with(checking_handler, workspace.folder)

            self.assertEqual(result["stats"]["success"], 1)
            self.assertFalse(observed["claimed_during_wait"])
            self.assertTrue(observed["claimed_during_stage"])
            self.assertEqual(app_ctx.changes.list_rows(folder=workspace.folder), [])


class VideoJobTests(unittest.TestCase):
    def run_video(self, workspace, handler=None, *, produced=None, original=None, **kwargs):
        produced = produced or SourceProbe(frame_rate=48.0, size=(1920, 1080), seconds=10.0)
        original = original or SourceProbe(frame_rate=24.0, size=(960, 540), seconds=10.0)

        with patch(
            "dataforge.modules.generation.operations.process.probe_source",
            probes(produced, original),
        ):
            return run_with(handler or video_handler(), workspace.folder, preset="vfi", **kwargs)

    def test_a_clip_is_staged_under_the_container_comfyui_produced(self) -> None:
        with VideoWorkspace() as workspace:
            result = self.run_video(workspace)

            self.assertEqual(result["stats"]["success"], 1)
            staging = workspace.folder / STAGING_DIR_NAME
            candidate = staging / "clip.mp4"
            self.assertEqual(candidate.read_bytes(), playable_video_bytes())
            # The output node wins over the preview the graph also wrote.
            self.assertFalse((staging / "clip.png").exists())

    def test_the_record_carries_both_sides_of_the_interpolation(self) -> None:
        with VideoWorkspace() as workspace:
            self.run_video(workspace)

            stored = read_candidate_sidecar(workspace.folder / STAGING_DIR_NAME / "clip.mp4")
            assert stored is not None
            self.assertEqual((stored.source_frame_rate, stored.frame_rate), (24.0, 48.0))
            self.assertEqual((stored.source_frame_count, stored.frame_count), (240, 480))
            self.assertEqual(
                (stored.source_duration_seconds, stored.duration_seconds), (10.0, 10.0)
            )
            self.assertFalse(stored.length_mismatch)
            self.assertFalse(stored.dropped_audio)

    def test_a_short_clip_is_staged_but_flagged(self) -> None:
        """A truncated render is still worth reviewing."""
        with VideoWorkspace() as workspace:
            self.run_video(
                workspace,
                produced=SourceProbe(frame_rate=48.0, size=(1920, 1080), seconds=4.0),
            )

            stored = read_candidate_sidecar(workspace.folder / STAGING_DIR_NAME / "clip.mp4")
            assert stored is not None
            self.assertTrue(stored.length_mismatch)

    def test_a_slow_motion_clip_is_flagged(self) -> None:
        # The output frame rate was never doubled.
        with VideoWorkspace() as workspace:
            self.run_video(
                workspace,
                produced=SourceProbe(frame_rate=24.0, size=(1920, 1080), seconds=20.0),
            )

            stored = read_candidate_sidecar(workspace.folder / STAGING_DIR_NAME / "clip.mp4")
            assert stored is not None
            self.assertTrue(stored.length_mismatch)

    def test_rounding_alone_is_not_a_mismatch(self) -> None:
        with VideoWorkspace() as workspace:
            self.run_video(
                workspace,
                produced=SourceProbe(frame_rate=48.0, size=(1920, 1080), seconds=10.1),
            )

            stored = read_candidate_sidecar(workspace.folder / STAGING_DIR_NAME / "clip.mp4")
            assert stored is not None
            self.assertFalse(stored.length_mismatch)

    def test_an_unmeasurable_clip_is_staged_without_a_flag(self) -> None:
        """Unknown never flags."""
        with VideoWorkspace() as workspace:
            self.run_video(workspace, produced=SourceProbe(), original=SourceProbe())

            stored = read_candidate_sidecar(workspace.folder / STAGING_DIR_NAME / "clip.mp4")
            assert stored is not None
            self.assertIsNone(stored.duration_seconds)
            self.assertFalse(stored.length_mismatch)

    def test_a_dropped_audio_track_is_recorded(self) -> None:
        with VideoWorkspace(audio=True) as workspace:
            self.run_video(workspace)

            stored = read_candidate_sidecar(workspace.folder / STAGING_DIR_NAME / "clip.mp4")
            assert stored is not None
            self.assertTrue(stored.dropped_audio)

    def test_an_unreadable_candidate_is_not_staged(self) -> None:
        with VideoWorkspace(audio=True) as workspace:
            result = self.run_video(workspace, video_handler(content=b"not really an mp4"))

            stored = read_candidate_sidecar(workspace.folder / STAGING_DIR_NAME / "clip.mp4")
            self.assertIsNone(stored)
            self.assertEqual(result["stats"]["comfy_error"], 1)

    def test_a_container_the_gallery_cannot_list_is_refused_by_name(self) -> None:
        with VideoWorkspace() as workspace:
            result = self.run_video(workspace, video_handler(filename="out.webm"))

            self.assertEqual(result["stats"]["comfy_error"], 1)
            self.assertIn("webm", result["results"][0]["message"])
            self.assertFalse((workspace.folder / STAGING_DIR_NAME / "clip.webm").exists())

    def test_a_re_run_into_a_new_container_leaves_one_candidate(self) -> None:
        with VideoWorkspace() as workspace:
            self.run_video(workspace)
            self.run_video(workspace, video_handler(filename="out.gif"), overwrite_candidates=True)

            staged = sorted(
                path.name
                for path in (workspace.folder / STAGING_DIR_NAME).iterdir()
                if path.suffix in {".mp4", ".gif"}
            )
            self.assertEqual(staged, ["clip.gif"])

    def test_a_cancel_does_not_wait_out_the_file_ahead_of_it(self) -> None:
        """Blocking on the lock would ignore cancel for minutes."""
        calls = {"n": 0}

        def should_cancel() -> bool:
            # False once, so run_media_job's pre-check lets the file start.
            calls["n"] += 1
            return calls["n"] > 1

        with VideoWorkspace() as workspace:
            from dataforge.engine.resources import ResourcePool

            pool = ResourcePool()
            cancel_event = threading.Event()
            release = threading.Event()
            acquired = threading.Event()

            def hold_comfy() -> None:
                with pool.acquire("comfy", threading.Event()):
                    acquired.set()
                    release.wait(timeout=10)

            holder = threading.Thread(target=hold_comfy, daemon=True)
            holder.start()
            self.assertTrue(acquired.wait(timeout=5))
            cancel_event.set()
            outcome: dict[str, object] = {}

            def run() -> None:
                outcome["result"] = self.run_video(
                    workspace,
                    should_cancel=should_cancel,
                    acquire_slot=lambda resource: pool.acquire(resource, cancel_event),
                )

            try:
                worker = threading.Thread(target=run, daemon=True)
                worker.start()
                worker.join(timeout=10)
                self.assertFalse(worker.is_alive(), "cancel blocked behind the comfy slot")
            finally:
                release.set()
                holder.join(timeout=5)

            self.assertEqual(outcome["result"]["stats"].get("cancelled"), 1)

    def test_a_clip_filed_under_the_images_key_is_still_staged_as_a_clip(self) -> None:
        """SwiftVR reports its file under "images"; the suffix decides."""
        with VideoWorkspace() as workspace:
            result = self.run_video(
                workspace,
                video_handler(
                    filename="DataForge_ab12cd34_clip.mp4", output_key="images", subfolder="video"
                ),
            )

            self.assertEqual(result["stats"]["success"], 1)
            candidate = workspace.folder / STAGING_DIR_NAME / "clip.mp4"
            self.assertEqual(candidate.read_bytes(), playable_video_bytes())

    def test_stills_and_clips_in_one_folder_are_all_sent(self) -> None:
        with VideoWorkspace(names=("clip.mp4",)) as workspace:
            Image.new("RGB", (16, 16), "red").save(workspace.folder / "photo.png")

            result = self.run_video(workspace)

            self.assertEqual(result["total"], 2)

    def test_websocket_step_progress_reaches_on_step_while_processing(self) -> None:
        from contextlib import contextmanager

        from dataforge.engine.runner import StepSnapshot
        from dataforge.platform.comfy.progress import StepProgress

        seen: list[StepSnapshot] = []
        plans: list[object] = []

        @contextmanager
        def fake_watch(_client_id: str, on_progress, **kwargs):
            plans.append(kwargs.get("plan"))
            on_progress(StepProgress(1, 10, None, "2026-01-01T00:00:01Z"))
            on_progress(StepProgress(2, 10, 0.75, "2026-01-01T00:00:01.75Z", 6.0, 7.5))
            yield

        with (
            Workspace(names=("a.png",)) as workspace,
            patch("dataforge.modules.generation.generator.watch_step_progress", fake_watch),
        ):
            result = run_with(
                comfy_handler(),
                workspace.folder,
                on_step=seen.append,
            )

        self.assertEqual(result["stats"]["success"], 1)
        self.assertEqual(len(plans), 1)
        self.assertIsNotNone(plans[0])
        self.assertEqual(
            seen,
            [
                StepSnapshot(1, 10, None, "2026-01-01T00:00:01Z", None, None),
                StepSnapshot(2, 10, 0.75, "2026-01-01T00:00:01.75Z", 6.0, 7.5),
            ],
        )

    def test_each_processed_file_uses_its_own_client_id_and_shares_step_session(self) -> None:
        from contextlib import contextmanager

        watched_ids: list[str] = []
        sessions: list[object] = []
        prompt_ids: list[str] = []
        base = comfy_handler()

        def handler(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/prompt":
                prompt_ids.append(json.loads(request.content)["client_id"])
            return base(request)

        @contextmanager
        def fake_watch(client_id: str, _on_progress, **kwargs):
            watched_ids.append(client_id)
            sessions.append(kwargs.get("session"))
            yield

        with (
            Workspace(names=("a.png", "b.png")) as workspace,
            patch("dataforge.modules.generation.generator.watch_step_progress", fake_watch),
        ):
            result = run_with(handler, workspace.folder, on_step=lambda _snap: None)

        self.assertEqual(result["stats"]["success"], 2)
        self.assertEqual(watched_ids, prompt_ids)
        self.assertEqual(len(set(watched_ids)), 2)
        self.assertIsNotNone(sessions[0])
        self.assertIs(sessions[0], sessions[1])


if __name__ == "__main__":
    unittest.main()
