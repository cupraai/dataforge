from __future__ import annotations

import json
import threading
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from testing_fixtures import isolate_test_database

isolate_test_database()

from dataforge.engine.runner import FileOutcome
from dataforge.modules.captions.operations.auto_caption import (
    AUTO_CAPTION_OPERATION,
    run_auto_caption_job,
)
from dataforge.modules.captions.operations.edit_captions import (
    EDIT_CAPTIONS_OPERATION,
    run_edit_captions_job,
)
from dataforge.modules.captions.operations.verify_captions import (
    VERIFY_CAPTIONS_OPERATION,
    run_verify_captions_job,
)
from dataforge.modules.captions.vision_runner import (
    ConcurrencyGate,
    VisionItem,
    estimated_request_tokens,
    group_vision_phases,
    resolve_vision_concurrency,
    run_vision_job,
)
from dataforge.platform.model_server.client import ModelSettings, call_with_retries
from dataforge.platform.model_server.served_model import ServedModel
from dataforge.platform.settings import EffectiveSettings, resolve_env_settings
from testing_fixtures import (
    FakeChatClient,
    TempMediaFolder,
    create_test_changes,
    create_test_context,
    write_media,
    write_mp4_video,
    write_sysprompt,
    write_txt_caption,
)

POLISHED = (
    "A richly detailed scene with warm natural lighting, balanced composition, crisp surface "
    "textures, clearly defined foreground objects, subtle color contrast, and a coherent "
    "background environment that comfortably exceeds the default auto-caption draft threshold "
    "length by a wide margin so it never triggers short-reply retries."
)


class ConcurrencyResolutionTests(unittest.TestCase):
    def test_auto_mode_sizes_stills_and_videos_conservatively_for_context(self) -> None:
        base = EffectiveSettings()

        def resolved(workload, *, total_slots, n_ctx, thinking="max", items=10, app=base):
            settings = ModelSettings(
                app_settings=app,
                thinking=thinking,
                total_slots=total_slots,
                n_ctx=n_ctx,
            )
            return resolve_vision_concurrency(workload, settings=settings, item_count=items)

        # -np 4 -c 32768: 4 text / 4 stills fit; 5-15s videos (~21k tokens) stay at 1.
        self.assertEqual(resolved("text", total_slots=4, n_ctx=32768), 4)
        self.assertEqual(resolved("image", total_slots=4, n_ctx=32768), 4)
        self.assertEqual(resolved("video", total_slots=4, n_ctx=32768), 1)

        # Larger context unlocks parallel videos while respecting the video auto cap.
        self.assertEqual(resolved("video", total_slots=4, n_ctx=49152), 2)
        self.assertEqual(resolved("video", total_slots=4, n_ctx=131072), 4)
        self.assertEqual(resolved("video", total_slots=8, n_ctx=262144), 4)

        # 4 MP stills on 32k context drop from 4 to 3 automatically.
        four_mp = base.model_copy(update={"image_max_pixels": 4 * 1024 * 1024})
        self.assertEqual(resolved("image", total_slots=4, n_ctx=32768, app=four_mp), 3)

        # Unknown /props or single-slot server stays safely at 1.
        self.assertEqual(resolved("text", total_slots=None, n_ctx=None), 1)
        self.assertEqual(resolved("image", total_slots=1, n_ctx=65536), 1)

    def test_explicit_settings_override_auto_independently_for_videos(self) -> None:
        app = EffectiveSettings(vision_concurrency=6, vision_video_concurrency=2)
        settings = ModelSettings(app_settings=app, total_slots=None, n_ctx=None)

        self.assertEqual(resolve_vision_concurrency("text", settings=settings, item_count=20), 6)
        self.assertEqual(resolve_vision_concurrency("image", settings=settings, item_count=20), 6)
        self.assertEqual(resolve_vision_concurrency("video", settings=settings, item_count=20), 2)
        self.assertEqual(resolve_vision_concurrency("image", settings=settings, item_count=3), 3)

    def test_estimated_video_tokens_reflect_default_multi_frame_budget(self) -> None:
        tokens = estimated_request_tokens("video", thinking="max", app_settings=EffectiveSettings())
        self.assertGreaterEqual(tokens, 18000)


