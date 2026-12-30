from __future__ import annotations

import threading
import time
import unittest
from types import SimpleNamespace
from typing import ClassVar
from unittest.mock import patch

from testing_fixtures import isolate_test_database

isolate_test_database()

from dataforge.platform.model_server.client import (
    _STRIPPED_PREFIXES,
    API_ERROR,
    CANCEL_POLL_SECONDS,
    CANCELLED,
    INSTRUCT_THINK_PREFILL,
    MAX_MODEL_ATTEMPTS,
    SUCCESS,
    ModelOutcome,
    ModelSettings,
    StreamAbort,
    call_with_retries,
    clean_model_text,
    close_model_client,
    describe_empty_completion,
    describe_exception,
    detect_verbatim_loop,
    is_context_overflow_error,
    model_client,
    run_chat_completion,
    strip_code_fences,
    visible_stream_answer,
)
from dataforge.platform.settings import SETTING_DEFAULTS, resolve_env_settings
from testing_fixtures import (
    FakeChatClient,
    TempMediaFolder,
    write_media,
    write_sysprompt,
    write_txt_caption,
)

# Hitting this means cancellation did not drop the request.
WEDGED_SERVER_SECONDS = 30.0
# Cancellation polls every 100ms.
CANCEL_DEADLINE_SECONDS = 5.0


class HangingCompletions:
    """Accepts the request and never answers."""

    def __init__(self, request_started: threading.Event, release: threading.Event) -> None:
        self._request_started = request_started
        self._release = release

    def create(self, **_kwargs: object) -> object:
        self._request_started.set()
        self._release.wait(timeout=WEDGED_SERVER_SECONDS)
        message = type("Message", (), {"content": "late response", "reasoning_content": None})()
        choice = type("Choice", (), {"message": message})()
        return type("Response", (), {"choices": [choice]})()


class HangingClient:
    def __init__(self, request_started: threading.Event, release: threading.Event) -> None:
        self.closed = threading.Event()
        self.close_count = 0
        completions = HangingCompletions(request_started, release)
        self.chat = type("Chat", (), {"completions": completions})()

    def close(self) -> None:
        self.close_count += 1
        self.closed.set()


