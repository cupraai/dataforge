from __future__ import annotations

import io
import json
import os
import re
import tempfile
import threading
import unittest
from collections.abc import Generator
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch

import httpx
from PIL import Image

from dataforge.assets.project_files import now_iso
from dataforge.modules.studio.failures import list_failures
from dataforge.modules.studio.project import list_projects, open_project, save_project
from dataforge.modules.studio.render import (
    STUDIO_PROMPT_OPERATION_ID,
    STUDIO_RENDER_OPERATION_ID,
    active_renders,
    start_renders,
    stop_renders,
)
from dataforge.modules.studio.sending import text_to_send
from dataforge.modules.studio.takes import read_takes, takes_folder
from dataforge.modules.studio.wire import StudioProject, StudioRenderSettings, StudioTakeRecord
from testing_fixtures import (
    COMFY_TEST_URL,
    claimed_elsewhere,
    get_test_context,
    playable_video_bytes,
    wait_for_job,
    write_image,
    write_wav,
)

_SAVE = {"class_type": "SaveImage", "inputs": {"filename_prefix": "out", "images": ["7", 0]}}


def _loader(kind: str, key: str, name: str) -> dict:
    title = {"title": f"DataForge {name}"}
    return {"class_type": kind, "inputs": {key: "saved"}, "_meta": title}


#: Two pictures, a clip with its sound, and a sound, as a MiniMax H3 export wires them.
REFERENCE_WORKFLOW = {
    "3": {
        "class_type": "CLIPTextEncode",
        "inputs": {"text": "as saved", "clip": ["4", 0]},
        "_meta": {"title": "DataForge Prompt"},
    },
    "4": {"class_type": "CLIPLoader", "inputs": {"clip_name": "text.safetensors"}},
    "5": {
        "class_type": "MiniMaxH3ReferenceToVideo",
        "inputs": {
            "positive": ["3", 0],
            "ref_images.ref_image_0": ["11", 0],
            "ref_images.ref_image_1": ["12", 0],
            "ref_videos.ref_video_0": ["26", 0],
            "ref_video_audios.ref_video_audio_0": ["26", 1],
            "ref_audios.ref_audio_0": ["31", 0],
        },
    },
    "6": {
        "class_type": "PrimitiveInt",
        "inputs": {"value": 20},
        "_meta": {"title": "DataForge Steps"},
    },
    "7": {"class_type": "KSampler", "inputs": {"seed": 1, "steps": ["6", 0], "positive": ["5", 0]}},
    "9": _SAVE,
    "11": _loader("LoadImage", "image", "Image 1"),
    "12": _loader("LoadImage", "image", "Image 2"),
    "21": _loader("LoadVideo", "file", "Video 1"),
    "26": {"class_type": "GetVideoComponents", "inputs": {"video": ["21", 0]}},
    "31": _loader("LoadAudio", "audio", "Audio 1"),
}


