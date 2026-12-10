"""Auto-caption's Ideogram 4 captions: every field of Ideogram's JSON prompt, for photographs.

Ideogram's JSON prompt format: https://docs.ideogram.ai/prompting/json-prompting

Only photographs are supported so far: the style is always the ``photo`` branch with ``medium``
``photograph``, and colour palettes are left out.
"""

from __future__ import annotations

import json
import textwrap
from math import gcd

from ideogram_caption import (
    DESCRIPTION_KEY,
    LAYOUT_KEY,
    STYLE_KEY,
    IdeogramCaptionError,
    dump_ideogram_caption,
    is_compact_caption,
    parse_ideogram_caption,
)

MEDIUM = "photograph"
#: The photograph branch a run writes, in Ideogram's key order.
PHOTO_STYLE_KEYS = ("aesthetics", "lighting", "photo", "medium")
#: Ideogram's key order for each style branch; ``color_palette`` is kept where a caption has one.
PHOTO_STYLE_ORDER = (*PHOTO_STYLE_KEYS, "color_palette")
ART_STYLE_ORDER = ("aesthetics", "lighting", "medium", "art_style", "color_palette")
#: Long prompts lose their last elements, so the model lists the important ones first.
MAX_ELEMENTS = 12
GRID = 1000


def build_ideogram_system_prompt(subject_prompt: str, *, from_draft: bool) -> str:
    """The folder's caption instructions shape the prose; the rest is Ideogram's format."""
    draft = (
        " Use the user provided description as **very close guidance** for "
        "high_level_description; **never** change its meaning."
        if from_draft
        else ""
    )
    return textwrap.dedent(
        f"""
        # Role
        You are an expert photo captioning assistant writing Ideogram 4 JSON captions for training text-to-image models. You decompose what is actually visible in the photograph into a description, a style, a background and boxed elements.

        # Objective
        Describe only what is clearly visible. **Never** invent subjects, text, brands or detail, and never guess at what is hidden or out of frame. Commit to the one value you see: no hedges like "various", "possibly" or "maybe", and no alternatives like "oak or walnut".{draft}

        # Caption Instructions
        These shape the wording of high_level_description and of the descriptions of the subjects they name. They never change the output format below.

        {subject_prompt}

        # Output Format
        Reply with one minified JSON object and nothing else: no code fences, no commentary. Its keys, in exactly this order:
        {{"high_level_description":"...","style_description":{{"aesthetics":"...","lighting":"...","photo":"...","medium":"photograph"}},"compositional_deconstruction":{{"background":"...","elements":[...]}}}}
        Fill every field, and add no other keys: no color_palette anywhere. The fields below are listed by priority, most important first; give the first ones the most care.

        ## 1. high_level_description
        One sentence, two at most and under 50 words, that sums up the whole photograph: the subjects, the medium and the composition. If you could say only one thing about the image, say it here. Start with the subject, never with "This image shows". Leave granular detail to the elements.

        ## 2. elements
        Every distinct subject and object, most important first, at most {MAX_ELEMENTS}:
        {{"type":"obj","bbox":[x_min,y_min,x_max,y_max],"desc":"..."}}
        {{"type":"text","bbox":[x_min,y_min,x_max,y_max],"text":"...","desc":"..."}}
        - bbox is the element's tight box on a 0-1000 grid over the image, origin top-left, x first. Leave it out only for a dense group with no clear extent, like a crowd or a field of flowers.
        - desc is 30 to 60 words and stands alone: what the element is, then its main visible attributes (for people: skin tone, hair, each garment with its colour, pose and expression). No shadows, focus, blur or other camera language.
        - One subject is one element: a person's limbs or a car's wheels belong in its desc.
        - Add a text element for each piece of legible text and copy its words exactly into text, keeping case and line breaks. Its desc names the typeface, colour and placement without repeating the words.

        ## 3. background
        The setting the elements sit in, described once: the sky, the ground or floor and its state (wet, puddles, reflections), walls, distant scenery, weather and scene-wide light. Ground, sky, horizon, distant scenery and blurred crowds are always background, never elements, and nothing in background is also an element. Furniture, vehicles, people and decor are elements.

        ## 4. style_description
        - aesthetics: the mood and look in a short phrase, like "moody, cinematic, desaturated".
        - lighting: the light's direction, quality, contrast and colour.
        - photo: the camera and capture: focal length or lens, framing, depth of field and grain, like "35mm, eye-level, shallow depth of field".
        - medium: always "photograph".
        """
    ).strip()


def build_ideogram_user_text(draft: str, aspect_ratio: str) -> str:
    """``draft`` is the caption's description so far, or empty."""
    lines = [
        f"Caption the photograph as an Ideogram JSON caption. Its aspect ratio is {aspect_ratio}; "
        "size the boxes for that frame.",
        "Follow **all** rules from the system instructions exactly.",
    ]
    if draft.strip():
        lines += ["", "User description:", draft.strip()]
    return "\n".join(lines)


def aspect_ratio(width: int, height: int) -> str:
    """``W:H``, snapped to a small denominator like the ratios images are made at."""
    if width <= 0 or height <= 0:
        return "1:1"
    divisor = gcd(width, height)
    if max(width, height) // divisor <= 16:
        return f"{width // divisor}:{height // divisor}"
    target = width / height
    best = min(range(1, 17), key=lambda q: abs(max(1, round(target * q)) / q - target))
    return f"{max(1, round(target * best))}:{best}"


def _json_object(text: str) -> dict | None:
    """The outermost object in a reply, past any preamble or fences."""
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        return None
    try:
        data = json.loads(text[start : end + 1])
    except (ValueError, RecursionError):
        return None
    return data if isinstance(data, dict) else None