class CancelWhileWaitingTests(unittest.TestCase):
    def _assert_drops_in_flight_request(self, run_job, folder_setup, client_target) -> None:
        with TempMediaFolder() as root:
            folder_setup(root)

            request_started = threading.Event()
            release_request = threading.Event()
            cancelled = threading.Event()
            client = HangingClient(request_started, release_request)
            job_finished = threading.Event()
            results: dict[str, object] = {}

            def run() -> None:
                try:
                    results["value"] = run_job(root, cancelled.is_set)
                except Exception as exc:
                    results["error"] = exc
                finally:
                    job_finished.set()

            with patch(client_target, return_value=client):
                worker = threading.Thread(target=run, daemon=True)
                worker.start()

                self.assertTrue(
                    request_started.wait(timeout=CANCEL_DEADLINE_SECONDS),
                    "the job never reached the model request",
                )
                cancelled.set()
                started_waiting = time.monotonic()
                dropped = job_finished.wait(timeout=CANCEL_DEADLINE_SECONDS)
                waited = time.monotonic() - started_waiting

                release_request.set()
                worker.join(timeout=CANCEL_DEADLINE_SECONDS)

            self.assertTrue(dropped, "cancelling did not drop the in-flight model request")
            self.assertNotIn("error", results)
            self.assertLess(waited, CANCEL_DEADLINE_SECONDS)
            self.assertTrue(client.closed.is_set(), "the abandoned request was not torn down")
            # Once for the request, once when the run scope ended.
            self.assertEqual(client.close_count, 2)

            stats = results["value"]["stats"]
            self.assertEqual(stats["cancelled"], 1)
            self.assertEqual(stats["success"], 0)

    def test_auto_caption_cancels_without_waiting_for_the_model(self) -> None:
        from dataforge.modules.captions.operations.auto_caption import run_auto_caption_job

        def folder_setup(root) -> None:
            write_sysprompt(root, "# Describe the scene.")
            write_txt_caption(write_media(root, "photo.png"), "Draft.")

        from testing_fixtures import create_test_changes

        changes = create_test_changes()
        self._assert_drops_in_flight_request(
            lambda root, should_cancel: run_auto_caption_job(
                root,
                should_cancel=should_cancel,
                changes=changes,
                app_settings=resolve_env_settings(),
            ),
            folder_setup,
            "dataforge.platform.model_server.client.create_openai_client",
        )

    def test_verify_captions_cancels_without_waiting_for_the_model(self) -> None:
        from dataforge.modules.captions.operations.verify_captions import run_verify_captions_job
        from testing_fixtures import create_test_changes

        changes = create_test_changes()

        def folder_setup(root) -> None:
            write_txt_caption(write_media(root, "photo.png"), "A caption to verify.")

        self._assert_drops_in_flight_request(
            lambda root, should_cancel: run_verify_captions_job(
                root,
                should_cancel=should_cancel,
                changes=changes,
                app_settings=resolve_env_settings(),
            ),
            folder_setup,
            "dataforge.platform.model_server.client.create_openai_client",
        )

    def test_abandoned_caption_leaves_the_draft_sidecar_untouched(self) -> None:
        from dataforge.modules.captions.operations.auto_caption import run_auto_caption_job
        from testing_fixtures import create_test_changes

        changes = create_test_changes()
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Describe the scene.")
            media = write_media(root, "photo.png")
            caption_path = write_txt_caption(media, "Draft.")

            request_started = threading.Event()
            release_request = threading.Event()
            cancelled = threading.Event()
            client = HangingClient(request_started, release_request)
            job_finished = threading.Event()

            def run() -> None:
                try:
                    run_auto_caption_job(
                        root,
                        should_cancel=cancelled.is_set,
                        changes=changes,
                        app_settings=resolve_env_settings(),
                    )
                finally:
                    job_finished.set()

            with patch(
                "dataforge.platform.model_server.client.create_openai_client", return_value=client
            ):
                worker = threading.Thread(target=run, daemon=True)
                worker.start()
                self.assertTrue(request_started.wait(timeout=CANCEL_DEADLINE_SECONDS))
                cancelled.set()
                self.assertTrue(job_finished.wait(timeout=CANCEL_DEADLINE_SECONDS))

                # Its late caption must go nowhere.
                release_request.set()
                worker.join(timeout=CANCEL_DEADLINE_SECONDS)
                time.sleep(0.2)

            self.assertEqual(caption_path.read_text(encoding="utf-8"), "Draft.")


class UnreadableCaptionTests(unittest.TestCase):
    def test_every_model_job_counts_an_unreadable_caption_as_a_read_error(self) -> None:
        from dataforge.modules.captions.operations.auto_caption import run_auto_caption_job
        from dataforge.modules.captions.operations.edit_captions import run_edit_captions_job
        from dataforge.modules.captions.operations.verify_captions import run_verify_captions_job
        from testing_fixtures import create_test_changes

        changes = create_test_changes()
        jobs = {
            "auto_caption": lambda root: run_auto_caption_job(
                root, changes=changes, app_settings=resolve_env_settings()
            ),
            "verify_captions": lambda root: run_verify_captions_job(
                root, changes=changes, app_settings=resolve_env_settings()
            ),
            "edit_captions": lambda root: run_edit_captions_job(
                root,
                instruction="Shorten it.",
                changes=changes,
                app_settings=resolve_env_settings(),
            ),
        }
        for name, run in jobs.items():
            with (
                self.subTest(job=name),
                TempMediaFolder() as root,
                patch("dataforge.platform.model_server.client.create_openai_client"),
            ):
                write_sysprompt(root, "# Describe the scene.")
                caption = write_txt_caption(write_media(root, "photo.png"), "Draft.")
                caption.write_bytes("Draft.".encode("utf-16"))

                result = run(root)

                self.assertEqual(result["stats"]["read_error"], 1)
                self.assertEqual(result["results"][0]["status"], "read_error")
                self.assertEqual(result["processed"], 1)


