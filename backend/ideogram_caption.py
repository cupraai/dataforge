"""Ideogram JSON captions: detection, and edits that keep the rest of the JSON as written.

Ideogram 4.0, 4.5 and 4.6 read one JSON prompt format:
https://docs.ideogram.ai/prompting/json-prompting

A caption is an Ideogram caption when it is a JSON object with ``high_level_description``. Caption
jobs keep such a caption's JSON whatever format they were started with: they read and write its
prose (the description, style, background and element texts), never its keys, boxes or palettes.
"""

import json
import re
from collections.abc import Callable, Collection, Mapping
from dataclasses import dataclass

DESCRIPTION_KEY = "high_level_description"
STYLE_KEY = "style_description"
LAYOUT_KEY = "compositional_deconstruction"
#: Ideogram 4.6 edits take an instruction caption: this key holding the edit's summary and lists.
INSTRUCTION_KEY = "instruction_caption"
INSTRUCTION_SUMMARY_KEY = "high_level_instruction"

#: A job's per-file status for a caption it will not write into.
JSON_ERROR = "json_error"


class IdeogramCaptionError(ValueError):
    """The caption opens like JSON but does not parse, so writing into it would lose it."""


def parse_ideogram_caption(text: str | None) -> dict[str, object] | None:
    """The caption's object, or ``None`` for no caption or a prose one."""
    stripped = (text or "").strip()
    if not stripped.startswith("{"):
        return None
    try:
        return json.loads(stripped)
    except (ValueError, RecursionError) as exc:
        raise IdeogramCaptionError("The caption is not valid JSON") from exc


def is_ideogram_caption(text: str | None) -> bool:
    """A JSON object with a description; the other required keys are checked, not detected."""
    try:
        data = parse_ideogram_caption(text)
    except IdeogramCaptionError:
        return False
    return isinstance(data, dict) and DESCRIPTION_KEY in data


def writes_ideogram(caption_format: str, text: str | None) -> bool:
    """Whether a job writes this caption as Ideogram JSON: asked to, or it already is."""
    return caption_format == "ideogram" or is_ideogram_caption(text)


def ideogram_description(text: str | None) -> str:
    """What a job reads as the caption: a JSON caption's description, else the text itself."""
    data = parse_ideogram_caption(text)
    if data is None:
        return (text or "").strip()
    description = data.get(DESCRIPTION_KEY)
    return description.strip() if isinstance(description, str) else ""


def ideogram_prompt_summary(text: str) -> str:
    """How a prompt is named: a caption's description, an edit instruction's summary, or itself.

    Never raises: a prompt that does not parse is named by its text.
    """
    try:
        data = parse_ideogram_caption(text)
    except IdeogramCaptionError:
        return text
    if not isinstance(data, dict):
        return text
    instruction = data.get(INSTRUCTION_KEY)
    summary = (
        instruction.get(INSTRUCTION_SUMMARY_KEY)
        if isinstance(instruction, dict)
        else data.get(DESCRIPTION_KEY)
    )
    return summary.strip() if isinstance(summary, str) and summary.strip() else text


def dump_ideogram_caption(data: Mapping[str, object], *, compact: bool = False) -> str:
    """Compact JSON, or indented with each box and palette kept on one line."""
    if compact:
        return json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    return _pretty(data, 0)


def _pretty(value: object, depth: int) -> str:
    inner = "  " * (depth + 1)
    outer = "  " * depth
    if isinstance(value, Mapping) and value:
        members = (
            f"{inner}{json.dumps(key, ensure_ascii=False)}: {_pretty(item, depth + 1)}"
            for key, item in value.items()
        )
        return "{\n" + ",\n".join(members) + f"\n{outer}}}"
    if isinstance(value, list) and any(isinstance(item, (Mapping, list)) for item in value):
        items = (f"{inner}{_pretty(item, depth + 1)}" for item in value)
        return "[\n" + ",\n".join(items) + f"\n{outer}]"
    if isinstance(value, list):
        return "[" + ", ".join(json.dumps(item, ensure_ascii=False) for item in value) + "]"
    return json.dumps(value, ensure_ascii=False)


def is_compact_caption(text: str | None) -> bool:
    """A caption kept on one line stays compact, the form trainers feed the model."""
    return "\n" not in (text or "").strip()


def with_ideogram_description(text: str | None, description: str) -> str:
    """``text`` as a JSON caption with this description: other keys are kept, prose is replaced.

    Ideogram reads JSON that lacks the layout as plain text, so a missing one is added empty.
    """
    data = parse_ideogram_caption(text) or {}
    layout = data.get(LAYOUT_KEY)
    complete = isinstance(layout, dict) and "background" in layout and "elements" in layout
    if text is not None and complete and isinstance(data.get(DESCRIPTION_KEY), str):
        # Only the description changes, so the rest stays exactly as written.
        return with_ideogram_prose(text, {(DESCRIPTION_KEY,): description.strip()})

    caption = {
        DESCRIPTION_KEY: description.strip(),
        **{key: value for key, value in data.items() if key != DESCRIPTION_KEY},
    }
    caption[LAYOUT_KEY] = {
        "background": "",
        "elements": [],
        **(layout if isinstance(layout, dict) else {}),
    }
    return dump_ideogram_caption(caption, compact=bool(data) and is_compact_caption(text))