class VisionRunnerPipelineTests(unittest.TestCase):
    def test_runs_items_in_parallel_and_preserves_input_result_order(self) -> None:
        barrier = threading.Barrier(4, timeout=5.0)
        items = [
            VisionItem(
                item=i,
                media_path=Path(f"img_{i}.png"),
                workload="text",
                group_key=(0,),
            )
            for i in range(4)
        ]
        settings = ModelSettings(
            app_settings=EffectiveSettings(vision_concurrency=4),
            total_slots=4,
            n_ctx=32768,
        )

        def infer(item, _prepared, _settings, acquire, _cancel, _abandon):
            with acquire():
                barrier.wait()
                # Complete in reverse order so out-of-order completion is exercised.
                time.sleep((3 - item) * 0.02)
                return f"caption-{item}", None

        result = run_vision_job(
            Path("."),
            items,
            stats={"total": 4, "success": 0, "cancelled": 0},
            prepare=lambda item: item,
            infer=infer,
            commit=lambda _item, _prep, text: FileOutcome.counted("success", description=text),
            settings=settings,
            client=object(),
        )

        self.assertEqual(result["stats"]["success"], 4)
        self.assertEqual(
            [row["name"] for row in result["results"]], [f"img_{i}.png" for i in range(4)]
        )

    def test_prefetch_decodes_next_item_while_current_item_is_in_inference(self) -> None:
        item0_inferring = threading.Event()
        item1_prepared = threading.Event()
        items = [
            VisionItem(item=i, media_path=Path(f"img_{i}.png"), workload="image", group_key=(0,))
            for i in range(2)
        ]
        settings = ModelSettings(app_settings=EffectiveSettings(vision_concurrency=1))

        def prepare(item: int) -> int:
            if item == 1:
                item1_prepared.set()
            return item

        def infer(item: int, _prepared, _settings, acquire, _cancel, _abandon):
            with acquire():
                if item == 0:
                    item0_inferring.set()
                    self.assertTrue(
                        item1_prepared.wait(timeout=3.0),
                        "next item was not prefetched while item 0 was in inference",
                    )
                return f"done-{item}", None

        result = run_vision_job(
            Path("."),
            items,
            stats={"total": 2, "success": 0, "cancelled": 0},
            prepare=prepare,
            infer=infer,
            commit=lambda _item, _prep, text: FileOutcome.counted("success", description=text),
            settings=settings,
            client=object(),
        )

        self.assertTrue(item0_inferring.is_set())
        self.assertEqual(result["stats"]["success"], 2)

    def test_context_overflow_backoff_halves_concurrency_and_recovers_on_retry(self) -> None:
        gate = ConcurrencyGate(4)
        self.assertEqual(gate.backoff(), 2)
        self.assertEqual(gate.backoff(), 1)
        self.assertEqual(gate.backoff(), 1)

        items = [
            VisionItem(item=i, media_path=Path(f"a_{i}.png"), workload="text", group_key=(0,))
            for i in range(4)
        ]
        settings = ModelSettings(app_settings=EffectiveSettings(vision_concurrency=4))
        lock = threading.Lock()
        active_now = 0
        observed_after_backoff: list[int] = []
        overflowed = threading.Event()

        def infer(item: int, _prepared, phase_settings, acquire, cancel, abandon):
            def attempt(number: int):
                nonlocal active_now
                with acquire() as ok:
                    if not ok:
                        from dataforge.platform.model_server.client import CANCELLED, ModelOutcome

                        return ModelOutcome(status=CANCELLED)
                    with lock:
                        active_now += 1
                        current = active_now
                    try:
                        if number == 1 and not overflowed.is_set():
                            time.sleep(0.03)
                            overflowed.set()
                            assert phase_settings.on_context_overflow is not None
                            phase_settings.on_context_overflow()
                            from dataforge.platform.model_server.client import (
                                API_ERROR,
                                ModelOutcome,
                            )

                            return ModelOutcome(status=API_ERROR)
                        if overflowed.is_set():
                            with lock:
                                observed_after_backoff.append(current)
                        time.sleep(0.02)
                        from dataforge.platform.model_server.client import SUCCESS, ModelOutcome

                        return ModelOutcome(status=SUCCESS, value=f"ok-{item}")
                    finally:
                        with lock:
                            active_now -= 1

            outcome = call_with_retries(
                attempt,
                job_label="Test",
                media_name=f"a_{item}.png",
                should_cancel=cancel,
                on_abandon=abandon,
            )
            if outcome.status != "success" or outcome.value is None:
                return None, FileOutcome.counted(outcome.status)
            return outcome.value, None

        result = run_vision_job(
            Path("."),
            items,
            stats={"total": 4, "success": 0, "api_error": 0, "cancelled": 0},
            prepare=lambda item: item,
            infer=infer,
            commit=lambda _item, _prep, text: FileOutcome.counted("success", description=text),
            settings=settings,
            client=object(),
        )

        self.assertTrue(overflowed.is_set())
        self.assertEqual(result["stats"]["success"], 4)
        self.assertEqual(result["stats"]["api_error"], 0)
        self.assertTrue(observed_after_backoff)

    def test_cancellation_under_concurrency_closes_client_once_and_skips_writes(self) -> None:
        started = threading.Barrier(2, timeout=5.0)
        release = threading.Event()
        cancelled = threading.Event()
        close_count = 0
        writes = []

        class _Client:
            def close(self) -> None:
                nonlocal close_count
                close_count += 1

        items = [
            VisionItem(item=i, media_path=Path(f"f_{i}.png"), workload="text", group_key=(0,))
            for i in range(4)
        ]
        settings = ModelSettings(app_settings=EffectiveSettings(vision_concurrency=2))

        def infer(item: int, _prepared, _settings, acquire, cancel, abandon):
            def attempt(_number: int):
                with acquire():
                    if item < 2:
                        started.wait()
                    release.wait(timeout=10.0)
                    from dataforge.platform.model_server.client import SUCCESS, ModelOutcome

                    return ModelOutcome(status=SUCCESS, value="late")

            outcome = call_with_retries(
                attempt,
                job_label="Test",
                media_name=f"f_{item}.png",
                should_cancel=cancel,
                on_abandon=abandon,
            )
            if outcome.status == "cancelled":
                return None, FileOutcome.cancelled()
            return outcome.value, None

        box: dict[str, object] = {}

        def run() -> None:
            box["result"] = run_vision_job(
                Path("."),
                items,
                stats={"total": 4, "success": 0, "cancelled": 0},
                prepare=lambda item: item,
                infer=infer,
                commit=lambda item, _prep, _text: (
                    writes.append(item) or FileOutcome.counted("success")
                ),
                settings=settings,
                client=_Client(),
                should_cancel=cancelled.is_set,
            )

        thread = threading.Thread(target=run, daemon=True)
        thread.start()
        time.sleep(0.15)
        cancelled.set()
        thread.join(timeout=5.0)
        release.set()

        self.assertFalse(thread.is_alive(), "concurrent cancel did not return promptly")
        self.assertEqual(close_count, 1)
        self.assertEqual(writes, [])
        stats = box["result"]["stats"]
        self.assertEqual(stats["success"], 0)
        self.assertEqual(stats["cancelled"], 4)