class CallWithRetriesTests(unittest.TestCase):
    def test_every_attempt_is_handed_its_own_number(self) -> None:
        seen: list[int] = []

        def attempt(number: int) -> ModelOutcome[str]:
            seen.append(number)
            return ModelOutcome(status=API_ERROR)

        call_with_retries(attempt, job_label="Auto-caption", media_name="clip.mp4")

        self.assertEqual(seen, list(range(1, MAX_MODEL_ATTEMPTS + 1)))

    def test_runs_inline_without_a_cancel_check(self) -> None:
        outcome = call_with_retries(
            lambda _number: ModelOutcome(status=SUCCESS, value="caption"),
            job_label="Auto-caption",
            media_name="photo.png",
        )

        self.assertEqual(outcome.status, SUCCESS)
        self.assertEqual(outcome.value, "caption")

    def test_retries_until_success_while_cancellable(self) -> None:
        statuses = [API_ERROR, API_ERROR, SUCCESS]

        def attempt(_number: int) -> ModelOutcome[str]:
            return ModelOutcome(status=statuses.pop(0), value="caption")

        outcome = call_with_retries(
            attempt,
            job_label="Auto-caption",
            media_name="photo.png",
            should_cancel=lambda: False,
        )

        self.assertEqual(outcome.status, SUCCESS)
        self.assertEqual(statuses, [])

    def test_a_slow_model_is_not_cut_off_by_the_cancel_polling(self) -> None:
        """100ms slices must not truncate a model that is thinking."""
        slow_call = CANCEL_POLL_SECONDS * 5

        def attempt(_number: int) -> ModelOutcome[str]:
            time.sleep(slow_call)
            return ModelOutcome(status=SUCCESS, value="a complete caption")

        started = time.monotonic()
        outcome = call_with_retries(
            attempt,
            job_label="Auto-caption",
            media_name="photo.png",
            should_cancel=lambda: False,
        )
        waited = time.monotonic() - started

        self.assertEqual(outcome.status, SUCCESS)
        self.assertEqual(outcome.value, "a complete caption")
        self.assertGreaterEqual(waited, slow_call)

    def test_returns_the_last_failure_when_attempts_run_out(self) -> None:
        outcome = call_with_retries(
            lambda _number: ModelOutcome(status=API_ERROR, message="server said no"),
            job_label="Verify captions",
            media_name="photo.png",
            should_cancel=lambda: False,
        )

        self.assertEqual(outcome.status, API_ERROR)
        self.assertEqual(outcome.message, "server said no")

    def test_does_not_start_an_attempt_when_already_cancelled(self) -> None:
        calls = []

        def attempt(_number: int) -> ModelOutcome[str]:
            calls.append(1)
            return ModelOutcome(status=SUCCESS, value="caption")

        outcome = call_with_retries(
            attempt,
            job_label="Auto-caption",
            media_name="photo.png",
            should_cancel=lambda: True,
        )

        self.assertEqual(outcome.status, CANCELLED)
        self.assertEqual(calls, [])

    def test_abandon_hook_runs_when_cancellation_lands_mid_request(self) -> None:
        release = threading.Event()
        request_started = threading.Event()
        cancelled = threading.Event()
        abandoned = []

        def attempt(_number: int) -> ModelOutcome[str]:
            request_started.set()
            release.wait(timeout=WEDGED_SERVER_SECONDS)
            return ModelOutcome(status=SUCCESS, value="late caption")

        def should_cancel() -> bool:
            return cancelled.is_set()

        def cancel_once_running() -> None:
            request_started.wait(timeout=CANCEL_DEADLINE_SECONDS)
            cancelled.set()

        threading.Thread(target=cancel_once_running, daemon=True).start()

        started = time.monotonic()
        outcome = call_with_retries(
            attempt,
            job_label="Auto-caption",
            media_name="photo.png",
            should_cancel=should_cancel,
            on_abandon=lambda: abandoned.append(1),
        )
        waited = time.monotonic() - started
        release.set()

        self.assertEqual(outcome.status, CANCELLED)
        self.assertEqual(abandoned, [1])
        self.assertLess(waited, CANCEL_DEADLINE_SECONDS)

    def test_propagates_an_unexpected_error_from_the_attempt(self) -> None:
        def attempt(_number: int) -> ModelOutcome[str]:
            raise RuntimeError("unexpected parse failure")

        with self.assertRaises(RuntimeError):
            call_with_retries(
                attempt,
                job_label="Verify captions",
                media_name="photo.png",
                should_cancel=lambda: False,
            )