class StandInComfy:
    """Answers like ComfyUI and keeps what it was sent; ``failing`` names prompts by a word."""

    def __init__(self) -> None:
        self.prompts: list[dict] = []
        self.uploads: list[str] = []
        self.failing = ""
        self.stopped = False
        self.asked = threading.Event()
        #: Set to hold every prompt in the queue.
        self.hold = threading.Event()
        self.hold.set()
        #: When set, ``/queue`` reports the latest prompt as running and sets ``queue_checked``.
        self.report_running = False
        self.queue_checked = threading.Event()

    def texts(self) -> list[str]:
        return [prompt["3"]["inputs"]["text"] for prompt in self.prompts]

    def seeds(self) -> list[int]:
        return [prompt["7"]["inputs"]["seed"] for prompt in self.prompts]

    def __call__(self, request: httpx.Request) -> httpx.Response:
        if self.stopped:
            raise httpx.ConnectError("connection refused", request=request)
        path = request.url.path
        if path == "/upload/image":
            match = re.search(rb'filename="([^"]+)"', request.read())
            self.uploads.append(match.group(1).decode() if match else "")
            return httpx.Response(200, json={"name": f"up{len(self.uploads)}"})
        if path == "/object_info/MiniMaxH3ReferenceToVideo":
            grown = ("ref_images", "ref_videos", "ref_video_audios", "ref_audios")
            optional = {name: ["COMFY_AUTOGROW_V3", {}] for name in grown}
            return httpx.Response(
                200, json={"MiniMaxH3ReferenceToVideo": {"input": {"optional": optional}}}
            )
        if path == "/prompt":
            self.prompts.append(json.loads(request.content)["prompt"])
            self.asked.set()
            return httpx.Response(200, json={"prompt_id": f"p{len(self.prompts)}"})
        if path.startswith("/history/"):
            if not self.hold.is_set():
                return httpx.Response(200, json={})
            prompt_id = path.rsplit("/", 1)[-1]
            return httpx.Response(200, json={prompt_id: self._outcome(int(prompt_id[1:]) - 1)})
        if path == "/queue":
            if self.report_running and self.prompts:
                self.queue_checked.set()
                return httpx.Response(200, json={"queue_running": [[0, f"p{len(self.prompts)}"]]})
            return httpx.Response(200, json={})
        if path == "/view":
            picture = io.BytesIO()
            Image.new("RGB", (16, 16), "navy").save(picture, format="PNG")
            return httpx.Response(200, content=picture.getvalue())
        return httpx.Response(200, json={})

    def _outcome(self, index: int) -> dict:
        if self.failing and self.failing in self.texts()[index]:
            error = {"node_type": "KSampler", "exception_message": "out of memory"}
            return {"status": {"status_str": "error", "messages": [["execution_error", error]]}}
        ref = {"filename": "out.png", "subfolder": "", "type": "output"}
        return {"status": {"completed": True}, "outputs": {"9": {"images": [ref]}}}


@contextmanager
def studio_folder(**preset_changes: object) -> Generator[tuple[Path, StandInComfy]]:
    """A folder of references with the preset "refs", and a ComfyUI that renders blue pictures."""
    comfy = StandInComfy()
    real_client = httpx.Client

    def make_client(*_args: object, base_url: str = COMFY_TEST_URL, **_more: object):
        return real_client(base_url=base_url, transport=httpx.MockTransport(comfy))

    with (
        tempfile.TemporaryDirectory() as raw,
        patch("dataforge.platform.comfy.client.httpx.Client", make_client),
        patch.dict(os.environ, {"COMFY_WORKFLOWS_DIR": str(Path(raw) / "presets")}),
    ):
        folder = Path(raw).resolve() / "story"
        folder.mkdir()
        (Path(raw) / "presets").mkdir()
        graph = {**REFERENCE_WORKFLOW, **preset_changes}
        (Path(raw) / "presets" / "refs.json").write_text(json.dumps(graph), encoding="utf-8")
        for name in ("mara.png", "harbor.png"):
            write_image(folder, name)
        write_wav(folder, "bell.wav")
        try:
            yield folder, comfy
        finally:
            comfy.hold.set()


def prompt(prompt_id: str, text: str, **fields: object) -> dict:
    return {"type": "prompt", "id": prompt_id, "workflow_id": "w1", "text": text, **fields}


def reference(reference_id: str, name: str, file: str, **fields: object) -> dict:
    kind = {"png": "image", "mp4": "video", "wav": "audio"}[file.rsplit(".", 1)[1]]
    return {"id": reference_id, "name": name, "kind": kind, "file": file, **fields}


REFERENCES = [
    reference("mara", "Mara", "mara.png", description="a young woman in a yellow raincoat"),
    reference("harbor", "Harbor", "harbor.png"),
    reference("bell", "Harbor bell", "bell.wav"),
]


def story_id(folder: Path) -> str:
    """Its own per test, as failures are kept by it."""
    return folder.parent.name