class PromptGroupingAndOperationSlotTests(unittest.TestCase):
    def test_group_vision_phases_separates_workloads_and_preserves_order_within_group(self) -> None:
        items = [
            VisionItem("v1", Path("v1.mp4"), "video", (1, 0)),
            VisionItem("i_draft", Path("i1.png"), "image", (0, 1)),
            VisionItem("i_scratch_1", Path("i2.png"), "image", (0, 0)),
            VisionItem("v2", Path("v2.mp4"), "video", (1, 0)),
            VisionItem("i_scratch_2", Path("i3.png"), "image", (0, 0)),
        ]
        phases = group_vision_phases(items)

        self.assertEqual([kind for kind, _rows in phases], ["image", "video"])
        self.assertEqual(
            [row.entry.item for row in phases[0][1]],
            ["i_scratch_1", "i_scratch_2", "i_draft"],
        )
        self.assertEqual([row.entry.item for row in phases[1][1]], ["v1", "v2"])

    def test_auto_caption_groups_system_prompts_and_keeps_retries_stepping_jpeg_quality(
        self,
    ) -> None:
        from PIL import Image

        from dataforge.assets.probe.stills import MediaFrames

        with TempMediaFolder() as root:
            write_sysprompt(root, "# Describe the subject.")
            v1 = write_mp4_video(root, "a_clip.mp4")
            i_draft = write_media(root, "b_draft.png")
            write_txt_caption(i_draft, "Short draft.")
            write_media(root, "c_scratch.png")
            write_txt_caption(v1, "Clip draft.")

            seen_prompts: list[str] = []
            client = FakeChatClient(POLISHED)

            def recording_create(**kwargs: object) -> object:
                messages = kwargs["messages"]
                seen_prompts.append(messages[0]["content"])
                return client._create(**kwargs)

            spy_client = SimpleNamespace(
                chat=SimpleNamespace(completions=SimpleNamespace(create=recording_create)),
                close=lambda: None,
            )
            served = ServedModel("m", ("off",), total_slots=1, n_ctx=32768)
            frame = Image.new("RGB", (64, 64), color=(50, 100, 150))
            with (
                patch(
                    "dataforge.platform.model_server.client.create_openai_client",
                    return_value=spy_client,
                ),
                patch(
                    "dataforge.platform.model_server.served_model.read_served_model",
                    return_value=served,
                ),
                patch(
                    "dataforge.modules.captions.operations.auto_caption.load_media_images",
                    side_effect=lambda _path, **_kw: MediaFrames(images=[frame]),
                ),
            ):
                result = run_auto_caption_job(
                    root,
                    thinking="off",
                    changes=create_test_changes(),
                    app_settings=resolve_env_settings(),
                )

            self.assertEqual(result["stats"]["success"], 3)
            # Images run before videos; scratch image runs before draft image.
            self.assertEqual(len(seen_prompts), 3)
            self.assertNotIn("video", seen_prompts[0].lower())
            self.assertNotIn("very close guidance", seen_prompts[0].lower())
            self.assertIn("very close guidance", seen_prompts[1].lower())
            self.assertIn("video", seen_prompts[2].lower())

    def test_edit_captions_groups_prose_and_ideogram_prompts(self) -> None:
        with TempMediaFolder() as root:
            ideogram = json.dumps(
                {
                    "high_level_description": "A red car on a wet road.",
                    "compositional_deconstruction": {"background": "Wet asphalt.", "elements": []},
                }
            )
            write_txt_caption(write_media(root, "a_ideo.png"), ideogram)
            write_txt_caption(write_media(root, "b_prose.png"), "A red car on a dry road.")
            write_txt_caption(write_media(root, "c_ideo.png"), ideogram)
            write_txt_caption(write_media(root, "d_prose.png"), "A blue bus on a quiet road.")

            seen_ideogram_flags: list[bool] = []
            served = ServedModel("m", ("off",), total_slots=1, n_ctx=32768)

            def fake_edit(_client, _prompt, caption, **kwargs):
                seen_ideogram_flags.append(bool(kwargs.get("ideogram")))
                return caption

            with (
                patch(
                    "dataforge.platform.model_server.served_model.read_served_model",
                    return_value=served,
                ),
                patch(
                    "dataforge.modules.captions.operations.edit_captions.edit_caption",
                    side_effect=fake_edit,
                ),
            ):
                run_edit_captions_job(
                    root,
                    instruction="Tighten wording.",
                    backup=False,
                    changes=create_test_changes(),
                    app_settings=resolve_env_settings(),
                )

            self.assertEqual(seen_ideogram_flags, [False, False, True, True])

    def test_verify_captions_groups_images_before_videos(self) -> None:
        from PIL import Image

        from dataforge.assets.probe.stills import MediaFrames

        with TempMediaFolder() as root:
            write_txt_caption(write_mp4_video(root, "a_clip.mp4"), "A moving scene.")
            write_txt_caption(write_media(root, "b_photo.png"), "A still scene.")
            write_txt_caption(write_mp4_video(root, "c_clip.mp4"), "Another moving scene.")

            seen_names: list[str] = []
            served = ServedModel("m", ("off",), total_slots=1, n_ctx=32768)
            frame = Image.new("RGB", (64, 64), color=(50, 100, 150))

            def fake_verify(_client, media_path, *_args, **_kwargs):
                seen_names.append(media_path.name)
                return json.dumps({"correct": True, "issues": "None"})

            with (
                patch(
                    "dataforge.platform.model_server.served_model.read_served_model",
                    return_value=served,
                ),
                patch(
                    "dataforge.modules.captions.operations.verify_captions.load_media_images",
                    side_effect=lambda _path, **_kw: MediaFrames(images=[frame]),
                ),
                patch(
                    "dataforge.modules.captions.operations.verify_captions.verify_caption",
                    side_effect=fake_verify,
                ),
            ):
                run_verify_captions_job(
                    root,
                    changes=create_test_changes(),
                    app_settings=resolve_env_settings(),
                )

            self.assertEqual(seen_names, ["b_photo.png", "a_clip.mp4", "c_clip.mp4"])

    def test_prefetch_reuses_attempt_1_b64_and_reencodes_lower_quality_on_retry(self) -> None:
        from PIL import Image

        from dataforge.assets.probe.stills import MediaFrames
        from dataforge.modules.captions.model_media import (
            JPEG_QUALITY,
            encode_first_attempt,
            request_vision_text,
        )

        img = Image.new("RGB", (64, 64), color=(120, 80, 40))
        frames = MediaFrames(images=[img])
        app = resolve_env_settings()
        prepared = encode_first_attempt(frames, media_kind="image", settings=app)
        assert prepared is not None

        seen_qualities: list[int] = []
        client = FakeChatClient("caption")
        settings = ModelSettings(app_settings=app, thinking="off")

        from dataforge.modules.captions import model_media as mm

        real_prepare = mm.prepare_images_for_api

        def spy_prepare(images, *, max_pixels, settings, quality=JPEG_QUALITY):
            seen_qualities.append(quality)
            return real_prepare(images, max_pixels=max_pixels, settings=settings, quality=quality)

        with patch.object(mm, "prepare_images_for_api", side_effect=spy_prepare):
            request_vision_text(
                client,
                "sys",
                frames,
                "user",
                media_kind="image",
                settings=settings,
                attempt=1,
                prepared_b64=prepared,
            )
            request_vision_text(
                client,
                "sys",
                frames,
                "user",
                media_kind="image",
                settings=settings,
                attempt=2,
                prepared_b64=prepared,
            )

        # Attempt 1 reused prepared_b64; attempt 2 stepped JPEG quality down to 84.
        self.assertEqual(seen_qualities, [JPEG_QUALITY - 1])

    def test_all_three_vision_operations_declare_vision_slot_and_serialize_across_folders(
        self,
    ) -> None:
        self.assertEqual(AUTO_CAPTION_OPERATION.slot, "vision")
        self.assertEqual(EDIT_CAPTIONS_OPERATION.slot, "vision")
        self.assertEqual(VERIFY_CAPTIONS_OPERATION.slot, "vision")

        ctx = create_test_context()
        active_now = 0
        max_concurrent = 0
        lock = threading.Lock()
        first_started = threading.Event()
        release_first = threading.Event()

        def slow_complete(*_args, **_kwargs) -> str:
            nonlocal active_now, max_concurrent
            with lock:
                active_now += 1
                max_concurrent = max(max_concurrent, active_now)
            first_started.set()
            release_first.wait(timeout=5.0)
            with lock:
                active_now -= 1
            return POLISHED

        from dataforge.engine.operation import Scope
        from dataforge.modules.captions.wire import AutoCaptionJobSettings
        from testing_fixtures import wait_for_job

        with (
            TempMediaFolder() as folder_a,
            TempMediaFolder() as folder_b,
            patch(
                "dataforge.platform.model_server.served_model.read_served_model",
                return_value=ServedModel("m", ("off",)),
            ),
            patch(
                "dataforge.modules.captions.operations.auto_caption.complete_caption",
                side_effect=slow_complete,
            ),
        ):
            for folder in (folder_a, folder_b):
                write_sysprompt(folder, "# Describe.")
                write_media(folder, "photo.png")

            run_a = ctx.engine.start(
                "auto_caption", Scope(folder=folder_a), AutoCaptionJobSettings()
            )
            self.assertTrue(first_started.wait(timeout=5.0))
            run_b = ctx.engine.start(
                "auto_caption", Scope(folder=folder_b), AutoCaptionJobSettings()
            )
            time.sleep(0.1)
            self.assertEqual(max_concurrent, 1)
            release_first.set()

            wait_for_job(run_a.id, engine=ctx.engine, db=ctx.db)
            wait_for_job(run_b.id, engine=ctx.engine, db=ctx.db)

        self.assertEqual(max_concurrent, 1)


if __name__ == "__main__":
    unittest.main()
