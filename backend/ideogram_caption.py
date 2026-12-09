"""Ideogram JSON captions, which the caption jobs fill through ``high_level_description``.

Ideogram 4.0, 4.5 and 4.6 read one JSON prompt format:
https://docs.ideogram.ai/prompting/json-prompting
"""

import json

DESCRIPTION_KEY = "high_level_description"
LAYOUT_KEY = "compositional_deconstruction"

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


def ideogram_description(text: str | None) -> str:
    """What a job reads as the caption: a JSON caption's description, else the text itself."""
    data = parse_ideogram_caption(text)
    if data is None:
        return (text or "").strip()
    description = data.get(DESCRIPTION_KEY)
    return description.strip() if isinstance(description, str) else ""


def with_ideogram_description(text: str | None, description: str) -> str:
    """``text`` as a JSON caption with this description: other keys are kept, prose is replaced.

    Ideogram reads JSON that lacks the layout as plain text, so a missing one is added empty.
    """
    data = parse_ideogram_caption(text) or {}
    caption = {
        DESCRIPTION_KEY: description.strip(),
        **{key: value for key, value in data.items() if key != DESCRIPTION_KEY},
    }
    layout = caption.get(LAYOUT_KEY)
    caption[LAYOUT_KEY] = {
        "background": "",
        "elements": [],
        **(layout if isinstance(layout, dict) else {}),
    }

    # A caption kept on one line stays compact, the form trainers feed the model.
    if data and "\n" not in (text or "").strip():
        return json.dumps(caption, ensure_ascii=False, separators=(",", ":"))
    return json.dumps(caption, ensure_ascii=False, indent=2)