def failures_of(folder: Path) -> list[tuple[str, str]]:
    found = list_failures(get_test_context().db, story_id(folder))
    return [(failure.prompt_id, failure.message) for failure in found]


def save_story(folder: Path, items: list[dict], path: Path | None = None, **fields: object) -> Path:
    project = StudioProject.model_validate(
        {
            "id": story_id(folder),
            "name": "Harbor nights",
            "created_at": now_iso(),
            "updated_at": now_iso(),
            "workflows": [{"id": "w1", "preset": "refs", "per_prompt": ["Seed", "Steps"]}],
            "references": REFERENCES,
            "items": items,
            **fields,
        }
    )
    changes = get_test_context().changes
    if path is not None:
        path.unlink()
    return save_project(folder, None, None, project, changes=changes)[0]


def render_now(path: Path, prompt_id: str) -> list[StudioTakeRecord]:
    settings = StudioRenderSettings(project_path=str(path), prompt_ids=[prompt_id])
    folder = takes_folder(path)
    folder.mkdir(exist_ok=True)
    get_test_context().engine.run_and_wait(STUDIO_PROMPT_OPERATION_ID, folder, settings, timeout=20)
    return [take.record for take in read_takes(path, story_id(path.parent))]


class RenderPromptTests(unittest.TestCase):
    def test_a_take_lands_in_the_project_s_folder_with_a_record_of_what_made_it(self) -> None:
        with studio_folder() as (folder, comfy):
            path = save_story(
                folder,
                [
                    {"type": "part", "id": "part", "name": "Arrival"},
                    prompt(
                        "p1",
                        "@Mara and @harbor. @Mara waves.",
                        title="The keeper's key",
                        references={"Image 1": "mara", "Image 2": "harbor", "Audio 1": "bell"},
                        inputs={"Steps": 8, "Seed": 77},
                    ),
                ],
                shared_text="Flat gouache.",
            )
            (record,) = render_now(path, "p1")

            names = sorted(entry.name for entry in (folder / "Harbor nights").iterdir())
            self.assertEqual(
                names, ["01_the_keepers_key_take1.png", "01_the_keepers_key_take1.png.take.json"]
            )
            sent = "<Picture 1> and <Picture 2>. <Picture 1> waves.\n\nFlat gouache."
            self.assertEqual(comfy.texts(), [sent])
            self.assertEqual(comfy.prompts[0]["6"]["inputs"]["value"], 8)
            self.assertEqual((record.text, record.seed, record.number), (sent, 77, 1))
            self.assertEqual(record.recipe.text, "@mara and @harbor. @mara waves.")
            self.assertEqual(record.recipe.inputs, {"Steps": 8})
            self.assertEqual(record.recipe.references["Image 2"].file, "harbor.png")
            self.assertIsNotNone(record.recipe.references["Image 2"].modified_at)
            assert record.prompt is not None
            self.assertEqual(record.prompt.text, "@Mara and @harbor. @Mara waves.")
            self.assertEqual(record.prompt.names, {"mara": "Mara", "harbor": "Harbor"})
            self.assertEqual(record.prompt.references["Audio 1"], "bell")

    def test_tags_count_what_the_model_gets_and_not_the_slots(self) -> None:
        clips = {"loud.mp4": True, "mute.mp4": False}
        foretold = []
        with studio_folder() as (folder, comfy):
            for name, audio in clips.items():
                (folder / name).write_bytes(playable_video_bytes(audio=audio))
            for clip in clips:
                references = [*REFERENCES, reference("clip", "Push in", clip)]
                slots = {"Image 2": "mara", "Video 1": "clip", "Audio 1": "bell"}
                text = "@Mara, camera as in @Push in, then @Harbor bell."
                path = save_story(
                    folder, [prompt("p1", text, references=slots)], references=references
                )
                render_now(path, "p1")
                story = open_project(path).project
                foretold.append(text_to_send(story, story.items[0], folder))

        self.assertEqual(comfy.texts(), foretold)
        self.assertEqual(
            foretold,
            [
                "<Picture 1>, camera as in <Video 1>, then <Audio 2>.",
                "<Picture 1>, camera as in <Video 1>, then <Audio 1>.",
            ],
        )

    def test_a_take_can_be_a_reference_of_the_prompts_after_it(self) -> None:
        with studio_folder() as (folder, comfy):
            path = save_story(folder, [prompt("p1", "A quay.")])
            render_now(path, "p1")
            quay = reference("quay", "Quay 1", "Harbor nights/01_take1.png")
            items = [prompt("p2", "@Quay 1 at night.", references={"Image 1": "quay"})]
            save_story(folder, items, path=path, references=[quay])
            (_, record) = render_now(path, "p2")

            self.assertEqual(comfy.texts()[1], "<Picture 1> at night.")
            self.assertEqual(comfy.uploads, [comfy.uploads[0]])
            self.assertIsNotNone(record.recipe.references["Image 1"].size)
            (summary,) = list_projects(folder, get_test_context().db)
            self.assertEqual(summary.thumbnail_path, str(takes_folder(path) / "01_take1.png"))

    def test_without_tags_the_description_comes_first_and_then_the_name(self) -> None:
        with studio_folder() as (folder, comfy):
            described = "a young woman in a yellow raincoat waits. Mara waves at Harbor."
            text = "@Mara waits. @Mara waves at @Harbor."
            workflows = [{"id": "w1", "preset": "refs", "mentions": "description"}]
            path = save_story(
                folder,
                [prompt("p1", text, references={"Image 1": "mara"})],
                workflows=workflows,
            )
            render_now(path, "p1")
            # One that is named and not plugged in has no tag to go by.
            save_story(folder, [prompt("p1", text)], path=path)
            render_now(path, "p1")

            self.assertEqual(comfy.texts(), [described, described])

    def test_several_takes_never_replace_one_and_count_up_from_a_fixed_seed(self) -> None:
        with studio_folder() as (folder, comfy):
            items = [prompt("p1", "A quay.", title="Quay", inputs={"Seed": 5})]
            path = save_story(folder, items, output={"takes": 2, "caption": True})
            render_now(path, "p1")
            # Moving a prompt renames what it renders next, and its takes are numbered on.
            items = [prompt("p0", "A sea."), *items]
            save_story(folder, items, path=path, output={"file_name": "{project}-{number}"})
            records = render_now(path, "p1")

            self.assertEqual(comfy.seeds(), [5, 6, 5])
            self.assertEqual([record.number for record in records], [1, 2, 3])
            media = sorted(entry.name for entry in takes_folder(path).glob("*.png"))
            self.assertEqual(
                media, ["01_quay_take1.png", "01_quay_take2.png", "harbor_nights-02_take3.png"]
            )
            caption = takes_folder(path) / "01_quay_take2.txt"
            self.assertEqual(caption.read_text(encoding="utf-8"), "A quay.\n")

    def test_a_failure_says_why_until_the_prompt_renders(self) -> None:
        with studio_folder() as (folder, comfy):
            path = save_story(folder, [prompt("p1", "A storm.")])
            comfy.failing = "storm"
            self.assertEqual(render_now(path, "p1"), [])
            self.assertEqual(failures_of(folder), [("p1", "KSampler: out of memory")])

            comfy.failing = ""
            self.assertEqual(len(render_now(path, "p1")), 1)
            self.assertEqual(failures_of(folder), [])

    def test_a_missing_reference_is_named(self) -> None:
        with studio_folder() as (folder, _comfy):
            path = save_story(folder, [prompt("p1", "@Mara.", references={"Image 1": "mara"})])
            (folder / "mara.png").unlink()
            render_now(path, "p1")

            message = "Mara: mara.png is no longer there."
            self.assertEqual(failures_of(folder), [("p1", message)])


