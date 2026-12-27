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
from typing import Any, cast

from jinja2 import TemplateError, meta, nodes
from jinja2.ext import Extension
from jinja2.parser import Parser
from jinja2.sandbox import ImmutableSandboxedEnvironment

from dataforge.platform.wire import Thinking

logger = logging.getLogger(__name__)

#: The choices sent as ``reasoning_effort``, weakest first.
EFFORT_LEVELS: tuple[Thinking, ...] = ("none", "low", "medium", "high", "xhigh", "max")

MAX_TEMPLATE_BYTES = 128 * 1024
MAX_RANGE_ITEMS = 1000
MAX_RENDER_CHARS = 64 * 1024
MAX_REPEAT_LENGTH = 16 * 1024
MAX_TOJSON_INDENT = 8

_SAMPLE_MESSAGES = ({"role": "user", "content": "Describe the image."},)


class _TemplateRaised(Exception):
    pass


class _TemplateResourceError(Exception):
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
    if not isinstance(pattern, str) or len(pattern) > 128:
        raise _TemplateResourceError("strftime pattern too long")
    return datetime.now().strftime(pattern)


def _bounded_range(*args: Any) -> range:
    seq = range(*args)
    if len(seq) > MAX_RANGE_ITEMS:
        raise _TemplateResourceError("range exceeds limit")
    return seq


def _tojson(value: Any, ensure_ascii: bool = False, indent: int | None = None, **_: Any) -> str:
    if isinstance(indent, int) and not isinstance(indent, bool):
        if not 0 <= indent <= MAX_TOJSON_INDENT:
            raise _TemplateResourceError("indent out of bounds")
    elif indent is not None:
        raise _TemplateResourceError("unsupported indent")
    rendered = json.dumps(value, ensure_ascii=ensure_ascii, indent=indent)
    if len(rendered) > MAX_RENDER_CHARS:
        raise _TemplateResourceError("json output too large")
    return rendered


class _BoundedSandbox(ImmutableSandboxedEnvironment):
    def _check_repeat(self, seq: Any, count: int) -> None:
        if count > 0 and len(seq) * count > MAX_REPEAT_LENGTH:
            raise _TemplateResourceError("repeated value too large")

    def call_binop(self, context: Any, operator: str, left: Any, right: Any) -> Any:
        if operator == "*":
            if isinstance(left, (str, bytes, list, tuple)) and isinstance(right, int):
                self._check_repeat(left, right)
            elif isinstance(right, (str, bytes, list, tuple)) and isinstance(left, int):
                self._check_repeat(right, left)
        return super().call_binop(context, operator, left, right)


def _environment() -> ImmutableSandboxedEnvironment:
    # The same setup transformers and llama.cpp give chat templates.
    env = _BoundedSandbox(
        trim_blocks=True,
        lstrip_blocks=True,
        extensions=["jinja2.ext.loopcontrols", _GenerationTag],
    )
    env.filters["tojson"] = _tojson
    cast(dict[str, Any], env.globals)["range"] = _bounded_range
    return env


@lru_cache(maxsize=8)
def template_thinking(template: str) -> tuple[Thinking, ...] | None:
    """The choices the template offers, weakest first; ``None`` if unknown.

    Levels that render the same prompt count once, under the stronger name. ``on`` stands for
    thinking without levels to choose.
    """
    if len(template.encode("utf-8", errors="ignore")) > MAX_TEMPLATE_BYTES:
        logger.info("Ignoring oversized chat template")
        return None
    env = _environment()
    try:
        parsed = env.parse(template)
        compiled = env.from_string(template)
    except (TemplateError, RecursionError) as exc:
        logger.info("Could not read the chat template: %s", exc)
        return None
    declared = meta.find_undeclared_variables(parsed)
    reads_level = "reasoning_effort" in declared
    if not reads_level and "enable_thinking" not in declared:
        return ("off",)

    def render(**extra: object) -> str:
        chunks: list[str] = []
        total = 0
        for piece in compiled.generate(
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
        ):
            total += len(piece)
            if total > MAX_RENDER_CHARS:
                raise _TemplateResourceError("rendered template too large")
            chunks.append(piece)
        return "".join(chunks)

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