class ModelClientScopeTests(unittest.TestCase):
    """A client holds a connection pool."""

    class _SpyClient:
        def __init__(self) -> None:
            self.close_count = 0

        def close(self) -> None:
            self.close_count += 1

    def test_closes_the_client_when_the_run_ends(self) -> None:
        client = self._SpyClient()

        with patch(
            "dataforge.platform.model_server.client.create_openai_client", return_value=client
        ):
            with model_client(resolve_env_settings()) as scoped:
                self.assertIs(scoped, client)
                self.assertEqual(client.close_count, 0)

        self.assertEqual(client.close_count, 1)

    def test_closes_the_client_when_the_run_raises(self) -> None:
        client = self._SpyClient()

        with patch(
            "dataforge.platform.model_server.client.create_openai_client", return_value=client
        ):
            with self.assertRaises(ValueError), model_client(resolve_env_settings()):
                raise ValueError("job blew up")

        self.assertEqual(client.close_count, 1)

    def test_a_completed_job_does_not_keep_its_client(self) -> None:
        from dataforge.modules.captions.operations.auto_caption import run_auto_caption_job
        from dataforge.modules.captions.operations.verify_captions import run_verify_captions_job

        jobs = (
            (
                run_auto_caption_job,
                "dataforge.modules.captions.operations.auto_caption.complete_caption",
            ),
            (
                run_verify_captions_job,
                "dataforge.modules.captions.operations.verify_captions.verify_caption",
            ),
        )
        for run, model_call in jobs:
            client = self._SpyClient()
            with (
                self.subTest(job=run.__name__),
                TempMediaFolder() as root,
                patch(
                    "dataforge.platform.model_server.client.create_openai_client",
                    return_value=client,
                ),
                patch(model_call, return_value=None),
            ):
                write_sysprompt(root, "# Describe the scene.")
                write_txt_caption(write_media(root, "photo.png"), "Draft.")

                from testing_fixtures import create_test_changes

                run(root, changes=create_test_changes(), app_settings=resolve_env_settings())

                self.assertEqual(client.close_count, 1)


class RunChatCompletionTests(unittest.TestCase):
    MESSAGES: ClassVar[list[dict]] = [
        {"role": "system", "content": "Caption."},
        {"role": "user", "content": "Go."},
    ]

    def test_thinking_off_and_on_send_their_own_sampling_profiles(self) -> None:
        for thinking, profile in (("high", "thinking"), ("off", "instruct")):
            with self.subTest(thinking=thinking):
                client = FakeChatClient("A red hatchback.")

                run_chat_completion(
                    client,
                    self.MESSAGES,
                    ModelSettings(thinking=thinking, app_settings=resolve_env_settings()),
                )

                sent = client.last
                self.assertEqual(
                    sent["temperature"], getattr(SETTING_DEFAULTS, f"{profile}_temperature")
                )
                self.assertEqual(sent["top_p"], getattr(SETTING_DEFAULTS, f"{profile}_top_p"))
                self.assertEqual(
                    sent["presence_penalty"],
                    getattr(SETTING_DEFAULTS, f"{profile}_presence_penalty"),
                )
                self.assertEqual(sent["model"], SETTING_DEFAULTS.vision_model)
                self.assertEqual(sent["max_tokens"], SETTING_DEFAULTS.vision_max_tokens)

    def test_only_thinking_off_prefills_an_empty_thinking_block(self) -> None:
        thinking = FakeChatClient("A red hatchback.")
        direct = FakeChatClient("A red hatchback.")

        run_chat_completion(
            thinking,
            self.MESSAGES,
            ModelSettings(thinking="on", app_settings=resolve_env_settings()),
        )
        run_chat_completion(
            direct,
            self.MESSAGES,
            ModelSettings(thinking="off", app_settings=resolve_env_settings()),
        )

        self.assertEqual(thinking.last["messages"], self.MESSAGES)
        self.assertEqual(
            direct.last["messages"][-1], {"role": "assistant", "content": INSTRUCT_THINK_PREFILL}
        )

    def test_only_thinking_off_falls_back_to_the_reasoning_text(self) -> None:
        for thinking, expected in (("off", "A red hatchback."), ("low", None)):
            with self.subTest(thinking=thinking):
                client = FakeChatClient("", reasoning_content="A red hatchback.")

                self.assertEqual(
                    run_chat_completion(
                        client,
                        self.MESSAGES,
                        ModelSettings(thinking=thinking, app_settings=resolve_env_settings()),
                    ),
                    expected,
                )


