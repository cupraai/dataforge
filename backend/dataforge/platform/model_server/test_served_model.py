from __future__ import annotations

import unittest
from unittest.mock import Mock

import httpx
from openai import OpenAI

from dataforge.platform.model_server.chat_template import template_thinking
from dataforge.platform.model_server.served_model import (
    MAX_PROPS_BYTES,
    ServedModel,
    _server_props,
    _ServerProps,
    model_session,
    read_served_model,
    resolve_thinking,
)

LEVELED = (
    "{% if reasoning_effort is defined and reasoning_effort not in ('low', 'xhigh') %}"
    "{{ raise_exception('unsupported') }}{% endif %}"
    "{% for m in messages %}{{ m.content }}{% endfor %}{{ reasoning_effort }}"
)
LEVEL_FREE = "{% for m in messages %}{{ m.content }}{% endfor %}"

# Turns thinking off, but takes a single level, so there is no level to choose.
SWITCH = (
    "{% for m in messages %}{{ m.content }}{% endfor %}"
    "{% if reasoning_effort is defined and reasoning_effort not in ('low',) %}"
    "{{ raise_exception('unsupported') }}{% endif %}"
    "{{ reasoning_effort if reasoning_effort is defined else '' }}"
    "{% if enable_thinking %}think{% endif %}"
)


def _client(
    models: list[dict],
    *,
    template: str | None = LEVELED,
    props_extra: dict[str, object] | None = None,
    seen: list[httpx.Request] | None = None,
) -> OpenAI:
    def handle(request: httpx.Request) -> httpx.Response:
        if seen is not None:
            seen.append(request)
        if request.url.path == "/v1/models":
            return httpx.Response(200, json={"object": "list", "data": models})
        if request.url.path == "/props" and (template is not None or props_extra is not None):
            payload: dict[str, object] = {}
            if template is not None:
                payload["chat_template"] = template
            if props_extra:
                payload.update(props_extra)
            return httpx.Response(200, json=payload)
        return httpx.Response(404, json={"error": "not found"})

    return OpenAI(
        base_url="http://127.0.0.1:8888/v1",
        api_key="test-key",
        max_retries=0,
        http_client=httpx.Client(transport=httpx.MockTransport(handle)),
    )


def _model(model_id: str, **extra: object) -> dict:
    return {"id": model_id, "object": "model", "owned_by": "llamacpp", **extra}


