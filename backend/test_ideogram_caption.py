from __future__ import annotations

import json
import unittest

from ideogram_caption import (
    IdeogramCaptionError,
    ideogram_description,
    with_ideogram_description,
)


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


if __name__ == "__main__":
    unittest.main()