class CloseModelClientTests(unittest.TestCase):
    def test_closes_a_client_that_supports_it(self) -> None:
        closed = []
        client = type("Client", (), {"close": lambda _self: closed.append(1)})()

        close_model_client(client)

        self.assertEqual(closed, [1])

    def test_ignores_a_client_without_close(self) -> None:
        close_model_client(object())

    def test_swallows_a_failing_close(self) -> None:
        def boom(_self: object) -> None:
            raise OSError("socket already gone")

        close_model_client(type("Client", (), {"close": boom})())


class EmptyCompletionDiagnosticsTests(unittest.TestCase):
    """A 200 without a caption must say why."""

    @staticmethod
    def _response(**overrides: object) -> dict:
        message = {"content": "", "reasoning_content": "", **overrides.pop("message", {})}
        return {
            "choices": [{"finish_reason": "stop", "message": message}],
            "usage": {"prompt_tokens": 997, "completion_tokens": 0},
            **overrides,
        }

    def test_describes_the_fields_that_separate_the_causes(self) -> None:
        detail = describe_empty_completion(self._response())

        self.assertIn("finish_reason=stop", detail)
        self.assertIn("prompt_tokens=997", detail)
        self.assertIn("completion_tokens=0", detail)
        self.assertIn("content_chars=0", detail)

    def test_reports_reasoning_that_consumed_the_budget(self) -> None:
        detail = describe_empty_completion(
            self._response(
                message={"reasoning_content": "x" * 4096},
                usage={"prompt_tokens": 6591, "completion_tokens": 8192},
            )
        )

        self.assertIn("reasoning_chars=4096", detail)
        self.assertIn("completion_tokens=8192", detail)

    def test_survives_a_response_with_no_choices(self) -> None:
        self.assertIn("no choices", describe_empty_completion({"choices": []}))

    def test_run_chat_completion_logs_the_empty_response(self) -> None:
        response = self._response()
        client = SimpleNamespace(
            chat=SimpleNamespace(completions=SimpleNamespace(create=lambda **_kwargs: response))
        )

        with self.assertLogs("dataforge.platform.model_server.client", level="ERROR") as logs:
            self.assertIsNone(
                run_chat_completion(client, [], ModelSettings(app_settings=resolve_env_settings()))
            )

        self.assertIn("finish_reason=stop", logs.output[0])
        self.assertIn("prompt_tokens=997", logs.output[0])


class DescribeExceptionTests(unittest.TestCase):
    """``str(exc)`` alone hides why the server failed."""

    def test_includes_the_type_and_the_cause_chain(self) -> None:
        try:
            try:
                raise ConnectionResetError(10054, "existing connection was forcibly closed")
            except ConnectionResetError as cause:
                raise RuntimeError("Connection error.") from cause
        except RuntimeError as exc:
            detail = describe_exception(exc)

        self.assertIn("RuntimeError: Connection error.", detail)
        self.assertIn("ConnectionResetError", detail)
        self.assertIn("forcibly closed", detail)

    def test_includes_http_status_and_body(self) -> None:
        class StatusError(Exception):
            status_code: ClassVar[int] = 400
            body: ClassVar[dict] = {"error": {"message": "context size exceeded"}}

        detail = describe_exception(StatusError("Bad request"))

        self.assertIn("[HTTP 400]", detail)
        self.assertIn("context size exceeded", detail)

    def test_run_chat_completion_logs_the_failure(self) -> None:
        client = FakeChatClient(raises=RuntimeError("boom"))

        with self.assertLogs("dataforge.platform.model_server.client", level="ERROR") as logs:
            self.assertIsNone(
                run_chat_completion(client, [], ModelSettings(app_settings=resolve_env_settings()))
            )

        self.assertIn("RuntimeError: boom", logs.output[0])