class ReadServedModelTests(unittest.TestCase):
    def setUp(self) -> None:
        template_thinking.cache_clear()

    def test_a_single_model_server_names_its_model_whatever_id_is_configured(self) -> None:
        seen: list[httpx.Request] = []
        client = _client([_model("Qwen3.8-27B-UD-Q4_K_XL.gguf")], seen=seen)

        served = read_served_model(client, "qwen38")

        self.assertEqual(served, ServedModel("Qwen3.8-27B-UD-Q4_K_XL.gguf", ("low", "xhigh")))
        props = seen[-1]
        self.assertEqual(props.url.path, "/props")
        self.assertEqual(props.headers["Authorization"], "Bearer test-key")
        self.assertNotIn("model", props.url.params)

    def test_a_template_without_thinking_controls_offers_only_off(self) -> None:
        served = read_served_model(_client([_model("plain")], template=LEVEL_FREE), "plain")

        self.assertEqual(served, ServedModel("plain", ("off",)))

    def test_a_template_with_a_switch_and_one_level_offers_off_and_on(self) -> None:
        served = read_served_model(_client([_model("hybrid")], template=SWITCH), "hybrid")

        self.assertEqual(served, ServedModel("hybrid", ("off", "on")))

    def test_a_router_reads_the_configured_loaded_model(self) -> None:
        seen: list[httpx.Request] = []
        models = [
            _model("a", status={"value": "loaded"}),
            _model("b", status={"value": "loaded"}),
        ]

        served = read_served_model(_client(models, seen=seen), "b")

        self.assertEqual(served, ServedModel("b", ("low", "xhigh")))
        self.assertEqual(seen[-1].url.params["model"], "b")

    def test_an_unloaded_router_model_is_not_loaded_just_to_read_its_template(self) -> None:
        seen: list[httpx.Request] = []
        models = [_model("a", status={"value": "unloaded"}), _model("b")]

        served = read_served_model(_client(models, seen=seen), "a")

        self.assertEqual(served, ServedModel("a", loaded=False))
        self.assertEqual([request.url.path for request in seen], ["/v1/models"])

    def test_an_empty_model_list_reports_no_model_loaded(self) -> None:
        served = read_served_model(_client([]), "qwen38")

        self.assertEqual(
            served, ServedModel(problem="No model is loaded on the server", loaded=False)
        )

    def test_only_unloaded_catalog_models_report_no_model_loaded_when_unmatched(self) -> None:
        single = read_served_model(_client([_model("a", loaded=False)]), "other")
        multiple = read_served_model(
            _client(
                [
                    _model("a", status={"value": "unloaded"}),
                    _model("b", status={"value": "loading"}),
                ]
            ),
            "other",
        )
        expected = ServedModel(problem="No model is loaded on the server", loaded=False)

        self.assertEqual(single, expected)
        self.assertEqual(multiple, expected)

    def test_an_unknown_id_among_several_models_names_none(self) -> None:
        served = read_served_model(_client([_model("a"), _model("b")]), "c")

        self.assertEqual(
            served, ServedModel(problem="The server has no single loaded model", loaded=False)
        )

    def test_a_catalog_of_downloads_names_its_one_loaded_model(self) -> None:
        # Unsloth Studio lists every downloaded model and flags the resident one.
        models = [_model("inkling", loaded=False), _model("qwen3.8", loaded=True)]

        served = read_served_model(_client(models), "qwen38")

        self.assertEqual(served, ServedModel("qwen3.8", ("low", "xhigh")))

    def test_a_configured_catalog_model_that_is_not_loaded_has_unknown_levels(self) -> None:
        # The server's template belongs to the resident model, not the one a request would load.
        seen: list[httpx.Request] = []
        models = [_model("inkling", loaded=False), _model("qwen3.8", loaded=True)]

        served = read_served_model(_client(models, seen=seen), "inkling")

        self.assertEqual(served, ServedModel("inkling", loaded=False))
        self.assertEqual([request.url.path for request in seen], ["/v1/models"])

    def test_a_refused_key_is_reported(self) -> None:
        def refuse(request: httpx.Request) -> httpx.Response:
            return httpx.Response(401, json={"error": {"message": "Invalid token payload"}})

        client = OpenAI(
            base_url="http://127.0.0.1:8888/v1",
            api_key="k",
            max_retries=0,
            http_client=httpx.Client(transport=httpx.MockTransport(refuse)),
        )

        served = read_served_model(client, "x")

        self.assertEqual(
            served, ServedModel(problem="The server refused the API key", loaded=False)
        )

    def test_a_server_without_props_leaves_the_levels_unknown(self) -> None:
        served = read_served_model(_client([_model("vllm-model")], template=None), "x")

        self.assertEqual(served, ServedModel("vllm-model"))

    def test_an_unreachable_server_knows_nothing(self) -> None:
        def refuse(request: httpx.Request) -> httpx.Response:
            raise httpx.ConnectError("refused", request=request)

        client = OpenAI(
            base_url="http://127.0.0.1:8888/v1",
            api_key="k",
            max_retries=0,
            http_client=httpx.Client(transport=httpx.MockTransport(refuse)),
        )

        self.assertEqual(
            read_served_model(client, "x"),
            ServedModel(problem="The server did not answer", reachable=False, loaded=False),
        )

    def test_a_timeout_marks_the_result_as_timed_out_with_error_detail(self) -> None:
        def stall(request: httpx.Request) -> httpx.Response:
            raise httpx.ReadTimeout("timed out", request=request)

        client = OpenAI(
            base_url="http://127.0.0.1:8888/v1",
            api_key="k",
            max_retries=0,
            http_client=httpx.Client(transport=httpx.MockTransport(stall)),
        )

        served = read_served_model(client, "x")

        self.assertEqual(
            served,
            ServedModel(
                problem="The server did not answer",
                reachable=False,
                loaded=False,
                timed_out=True,
            ),
        )
        self.assertIsNotNone(served.error_detail)
        assert served.error_detail is not None
        self.assertIn("Timeout", served.error_detail)

    def test_cached_template_skips_props_only_when_loaded_model_is_unchanged(self) -> None:
        seen_same: list[httpx.Request] = []
        same = read_served_model(
            _client([_model("qwen3.8", loaded=True)], seen=seen_same),
            "qwen38",
            cached_template=("qwen3.8", ("off", "low")),
        )
        self.assertEqual(same, ServedModel("qwen3.8", ("off", "low")))
        self.assertEqual([request.url.path for request in seen_same], ["/v1/models"])

        seen_changed: list[httpx.Request] = []
        changed = read_served_model(
            _client([_model("qwen3.8", loaded=True)], seen=seen_changed),
            "qwen38",
            cached_template=("other-model", ("off",)),
        )
        self.assertEqual(changed, ServedModel("qwen3.8", ("low", "xhigh")))
        self.assertEqual([request.url.path for request in seen_changed], ["/v1/models", "/props"])