class RenderJobTests(unittest.TestCase):
    def start(self, path: Path, *prompt_ids: str):
        context = get_test_context()
        return start_renders(path, prompt_ids, engine=context.engine, claims=context.claims)

    def test_several_prompts_wait_in_story_order_as_one_job(self) -> None:
        with studio_folder() as (folder, comfy):
            texts = {"p1": "One.", "p2": "Two storms.", "p3": "Three.", "p4": "  "}
            path = save_story(folder, [prompt(key, text) for key, text in texts.items()])
            comfy.failing = "storms"
            comfy.hold.clear()
            renders = self.start(path, "p3", "p2", "p1", "p4")
            self.assertEqual([render.prompt_id for render in renders], ["p1", "p2", "p3"])
            (run_id,) = {render.run_id for render in renders}
            # The ones in line keep their place, and a second click adds nothing.
            self.assertEqual(len(self.start(path, "p1", "p2", "p3")), 3)

            comfy.hold.set()
            job = wait_for_job(run_id)

            self.assertEqual(comfy.texts(), ["One.", "Two storms.", "Three."])
            self.assertEqual((job.job_type, job.status), (STUDIO_RENDER_OPERATION_ID, "completed"))
            self.assertEqual(job.warning, "1 prompt failed. Its row in Studio says why.")
            # Renders waiting behind it still run.
            self.assertTrue(job.lets_next_start)
            self.assertEqual(job.stats, {"total": 3, "success": 2, "comfy_error": 1})
            self.assertEqual(active_renders(path, engine=get_test_context().engine), [])

    def test_a_prompt_is_rendered_as_it_stands_when_its_turn_comes(self) -> None:
        with studio_folder() as (folder, comfy):
            path = save_story(
                folder, [prompt("p1", "One."), prompt("p2", "Two."), prompt("p3", "3")]
            )
            comfy.hold.clear()
            (first, *_others) = self.start(path, "p1", "p2", "p3")
            self.assertTrue(comfy.asked.wait(10))
            save_story(folder, [prompt("p1", "One."), prompt("p2", "Two, edited.")], path=path)
            comfy.hold.set()
            job = wait_for_job(first.run_id)

            self.assertEqual(comfy.texts(), ["One.", "Two, edited."])
            self.assertEqual(job.stats, {"total": 3, "success": 2, "skipped": 1})

    def test_prompts_of_one_workflow_are_rendered_together(self) -> None:
        with studio_folder() as (folder, comfy):
            presets = folder.parent / "presets"
            (presets / "more.json").write_bytes((presets / "refs.json").read_bytes())
            clip = {"workflow_id": "w2"}
            path = save_story(
                folder,
                [
                    prompt("p1", "1."),
                    prompt("p2", "2.", **clip),
                    prompt("p3", "3."),
                    prompt("p4", "4.", **clip),
                ],
                workflows=[{"id": "w1", "preset": "refs"}, {"id": "w2", "preset": "more"}],
            )
            (first, *_others) = self.start(path, "p1", "p2", "p3", "p4")
            wait_for_job(first.run_id)

            self.assertEqual(comfy.texts(), ["1.", "3.", "2.", "4."])
            presets_used = {
                take.record.prompt_id: take.record.recipe.preset
                for take in read_takes(path, story_id(folder))
            }
            self.assertEqual(presets_used, {"p1": "refs", "p2": "more", "p3": "refs", "p4": "more"})

    def test_a_single_prompt_starts_after_the_one_being_rendered(self) -> None:
        with studio_folder() as (folder, comfy):
            path = save_story(
                folder, [prompt(f"p{number}", f"{number}.") for number in range(1, 5)]
            )
            comfy.hold.clear()
            (first, *_others) = self.start(path, "p1", "p2", "p3")
            self.assertTrue(comfy.asked.wait(10))
            renders = self.start(path, "p4")
            self.assertEqual([render.prompt_id for render in renders], ["p4", "p1", "p2", "p3"])
            comfy.hold.set()
            wait_for_job(first.run_id)

            self.assertEqual(comfy.texts(), ["1.", "4.", "2.", "3."])

    def test_a_prompt_is_out_of_line_once_its_end_is_told(self) -> None:
        context = get_test_context()
        told: list[tuple[str, str, list[str]]] = []
        with studio_folder() as (folder, comfy):
            path = save_story(
                folder, [prompt(f"p{number}", f"{number}.") for number in range(1, 4)]
            )
            publish = context.events.publish

            def listen(event: dict) -> None:
                publish(event)
                if event["type"] == "run_progress" and event["kind"] == "render":
                    left = [
                        render.prompt_id for render in active_renders(path, engine=context.engine)
                    ]
                    told.append((event["target"], event["status"], left))

            with patch.object(context.events, "publish", listen):
                comfy.failing = "3"
                wait_for_job(self.start(path, "p1", "p2")[0].run_id)
                render_now(path, "p3")

        ends = [entry for entry in told if entry[1] != "running"]
        self.assertEqual(
            ends, [("p1", "completed", ["p2"]), ("p2", "completed", []), ("p3", "failed", [])]
        )

    def test_a_render_and_a_save_of_the_project_take_turns(self) -> None:
        context = get_test_context()
        with studio_folder() as (folder, comfy):
            path = save_story(folder, [prompt("p1", "One.")])
            started = threading.Thread(target=self.start, args=(path, "p1"))
            with claimed_elsewhere(path, activity="caption", claims=context.claims):
                started.start()
                started.join(0.3)
                self.assertTrue(started.is_alive())
                self.assertEqual(comfy.prompts, [])
            started.join(5)

            self.assertTrue(comfy.asked.wait(10))
            context.engine.wait(context.engine.list_direct(STUDIO_PROMPT_OPERATION_ID)[0].id)

    def test_stop_ends_the_running_prompt_and_drops_the_others(self) -> None:
        engine = get_test_context().engine
        with studio_folder() as (folder, comfy):
            path = save_story(folder, [prompt("p1", "One."), prompt("p2", "Two.")])
            comfy.hold.clear()
            (first, *_others) = self.start(path, "p1", "p2")
            self.assertTrue(comfy.asked.wait(10))
            stop_renders(path, engine=engine)
            job = wait_for_job(first.run_id)

            self.assertEqual(job.status, "cancelled")
            self.assertEqual(comfy.texts(), ["One."])
            self.assertEqual(active_renders(path, engine=engine), [])
            self.assertEqual(failures_of(folder), [])

    def test_without_comfyui_the_job_ends_at_the_first_prompt(self) -> None:
        with studio_folder() as (folder, comfy):
            path = save_story(folder, [prompt("p1", "One."), prompt("p2", "Two.")])
            comfy.stopped = True
            job = wait_for_job(self.start(path, "p1", "p2")[0].run_id)

            self.assertEqual(job.status, "failed")
            self.assertIn("ComfyUI is not reachable", job.error or "")
            self.assertEqual([prompt_id for prompt_id, _ in failures_of(folder)], ["p1"])

    def test_the_project_list_counts_what_is_left_to_render(self) -> None:
        db = get_test_context().db
        with studio_folder() as (folder, _comfy):
            items = [prompt("p1", "One."), prompt("p2", "Two."), prompt("p3", "")]
            path = save_story(folder, items)
            self.assertEqual(list_projects(folder, db)[0].to_render_count, 2)
            render_now(path, "p1")
            render_now(path, "p2")
            self.assertEqual(list_projects(folder, db)[0].to_render_count, 0)

            items[0]["text"] = "One, edited."
            save_story(folder, items, path=path)
            self.assertEqual(list_projects(folder, db)[0].to_render_count, 1)

    def test_studio_passes_sampling_plan_and_shared_session_to_watch_step_progress(self) -> None:
        from contextlib import contextmanager

        from dataforge.platform.comfy.progress import StepProgress
        from dataforge.platform.comfy.sampling_plan import SamplingPass

        captured: list[tuple[object, object]] = []

        @contextmanager
        def fake_watch(_client_id: str, on_progress, **kwargs):
            captured.append((kwargs.get("plan"), kwargs.get("session")))
            on_progress(StepProgress(1, 8, None, "2026-01-01T00:00:01Z"))
            yield

        with (
            studio_folder() as (folder, _comfy),
            patch("dataforge.modules.studio.render.watch_step_progress", fake_watch),
        ):
            path = save_story(
                folder,
                [prompt("p1", "One.", inputs={"Steps": 8})],
                output={"takes": 2},
            )
            render_now(path, "p1")

        self.assertEqual(len(captured), 2)
        plan, first_session = captured[0]
        assert plan is not None
        self.assertEqual(plan.passes, (SamplingPass("7", 8),))
        self.assertIsNotNone(first_session)
        self.assertIs(first_session, captured[1][1])

    def test_active_renders_and_job_keep_live_steps_between_slow_steps(self) -> None:
        context = get_test_context()
        engine = context.engine
        emitted: list[object] = []
        listener_ready = threading.Event()

        @contextmanager
        def fake_listen(_client_id: str, on_event, **_kwargs):
            emitted.append(on_event)
            listener_ready.set()
            yield

        with (
            studio_folder() as (folder, comfy),
            patch("dataforge.platform.comfy.progress._listen_progress", fake_listen),
            patch("dataforge.platform.comfy.execution.COMFY_POLL_INTERVAL_SECONDS", 0.02),
        ):
            path = save_story(
                folder,
                [
                    prompt("p1", "One.", inputs={"Steps": 20}),
                    prompt("p2", "Two.", inputs={"Steps": 20}),
                ],
            )
            comfy.hold.clear()
            comfy.report_running = True
            started = self.start(path, "p1", "p2")
            run_id = started[0].run_id
            self.assertTrue(comfy.asked.wait(10))
            self.assertTrue(listener_ready.wait(10))
            self.assertTrue(comfy.queue_checked.wait(10))

            # Simulate step 3 of 20 arriving and then a long gap before step 4.
            on_event = emitted[0]
            assert callable(on_event)
            on_event(3, 20, "7")

            renders = active_renders(path, engine=engine)
            self.assertEqual(len(renders), 2)
            self.assertTrue(renders[0].running)
            self.assertEqual(
                (renders[0].prompt_id, renders[0].step, renders[0].steps), ("p1", 3, 20)
            )
            self.assertFalse(renders[1].running)
            self.assertEqual(
                (renders[1].prompt_id, renders[1].step, renders[1].steps), ("p2", None, None)
            )
            job = engine.get_job(run_id)
            assert job is not None
            self.assertEqual((job.step, job.steps), (3, 20))

            comfy.hold.set()
            wait_for_job(run_id)

    def test_delayed_on_running_does_not_reset_steps_already_received(self) -> None:
        context = get_test_context()
        engine = context.engine

        def check(prompt_ids: list[str]) -> None:
            listeners: list[object] = []
            listener_ready = threading.Event()
            step_seen = threading.Event()
            published_steps: list[int | None] = []
            publish = context.events.publish

            @contextmanager
            def fake_listen(_client_id: str, on_event, **_kwargs):
                listeners.append(on_event)
                listener_ready.set()
                yield

            def record_event(event: dict) -> None:
                publish(event)
                if (
                    event.get("type") == "run_progress"
                    and event.get("kind") == "render"
                    and event.get("target") == "p1"
                    and event.get("status") == "running"
                ):
                    render_data = event.get("render")
                    assert isinstance(render_data, dict)
                    published_steps.append(render_data.get("step"))
                    if render_data.get("step") == 1:
                        step_seen.set()

            with (
                studio_folder() as (folder, comfy),
                patch("dataforge.platform.comfy.progress._listen_progress", fake_listen),
                patch("dataforge.platform.comfy.execution.COMFY_POLL_INTERVAL_SECONDS", 0.02),
                patch.object(context.events, "publish", record_event),
            ):
                path = save_story(
                    folder,
                    [
                        prompt("p1", "One.", inputs={"Steps": 20}),
                        prompt("p2", "Two.", inputs={"Steps": 20}),
                    ],
                )
                comfy.hold.clear()
                # /queue initially does not report running yet while WS delivers step 1.
                comfy.report_running = False
                started = self.start(path, *prompt_ids)
                run_id = started[0].run_id
                self.assertTrue(comfy.asked.wait(10))
                self.assertTrue(listener_ready.wait(10))

                on_event = listeners[0]
                assert callable(on_event)
                on_event(1, 20, "7")
                self.assertTrue(step_seen.wait(5))

                # Now /queue reports running so await_outputs fires on_running().
                comfy.report_running = True
                self.assertTrue(comfy.queue_checked.wait(10))
                # Allow worker thread to process on_running() after /queue responds.
                threading.Event().wait(0.08)

                renders = active_renders(path, engine=engine)
                first = next(r for r in renders if r.prompt_id == "p1")
                self.assertEqual((first.running, first.step, first.steps), (True, 1, 20))
                self.assertNotIn(None, published_steps[published_steps.index(1) :])

                comfy.hold.set()
                if len(prompt_ids) == 1:
                    engine.wait(run_id, timeout=10)
                else:
                    wait_for_job(run_id)

        for prompt_ids in (["p1"], ["p1", "p2"]):
            with self.subTest(prompt_ids=prompt_ids):
                check(prompt_ids)

    def test_multi_take_resets_steps_between_takes_and_advances_take_two(self) -> None:
        context = get_test_context()
        engine = context.engine
        listeners: list[object] = []
        take_entered = threading.Event()

        @contextmanager
        def fake_listen(_client_id: str, on_event, **_kwargs):
            listeners.append(on_event)
            take_entered.set()
            yield

        with (
            studio_folder() as (folder, comfy),
            patch("dataforge.platform.comfy.progress._listen_progress", fake_listen),
            patch("dataforge.platform.comfy.execution.COMFY_POLL_INTERVAL_SECONDS", 0.02),
        ):
            path = save_story(
                folder,
                [
                    prompt("p1", "One.", inputs={"Steps": 8}),
                    prompt("p2", "Two.", inputs={"Steps": 8}),
                ],
                output={"takes": 2},
            )
            comfy.hold.clear()
            comfy.report_running = True
            started = self.start(path, "p1", "p2")
            run_id = started[0].run_id

            # Take 1: emit final step 8/8, then let take 1 finish and pause on take 2.
            self.assertTrue(take_entered.wait(10))
            self.assertTrue(comfy.asked.wait(10))
            take1_event = listeners[0]
            assert callable(take1_event)
            take1_event(8, 8, "7")
            self.assertEqual(active_renders(path, engine=engine)[0].step, 8)

            take_entered.clear()
            comfy.asked.clear()
            comfy.hold.set()
            self.assertTrue(take_entered.wait(10))
            comfy.hold.clear()
            self.assertTrue(comfy.asked.wait(10))

            # Before take 2 emits a step, neither active_renders nor Job keeps take 1's 8/8.
            renders = active_renders(path, engine=engine)
            self.assertEqual(
                (renders[0].prompt_id, renders[0].step, renders[0].steps), ("p1", None, None)
            )
            job = engine.get_job(run_id)
            assert job is not None
            self.assertEqual((job.step, job.steps), (None, None))

            # Take 2 advances normally.
            take2_event = listeners[1]
            assert callable(take2_event)
            take2_event(2, 8, "7")
            self.assertEqual(active_renders(path, engine=engine)[0].step, 2)

            comfy.hold.set()
            wait_for_job(run_id)


if __name__ == "__main__":
    unittest.main()
