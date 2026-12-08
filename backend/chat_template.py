"""Which thinking choices a model's chat template offers, found by rendering it.

Templates differ in the levels they accept and in whether thinking can be turned off, so each
choice is rendered into a one-message prompt and the prompts compared.
"""

from __future__ import annotations

import json
import logging
from contextlib import suppress
from datetime import datetime
from functools import lru_cache
from typing import Any

from jinja2 import TemplateError, meta, nodes
from jinja2.ext import Extension
from jinja2.parser import Parser
from jinja2.sandbox import ImmutableSandboxedEnvironment

from schemas import Thinking

logger = logging.getLogger(__name__)

#: The choices sent as ``reasoning_effort``, weakest first.
EFFORT_LEVELS: tuple[Thinking, ...] = ("none", "low", "medium", "high", "xhigh", "max")

_SAMPLE_MESSAGES = ({"role": "user", "content": "Describe the image."},)


class _TemplateRaised(Exception):
    pass


class _GenerationTag(Extension):
    """Transformers' ``{% generation %}`` marks assistant text for training; it renders as is."""

    tags = {"generation"}  # noqa: RUF012 - jinja2 declares it a plain set

    def parse(self, parser: Parser) -> nodes.Node:
        lineno = next(parser.stream).lineno
        body = parser.parse_statements(("name:endgeneration",), drop_needle=True)
        return nodes.Scope(body, lineno=lineno)


def _raise_exception(message: str) -> None:
    raise _TemplateRaised(message)


def _strftime_now(pattern: str) -> str:
    return datetime.now().strftime(pattern)


def _tojson(value: Any, ensure_ascii: bool = False, indent: int | None = None, **_: Any) -> str:
    return json.dumps(value, ensure_ascii=ensure_ascii, indent=indent)


def _environment() -> ImmutableSandboxedEnvironment:
    # The same setup transformers and llama.cpp give chat templates.
    env = ImmutableSandboxedEnvironment(
        trim_blocks=True,
        lstrip_blocks=True,
        extensions=["jinja2.ext.loopcontrols", _GenerationTag],
    )
    env.filters["tojson"] = _tojson
    return env


@lru_cache(maxsize=8)
def template_thinking(template: str) -> tuple[Thinking, ...] | None:
    """The choices the template offers, weakest first; ``None`` if unknown.

    Levels that render the same prompt count once, under the stronger name. ``on`` stands for
    thinking without levels to choose.
    """
    env = _environment()
    try:
        parsed = env.parse(template)
        compiled = env.from_string(template)
    except TemplateError as exc:
        logger.info("Could not read the chat template: %s", exc)
        return None
    declared = meta.find_undeclared_variables(parsed)
    reads_level = "reasoning_effort" in declared
    if not reads_level and "enable_thinking" not in declared:
        return ("off",)

    def render(**extra: object) -> str:
        return compiled.render(
            **{
                "messages": list(_SAMPLE_MESSAGES),
                "add_generation_prompt": True,
                "enable_thinking": True,
                "bos_token": "",
                "eos_token": "",
                "raise_exception": _raise_exception,
                "strftime_now": _strftime_now,
                **extra,
            }
        )

    try:
        baseline = render()
    except Exception as exc:
        # The template needs something this sample lacks, so a failing level would prove nothing.
        logger.info("Could not render the chat template: %s", exc)
        return None

    by_prompt: dict[str, Thinking] = {}
    if reads_level:
        for level in EFFORT_LEVELS:
            try:
                by_prompt[render(reasoning_effort=level)] = level
            except Exception:
                continue
    levels = sorted(by_prompt.values(), key=EFFORT_LEVELS.index) if len(by_prompt) > 1 else []

    switchable = False
    if "enable_thinking" in declared:
        with suppress(Exception):
            switchable = render(enable_thinking=False) != baseline

    if switchable:
        return ("off", *(levels or ["on"]))
    if levels:
        return tuple(levels)
    return ("on",) if reads_level else ("off",)


def supported_thinking(choice: str, offered: tuple[str, ...]) -> str:
    """``choice`` if the template offers it, else the strongest choice it offers."""
    if choice in offered or not offered:
        return choice
    return offered[-1]