def _text(value: object) -> str:
    return value.strip() if isinstance(value, str) else ""


def _filled(value: object) -> bool:
    return bool(_text(value))


def _photo_style(value: object) -> dict[str, str]:
    """The photograph branch, whatever medium the model named: only photographs are captioned."""
    style = value if isinstance(value, dict) else {}
    fields = {key: _text(style.get(key)) for key in PHOTO_STYLE_KEYS}
    return {**{key: text for key, text in fields.items() if text}, "medium": MEDIUM}


def _grid(value: object) -> int | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return max(0, min(GRID, round(value)))


def _box(value: object) -> list[int] | None:
    """The model's x-first box as Ideogram's ``[y_min, x_min, y_max, x_max]``."""
    if not isinstance(value, list) or len(value) != 4:
        return None
    x1, y1, x2, y2 = (_grid(item) for item in value)
    if x1 is None or y1 is None or x2 is None or y2 is None:
        return None
    (left, right), (top, bottom) = sorted((x1, x2)), sorted((y1, y2))
    if right <= left or bottom <= top:
        return None
    return [top, left, bottom, right]


def _element(value: object) -> dict[str, object] | None:
    if not isinstance(value, dict):
        return None
    desc = _text(value.get("desc"))
    text = value.get("text")
    is_text = value.get("type") == "text" and isinstance(text, str) and bool(text.strip())
    if not desc and not is_text:
        return None
    element: dict[str, object] = {"type": "text" if is_text else "obj"}
    if (box := _box(value.get("bbox"))) is not None:
        element["bbox"] = box
    if is_text:
        element["text"] = text
    element["desc"] = desc
    return element


def parse_ideogram_reply(text: str) -> dict[str, object] | None:
    """The model's caption in Ideogram's shape and key order.

    ``None`` without the fields Ideogram requires: a description and a background.
    """
    data = _json_object(text)
    if data is None:
        return None
    layout = data.get(LAYOUT_KEY)
    layout = layout if isinstance(layout, dict) else {}
    description, background = _text(data.get(DESCRIPTION_KEY)), _text(layout.get("background"))
    if not description or not background:
        return None
    raw_elements = layout.get("elements")
    elements = [
        element
        for element in map(_element, raw_elements if isinstance(raw_elements, list) else [])
        if element is not None
    ]
    return {
        DESCRIPTION_KEY: description,
        STYLE_KEY: _photo_style(data.get(STYLE_KEY)),
        LAYOUT_KEY: {"background": background, "elements": elements[:MAX_ELEMENTS]},
    }


def _is_art_style(style: dict) -> bool:
    """A caption written in the other branch keeps it: Ideogram reads one or the other."""
    return _filled(style.get("art_style")) and not _filled(style.get("photo"))


def _style_keys_to_fill(style: dict) -> tuple[str, ...]:
    return ("aesthetics", "lighting") if _is_art_style(style) else PHOTO_STYLE_KEYS


def needs_ideogram_fields(data: dict[str, object]) -> bool:
    """Whether a run has a field to fill besides the description: a style or layout field."""
    style = data.get(STYLE_KEY)
    style = style if isinstance(style, dict) else {}
    layout = data.get(LAYOUT_KEY)
    layout = layout if isinstance(layout, dict) else {}
    elements = layout.get("elements")
    return (
        not all(_filled(style.get(key)) for key in _style_keys_to_fill(style))
        or not _filled(layout.get("background"))
        or not (isinstance(elements, list) and elements)
    )


def _ordered(mapping: dict, order: tuple[str, ...]) -> dict:
    return {
        **{key: mapping[key] for key in order if key in mapping},
        **{key: value for key, value in mapping.items() if key not in order},
    }


def _fill_style(existing: object, generated: object) -> dict:
    style = dict(existing) if isinstance(existing, dict) else {}
    generated = generated if isinstance(generated, dict) else {}
    for key in _style_keys_to_fill(style):
        if not _filled(style.get(key)) and key in generated:
            style[key] = generated[key]
    return _ordered(style, ART_STYLE_ORDER if _is_art_style(style) else PHOTO_STYLE_ORDER)


def _fill_layout(existing: object, generated: object) -> dict:
    layout = dict(existing) if isinstance(existing, dict) else {}
    generated = generated if isinstance(generated, dict) else {}
    if not _filled(layout.get("background")):
        layout["background"] = generated.get("background", "")
    elements = layout.get("elements")
    if not (isinstance(elements, list) and elements):
        layout["elements"] = generated.get("elements", [])
    return _ordered(layout, ("background", "elements"))


def fill_ideogram_caption(
    text: str | None, generated: dict[str, object], *, keep_description: bool
) -> str:
    """``text`` as an Ideogram caption with every empty field filled from ``generated``.

    What the caption has is never replaced. With ``keep_description`` its description stays too,
    and a prose caption becomes the description.
    """
    try:
        existing = parse_ideogram_caption(text)
    except IdeogramCaptionError:
        existing = None
    existing = existing if isinstance(existing, dict) else {}
    if not keep_description:
        description = generated[DESCRIPTION_KEY]
    elif DESCRIPTION_KEY in existing:
        description = existing[DESCRIPTION_KEY]
    else:
        description = (text or "").strip()
    caption: dict[str, object] = {
        DESCRIPTION_KEY: description,
        STYLE_KEY: _fill_style(existing.get(STYLE_KEY), generated.get(STYLE_KEY)),
        LAYOUT_KEY: _fill_layout(existing.get(LAYOUT_KEY), generated.get(LAYOUT_KEY)),
    }
    for key, value in existing.items():
        caption.setdefault(key, value)
    return dump_ideogram_caption(caption, compact=bool(existing) and is_compact_caption(text))
