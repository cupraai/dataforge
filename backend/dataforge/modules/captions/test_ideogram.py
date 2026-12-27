from __future__ import annotations

import json
import unittest

from dataforge.modules.captions.ideogram import (
    IdeogramCaptionError,
    dump_ideogram_caption,
    ideogram_description,
    ideogram_outline,
    ideogram_prompt_summary,
    is_ideogram_caption,
    json_strings,
    map_ideogram_prose,
    with_ideogram_description,
    with_ideogram_prose,
    writes_ideogram,
)

# Written by hand: boxes on one line, as dump_ideogram_caption would not lay out this exact text.
HAND_WRITTEN = """{
  "high_level_description": "A red \\"open\\" sign.",
  "style_description": {"medium": "photograph", "color_palette": ["#FF0000"]},
  "compositional_deconstruction": {
    "background": "A brick wall.",
    "elements": [
      {"type": "text", "bbox": [100, 200, 300, 800], "text": "OPEN", "desc": "Red neon text."}
    ]
  }
}"""


class IdeogramPromptSummaryTests(unittest.TestCase):
    def test_names_a_prompt_by_its_description_or_edit_summary(self) -> None:
        edit = {"instruction_caption": {"high_level_instruction": " Snow on the roof. "}}
        self.assertEqual(ideogram_prompt_summary(json.dumps(edit)), "Snow on the roof.")
        self.assertEqual(ideogram_prompt_summary('{"high_level_description": "A dog."}'), "A dog.")

    def test_anything_else_is_named_by_its_own_text(self) -> None:
        for text in ("A dog.", '{"instruction_caption": {}}', '{"caption": "x"}', "{broken", "[1]"):
            with self.subTest(text=text):
                self.assertEqual(ideogram_prompt_summary(text), text)


class IdeogramDescriptionTests(unittest.TestCase):
    def test_reads_a_json_captions_description_and_prose_as_itself(self) -> None:
        self.assertEqual(ideogram_description('{"high_level_description": " A dog. "}'), "A dog.")
        self.assertEqual(ideogram_description('{"style_description": {}}'), "")
        self.assertEqual(ideogram_description('{"high_level_description": 3}'), "")
        self.assertEqual(ideogram_description(" A dog on a beach. "), "A dog on a beach.")
        self.assertEqual(ideogram_description(None), "")

    def test_broken_json_is_refused_rather_than_read_as_prose(self) -> None:
        with self.assertRaises(IdeogramCaptionError):
            ideogram_description('{"high_level_description": "A dog",')


class WithIdeogramDescriptionTests(unittest.TestCase):
    def test_a_new_caption_has_the_required_fields_with_an_empty_layout(self) -> None:
        caption = with_ideogram_description(None, " A dog on a beach. ")

        self.assertEqual(
            caption,
            json.dumps(
                {
                    "high_level_description": "A dog on a beach.",
                    "compositional_deconstruction": {"background": "", "elements": []},
                },
                indent=2,
            ),
        )

    def test_prose_is_replaced_by_the_description(self) -> None:
        caption = json.loads(with_ideogram_description("an old draft", "A dog."))

        self.assertEqual(caption["high_level_description"], "A dog.")

    def test_only_the_description_changes_and_the_key_order_is_kept(self) -> None:
        existing = json.dumps(
            {
                "high_level_description": "Old.",
                "style_description": {"medium": "photograph", "color_palette": ["#FFD700"]},
                "compositional_deconstruction": {
                    "background": "A beach.",
                    "elements": [{"type": "obj", "bbox": [1, 2, 3, 4], "desc": "A dog."}],
                },
            },
            indent=2,
        )

        caption = with_ideogram_description(existing, "New.")

        self.assertEqual(caption, existing.replace('"Old."', '"New."'))

    def test_a_missing_layout_or_layout_field_is_added_empty(self) -> None:
        for existing, layout in (
            (
                '{"style_description": {"medium": "illustration"}}',
                {"background": "", "elements": []},
            ),
            ('{"compositional_deconstruction": {}}', {"background": "", "elements": []}),
            (
                '{"compositional_deconstruction": {"background": "A wall."}}',
                {"background": "A wall.", "elements": []},
            ),
            (
                '{"compositional_deconstruction": "nonsense"}',
                {"background": "", "elements": []},
            ),
        ):
            with self.subTest(existing=existing):
                caption = json.loads(with_ideogram_description(existing, "A dog."))

                self.assertEqual(next(iter(caption)), "high_level_description")
                self.assertEqual(caption["compositional_deconstruction"], layout)

    def test_the_description_moves_first_and_the_layout_follows_the_style(self) -> None:
        caption = with_ideogram_description(
            '{"style_description": {"aesthetics": "calm"}}', "A dog."
        )

        self.assertEqual(
            list(json.loads(caption)),
            ["high_level_description", "style_description", "compositional_deconstruction"],
        )

    def test_a_one_line_caption_stays_compact_and_non_ascii_stays_readable(self) -> None:
        caption = with_ideogram_description('{"high_level_description":"Old."}', "Un café.")

        self.assertEqual(
            caption,
            '{"high_level_description":"Un café.",'
            '"compositional_deconstruction":{"background":"","elements":[]}}',
        )

    def test_a_complete_caption_keeps_its_own_layout_of_lines(self) -> None:
        caption = with_ideogram_description(HAND_WRITTEN, "A neon sign.")

        self.assertEqual(
            caption,
            HAND_WRITTEN.replace('"A red \\"open\\" sign."', '"A neon sign."'),
        )