type JsonPath = tuple[str | int, ...]


@dataclass(frozen=True)
class JsonString:
    """A string value in a JSON text, with where it is written."""

    path: JsonPath
    start: int
    end: int
    value: str


_WHITESPACE = re.compile(r"[ \t\n\r]*")
_DECODER = json.JSONDecoder()


def json_strings(text: str) -> list[JsonString]:
    """Every string value (not key) in ``text``, in document order."""
    try:
        json.loads(text)
        return _scan_strings(text)
    except (ValueError, IndexError, RecursionError) as exc:
        raise IdeogramCaptionError("The caption is not valid JSON") from exc


def _scan_strings(text: str) -> list[JsonString]:
    found: list[JsonString] = []

    def skip(index: int) -> int:
        match = _WHITESPACE.match(text, index)
        return match.end() if match else index

    def members(index: int, path: JsonPath, close: str) -> int:
        index = skip(index)
        if text[index] == close:
            return index + 1
        position = 0
        while True:
            index = skip(index)
            if close == "}":
                key, index = _DECODER.raw_decode(text, index)
                index = skip(index) + 1  # the colon
                index = value(index, (*path, str(key)))
            else:
                index = value(index, (*path, position))
                position += 1
            index = skip(index)
            if text[index] == close:
                return index + 1
            index += 1  # the comma

    def value(index: int, path: JsonPath) -> int:
        index = skip(index)
        char = text[index]
        if char == "{":
            return members(index + 1, path, "}")
        if char == "[":
            return members(index + 1, path, "]")
        decoded, end = _DECODER.raw_decode(text, index)
        if isinstance(decoded, str):
            found.append(JsonString(path, index, end, decoded))
        return end

    value(0, ())
    return found


def _is_prose(path: JsonPath) -> bool:
    """Words a person wrote, as against an element's type, its box or a palette colour."""
    return bool(path) and path[-1] != "type" and "bbox" not in path and "color_palette" not in path


def ideogram_prose_strings(text: str) -> list[JsonString]:
    return [string for string in json_strings(text) if _is_prose(string.path)]


def prose_label(path: JsonPath) -> str:
    """A short name for a prose field, as a model or a reader sees it."""
    match path:
        case (str(key),) if key == DESCRIPTION_KEY:
            return "Description"
        case (str(style), str(key)) if style == STYLE_KEY:
            return f"Style {key}"
        case (str(layout), "background") if layout == LAYOUT_KEY:
            return "Background"
        case (str(layout), "elements", int(index), "desc") if layout == LAYOUT_KEY:
            return f"Element {index + 1}"
        case (str(layout), "elements", int(index), "text") if layout == LAYOUT_KEY:
            return f"Element {index + 1} text"
    return " ".join(str(part) for part in path)


def ideogram_prose_fields(text: str) -> dict[str, JsonString]:
    """Each prose value by its label, in document order."""
    return {prose_label(string.path): string for string in ideogram_prose_strings(text)}


def ideogram_outline(text: str) -> str:
    """The caption's prose, one labelled field per line, for a model to read."""
    return "\n".join(
        f"{label}: {string.value}" for label, string in ideogram_prose_fields(text).items()
    )


def reply_object(reply: str) -> dict | None:
    """The outermost JSON object in a model's reply, past any preamble or code fences."""
    start, end = reply.find("{"), reply.rfind("}")
    if start < 0 or end <= start:
        return None
    try:
        data = json.loads(reply[start : end + 1])
    except (ValueError, RecursionError):
        return None
    return data if isinstance(data, dict) else None


def parse_prose_fields(reply: str, labels: Collection[str]) -> dict[str, str] | None:
    """A model's edited fields, or ``None`` unless it returned exactly these fields as text."""
    data = reply_object(reply)
    if data is None or set(data) != set(labels):
        return None
    if not all(isinstance(value, str) for value in data.values()):
        return None
    return data


def with_ideogram_prose(text: str, values: Mapping[JsonPath, str]) -> str:
    """``text`` with these string values replaced in place; everything else stays as written."""
    edits = [string for string in json_strings(text) if string.path in values]
    parts: list[str] = []
    last = 0
    for string in edits:
        parts.append(text[last : string.start])
        parts.append(json.dumps(values[string.path], ensure_ascii=False))
        last = string.end
    parts.append(text[last:])
    return "".join(parts)


def map_ideogram_prose(text: str, change: Callable[[str], str]) -> str:
    """``text`` with ``change`` applied to each prose value."""
    return with_ideogram_prose(
        text, {string.path: change(string.value) for string in ideogram_prose_strings(text)}
    )