class CleanModelTextTests(unittest.TestCase):
    def test_strips_each_prefix(self) -> None:
        for prefix in _STRIPPED_PREFIXES:
            with self.subTest(prefix=prefix):
                self.assertEqual(clean_model_text(f"{prefix} a red hatchback"), "a red hatchback")

    def test_strips_a_thinking_block(self) -> None:
        self.assertEqual(clean_model_text("<think>hmm</think>a red hatchback"), "a red hatchback")

    def test_strips_a_code_fence(self) -> None:
        self.assertEqual(strip_code_fences("```\na red hatchback\n```"), "a red hatchback")

    def test_strips_a_chat_template_marker(self) -> None:
        self.assertEqual(clean_model_text("a red hatchback<|im_end|>"), "a red hatchback")


class StreamingAndGuardsTests(unittest.TestCase):
    MESSAGES: ClassVar[list[dict]] = [
        {"role": "system", "content": "Caption."},
        {"role": "user", "content": "Go."},
    ]

    def test_streaming_assembles_chunks_and_passes_stream_true(self) -> None:
        client = FakeChatClient(
            chunks=[
                (None, "First check the scene. "),
                ("A red ", "Then write cleanly."),
                ("hatchback.", None),
            ]
        )

        reply = run_chat_completion(
            client,
            self.MESSAGES,
            ModelSettings(thinking="low", app_settings=resolve_env_settings()),
        )

        self.assertEqual(reply, "A red hatchback.")
        self.assertTrue(client.last["stream"])

    def test_detect_verbatim_loop_catches_short_and_long_cycles(self) -> None:
        self.assertEqual(detect_verbatim_loop("." * 260), 1)
        self.assertEqual(detect_verbatim_loop(", " * 130), 2)
        phrase = "The subject walks toward the left edge of the frame. "
        self.assertIsNone(detect_verbatim_loop(phrase * 7))
        self.assertEqual(detect_verbatim_loop(phrase * 8), len(phrase))

    def test_detect_verbatim_loop_allows_32_frame_video_reasoning_and_ideogram_json(self) -> None:
        video_reasoning = "\n".join(
            f"<{index * 0.5:.1f} seconds> A person in a dark coat walks steadily across the "
            "wet pavement while streetlights reflect on the ground."
            for index in range(32)
        )
        ideogram_json = (
            '{"high_level_description":"A busy street corner.",'
            '"compositional_deconstruction":{"background":"Wet asphalt street.",'
            '"elements":['
            + ",".join(
                f'{{"type":"obj","bbox":[{i * 40},{i * 30},{i * 40 + 80},{i * 30 + 90}],'
                f'"desc":"Wooden chair number {i} facing the table with a matte finish."}}'
                for i in range(12)
            )
            + "]}}"
        )

        self.assertIsNone(detect_verbatim_loop(video_reasoning))
        self.assertIsNone(detect_verbatim_loop(ideogram_json))

    def test_visible_stream_answer_hides_inline_thinking_until_closed(self) -> None:
        self.assertEqual(visible_stream_answer("<think>examining frame 1"), "")
        self.assertEqual(
            visible_stream_answer("<think>done</think>Final caption."), "Final caption."
        )
        self.assertEqual(visible_stream_answer("Plain caption."), "Plain caption.")

    def test_stream_aborts_early_on_verbatim_loop_and_closes_stream(self) -> None:
        phrase = "The subject turns left across the room with steady steps. "
        chunks_sent = 0
        stream_closed = False

        class _LoopStream:
            def __iter__(self):
                nonlocal chunks_sent
                for _ in range(50):
                    chunks_sent += 1
                    yield SimpleNamespace(
                        choices=[
                            SimpleNamespace(
                                delta=SimpleNamespace(content=phrase, reasoning_content=None),
                                finish_reason=None,
                            )
                        ]
                    )

            def close(self) -> None:
                nonlocal stream_closed
                stream_closed = True

        client = SimpleNamespace(
            chat=SimpleNamespace(
                completions=SimpleNamespace(create=lambda **_kwargs: _LoopStream())
            )
        )

        with self.assertLogs("dataforge.platform.model_server.client", level="WARNING"):
            reply = run_chat_completion(
                client,
                self.MESSAGES,
                ModelSettings(app_settings=resolve_env_settings()),
            )

        self.assertIsNone(reply)
        self.assertTrue(stream_closed)
        self.assertLess(chunks_sent, 20)

    def test_stream_guard_can_return_partial_and_close_stream(self) -> None:
        yielded = 0
        closed = False

        class _LongStream:
            def __iter__(self):
                nonlocal yielded
                for _ in range(40):
                    yielded += 1
                    yield SimpleNamespace(
                        choices=[
                            SimpleNamespace(
                                delta=SimpleNamespace(content="word " * 10, reasoning_content=None),
                                finish_reason=None,
                            )
                        ]
                    )

            def close(self) -> None:
                nonlocal closed
                closed = True

        client = SimpleNamespace(
            chat=SimpleNamespace(
                completions=SimpleNamespace(create=lambda **_kwargs: _LongStream())
            )
        )

        def guard(content: str, _reasoning: str) -> StreamAbort | None:
            if len(content) > 120:
                return StreamAbort(reason="too long", return_partial=True)
            return None

        reply = run_chat_completion(
            client,
            self.MESSAGES,
            ModelSettings(app_settings=resolve_env_settings()),
            stream_guard=guard,
        )

        self.assertIsNotNone(reply)
        assert reply is not None
        self.assertGreater(len(reply), 120)
        self.assertTrue(closed)
        self.assertLess(yielded, 10)

    def test_cancel_mid_stream_stops_iteration_and_closes_stream(self) -> None:
        yielded = 0
        closed = False
        cancelled = False

        class _SlowStream:
            def __iter__(self):
                nonlocal yielded, cancelled
                for index in range(20):
                    yielded += 1
                    if index == 2:
                        cancelled = True
                    yield SimpleNamespace(
                        choices=[
                            SimpleNamespace(
                                delta=SimpleNamespace(content="tok ", reasoning_content=None),
                                finish_reason=None,
                            )
                        ]
                    )

            def close(self) -> None:
                nonlocal closed
                closed = True

        client = SimpleNamespace(
            chat=SimpleNamespace(
                completions=SimpleNamespace(create=lambda **_kwargs: _SlowStream())
            )
        )

        reply = run_chat_completion(
            client,
            self.MESSAGES,
            ModelSettings(app_settings=resolve_env_settings()),
            should_cancel=lambda: cancelled,
        )

        self.assertIsNone(reply)
        self.assertTrue(closed)
        self.assertLessEqual(yielded, 4)

    def test_context_overflow_detection_and_callback(self) -> None:
        class _BadRequest(Exception):
            status_code: ClassVar[int] = 400
            body: ClassVar[dict] = {
                "error": {"message": "request (24000 tokens) exceeds the available context size"}
            }

        class _ServerError(Exception):
            status_code: ClassVar[int] = 500
            body: ClassVar[dict] = {"error": {"message": "exceeds the available context size"}}

        self.assertTrue(is_context_overflow_error(_BadRequest("bad request")))
        self.assertFalse(is_context_overflow_error(_ServerError("server error")))

        overflows = []
        client = FakeChatClient(raises=_BadRequest("bad request"))
        with self.assertLogs("dataforge.platform.model_server.client", level="ERROR"):
            reply = run_chat_completion(
                client,
                self.MESSAGES,
                ModelSettings(
                    app_settings=resolve_env_settings(),
                    on_context_overflow=lambda: overflows.append(1),
                ),
            )

        self.assertIsNone(reply)
        self.assertEqual(overflows, [1])