class DetectionTests(unittest.TestCase):
    def test_a_json_object_with_a_description_is_an_ideogram_caption(self) -> None:
        self.assertTrue(is_ideogram_caption('{"high_level_description": ""}'))
        self.assertTrue(is_ideogram_caption(HAND_WRITTEN))

    def test_prose_broken_json_and_other_json_are_not(self) -> None:
        for text in (
            None,
            "A dog.",
            '{"high_level_description": "A dog",',
            '{"compositional_deconstruction": {"background": "", "elements": []}}',
            '["high_level_description"]',
        ):
            with self.subTest(text=text):
                self.assertFalse(is_ideogram_caption(text))

    def test_a_job_writes_json_when_asked_to_or_when_the_caption_already_is(self) -> None:
        self.assertTrue(writes_ideogram("ideogram", "A dog."))
        self.assertTrue(writes_ideogram("text", HAND_WRITTEN))
        self.assertFalse(writes_ideogram("text", "A dog."))
        self.assertFalse(writes_ideogram("text", '{"other": "json"}'))


class ProseTests(unittest.TestCase):
    def test_string_values_come_with_their_path_and_place(self) -> None:
        text = '{"a": ["x", {"b": "y"}], "c": 1.0, "d": "z"}'

        strings = json_strings(text)

        self.assertEqual(
            [(string.path, string.value) for string in strings],
            [(("a", 0), "x"), (("a", 1, "b"), "y"), (("d",), "z")],
        )
        self.assertEqual([text[s.start : s.end] for s in strings], ['"x"', '"y"', '"z"'])

    def test_broken_json_is_refused(self) -> None:
        with self.assertRaises(IdeogramCaptionError):
            json_strings('{"a": "x",')

    def test_prose_changes_leave_types_boxes_and_palettes_alone(self) -> None:
        caption = map_ideogram_prose(HAND_WRITTEN, str.upper)

        data = json.loads(caption)
        element = data["compositional_deconstruction"]["elements"][0]
        self.assertEqual(data["high_level_description"], 'A RED "OPEN" SIGN.')
        self.assertEqual(data["style_description"]["medium"], "PHOTOGRAPH")
        self.assertEqual(data["style_description"]["color_palette"], ["#FF0000"])
        self.assertEqual(element["type"], "text")
        self.assertEqual(element["desc"], "RED NEON TEXT.")
        self.assertIn('"bbox": [100, 200, 300, 800]', caption)

    def test_replaced_values_are_escaped_and_the_rest_is_kept(self) -> None:
        caption = with_ideogram_prose(HAND_WRITTEN, {("high_level_description",): 'Say "hi"\n'})

        self.assertEqual(json.loads(caption)["high_level_description"], 'Say "hi"\n')
        self.assertEqual(caption.split("\n")[2:], HAND_WRITTEN.split("\n")[2:])

    def test_the_outline_labels_each_prose_field(self) -> None:
        self.assertEqual(
            ideogram_outline(HAND_WRITTEN).split("\n"),
            [
                'Description: A red "open" sign.',
                "Style medium: photograph",
                "Background: A brick wall.",
                "Element 1 text: OPEN",
                "Element 1: Red neon text.",
            ],
        )


class DumpTests(unittest.TestCase):
    def test_boxes_and_palettes_stay_on_one_line(self) -> None:
        caption = dump_ideogram_caption(
            {"a": {"bbox": [1, 2, 3, 4], "elements": [{"type": "obj"}], "empty": {}}}
        )

        self.assertEqual(
            caption,
            '{\n  "a": {\n    "bbox": [1, 2, 3, 4],\n    "elements": [\n      {\n'
            '        "type": "obj"\n      }\n    ],\n    "empty": {}\n  }\n}',
        )


if __name__ == "__main__":
    unittest.main()
