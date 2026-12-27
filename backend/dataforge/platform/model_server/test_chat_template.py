from __future__ import annotations

import unittest

from dataforge.platform.model_server.chat_template import (
    MAX_TEMPLATE_BYTES,
    supported_thinking,
    template_thinking,
)

PROMPT = "{% for m in messages %}<{{ m.role }}>{{ m.content }}{% endfor %}"

# Raises on levels it lacks and maps `high` onto `xhigh`, like Qwen3.8's own template.
STRICT = (
    "{%- set e = reasoning_effort | default('xhigh') %}"
    "{%- if e == 'high' %}{%- set e = 'xhigh' %}{%- endif %}"
    "{%- if e not in ('low', 'medium', 'xhigh') %}"
    "{{- raise_exception('Unexpected reasoning effort ' ~ e) }}"
    "{%- endif %}" + PROMPT + "<effort:{{ e }}>"
)

# Levels, and a level beside thinking off is a conflict, like Qwen4's template.
QWEN4_LIKE = (
    "{%- if reasoning_effort is defined and reasoning_effort not in ('low', 'high', 'xhigh') %}"
    "{{- raise_exception('Unexpected reasoning effort ' ~ reasoning_effort) }}"
    "{%- endif %}"
    "{%- if enable_thinking is false and reasoning_effort is defined %}"
    "{{- raise_exception('Conflicting thinking settings') }}"
    "{%- endif %}" + PROMPT + "{{ reasoning_effort | default('high') }}"
    "{% if enable_thinking is false %}<think></think>{% else %}<think>{% endif %}"
)

# Thinks unless told, and `none` is only its lowest effort, like Inkling 2's template.
INKLING_LIKE = (
    "{%- set levels = {'none': 0.0, 'low': 0.2, 'medium': 0.7, 'high': 0.9, 'xhigh': 0.99,"
    " 'max': 0.99} %}"
    "{%- set e = reasoning_effort | default('high') %}"
    "{%- if e not in levels %}{{- raise_exception('Unknown reasoning_effort') }}{%- endif %}"
    + PROMPT
    + "Thinking effort level: {{ levels[e] }}"
)

# Thinks only when asked and has no levels, like Gemma 4's template.
SWITCH_ONLY = PROMPT + "{% if enable_thinking is defined and enable_thinking %}<|think|>{% endif %}"


class TemplateThinkingTests(unittest.TestCase):
    def setUp(self) -> None:
        template_thinking.cache_clear()

    def test_only_the_levels_the_template_renders_are_offered(self) -> None:
        self.assertEqual(template_thinking(STRICT), ("low", "medium", "xhigh"))

    def test_off_leads_the_levels_of_a_template_that_turns_thinking_off(self) -> None:
        self.assertEqual(template_thinking(QWEN4_LIKE), ("off", "low", "high", "xhigh"))

    def test_a_template_that_cannot_turn_thinking_off_offers_its_own_none_level(self) -> None:
        # Its xhigh and max render alike, so the stronger name stands for both.
        self.assertEqual(template_thinking(INKLING_LIKE), ("none", "low", "medium", "high", "max"))

    def test_a_switch_without_levels_offers_off_and_on(self) -> None:
        self.assertEqual(template_thinking(SWITCH_ONLY), ("off", "on"))

    def test_a_template_without_thinking_controls_offers_only_off(self) -> None:
        self.assertEqual(template_thinking(PROMPT), ("off",))

    def test_a_template_that_reads_a_level_but_ignores_it_offers_only_on(self) -> None:
        template = "{% set unused = reasoning_effort %}" + PROMPT

        self.assertEqual(template_thinking(template), ("on",))

    def test_a_thinking_flag_that_changes_nothing_is_not_a_choice(self) -> None:
        template = STRICT + "{% if enable_thinking %}{% endif %}"

        self.assertEqual(template_thinking(template), ("low", "medium", "xhigh"))

    def test_a_thinking_check_that_fails_offers_no_off(self) -> None:
        template = (
            "{% set unused = reasoning_effort %}"
            + PROMPT
            + "{% if enable_thinking %}A{% else %}{{ raise_exception('off') }}{% endif %}"
        )

        self.assertEqual(template_thinking(template), ("on",))

    def test_an_unreadable_template_is_unknown(self) -> None:
        self.assertIsNone(template_thinking("{% if reasoning_effort %}"))
        # Fails without any level, so a failing level would prove nothing.
        self.assertIsNone(template_thinking("{{ reasoning_effort }}{{ raise_exception('no') }}"))

    def test_transformers_generation_blocks_render(self) -> None:
        template = (
            "{% generation %}" + PROMPT + "{% endgeneration %}"
            "{% if reasoning_effort is defined and reasoning_effort not in ('low', 'max') %}"
            "{{ raise_exception('x') }}"
            "{% endif %}{{ reasoning_effort }}{{ strftime_now('%Y') | length }}{{ {} | tojson }}"
        )

        self.assertEqual(template_thinking(template), ("low", "max"))


class SupportedThinkingTests(unittest.TestCase):
    def test_keeps_an_offered_choice(self) -> None:
        self.assertEqual(supported_thinking("medium", ("low", "medium", "xhigh")), "medium")
        self.assertEqual(supported_thinking("off", ("off", "on")), "off")

    def test_an_unoffered_choice_becomes_the_strongest_offered_one(self) -> None:
        self.assertEqual(supported_thinking("high", ("off", "low", "medium", "xhigh")), "xhigh")
        self.assertEqual(supported_thinking("low", ("medium", "max")), "max")
        self.assertEqual(supported_thinking("off", ("none", "low", "medium", "high", "max")), "max")
        self.assertEqual(supported_thinking("none", ("off", "on")), "on")
        self.assertEqual(supported_thinking("max", ("off", "low", "high", "xhigh")), "xhigh")

    def test_everything_is_off_for_a_model_that_cannot_think(self) -> None:
        self.assertEqual(supported_thinking("high", ("off",)), "off")
        self.assertEqual(supported_thinking("on", ("off",)), "off")

    def test_leaves_the_choice_alone_without_choices(self) -> None:
        self.assertEqual(supported_thinking("high", ()), "high")

    def test_blocks_repetition_size_range_and_tojson_indent_bombs(self) -> None:
        cases = (
            "{% if enable_thinking %}{{ 'x' * 500000 }}{% else %}ok{% endif %}",
            "a" * (MAX_TEMPLATE_BYTES + 10),
            "{% if enable_thinking %}{% for i in range(100000000) %}x{% endfor %}{% endif %}",
            "{% if enable_thinking %}{{ [1,2,3] | tojson(indent=999999) }}{% endif %}",
        )
        for template in cases:
            with self.subTest(prefix=template[:40]):
                self.assertIsNone(template_thinking(template))


if __name__ == "__main__":
    unittest.main()