class ResolveThinkingTests(unittest.TestCase):
    def setUp(self) -> None:
        template_thinking.cache_clear()

    def _resolve(self, thinking: str, client: OpenAI) -> str:
        return resolve_thinking(client, thinking, model="m")

    def test_an_unoffered_choice_becomes_the_strongest_offered_one(self) -> None:
        client = _client([_model("m")])

        self.assertEqual(self._resolve("max", client), "xhigh")
        self.assertEqual(self._resolve("off", client), "xhigh")
        self.assertEqual(self._resolve("low", client), "low")

    def test_a_template_without_thinking_controls_answers_without_thinking(self) -> None:
        self.assertEqual(
            self._resolve("medium", _client([_model("m")], template=LEVEL_FREE)), "off"
        )

    def test_a_switch_without_levels_takes_off_or_on(self) -> None:
        client = _client([_model("m")], template=SWITCH)

        self.assertEqual(self._resolve("off", client), "off")
        self.assertEqual(self._resolve("max", client), "on")

    def test_an_unknown_template_gets_the_choice_as_made(self) -> None:
        client = _client([_model("m")], template=None)

        self.assertEqual(self._resolve("max", client), "max")
        self.assertEqual(self._resolve("on", client), "on")

    def test_oversized_props_response_is_ignored_without_parsing(self) -> None:
        response = Mock()
        response.content = b"x" * (MAX_PROPS_BYTES + 1)
        response.json.side_effect = AssertionError("json() must not run on oversized /props")
        fake_client = Mock(base_url="http://127.0.0.1:8080/v1")
        fake_client.get.return_value = response

        self.assertEqual(_server_props(fake_client, "demo", router=False), _ServerProps())

    def test_props_reads_total_slots_and_n_ctx(self) -> None:
        client = _client(
            [_model("qwen")],
            props_extra={"total_slots": 4, "default_generation_settings": {"n_ctx": 65536}},
        )

        served = read_served_model(client, "qwen")

        self.assertEqual(served.total_slots, 4)
        self.assertEqual(served.n_ctx, 65536)

    def test_props_ignores_non_positive_or_bool_slot_and_context_values(self) -> None:
        client = _client(
            [_model("qwen")],
            props_extra={"total_slots": True, "default_generation_settings": {"n_ctx": 0}},
        )

        served = read_served_model(client, "qwen")

        self.assertIsNone(served.total_slots)
        self.assertIsNone(served.n_ctx)

    def test_model_session_carries_props_into_model_settings(self) -> None:
        from unittest.mock import patch

        from dataforge.platform.settings import resolve_env_settings

        client = _client(
            [_model("m")],
            props_extra={"total_slots": 4, "default_generation_settings": {"n_ctx": 32768}},
        )
        with patch(
            "dataforge.platform.model_server.client.create_openai_client",
            return_value=client,
        ):
            with model_session("m", thinking="max", app_settings=resolve_env_settings()) as (
                _scoped,
                settings,
            ):
                self.assertEqual(settings.thinking, "xhigh")
                self.assertEqual(settings.total_slots, 4)
                self.assertEqual(settings.n_ctx, 32768)


if __name__ == "__main__":
    unittest.main()
