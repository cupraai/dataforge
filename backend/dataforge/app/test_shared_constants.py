from __future__ import annotations

import unittest

from dataforge.assets.constants import (
    AUDIO_EXTENSIONS,
    DISPLAY_RENDITION_EXTENSIONS,
    GALLERY_EXTENSIONS,
    GIF_EXTENSION,
    IMAGE_EXTENSIONS,
    ISOBMFF_EXTENSIONS,
    MEDIA_MIME_TYPES,
    NATIVE_IMAGE_EXTENSIONS,
    VIDEO_EXTENSIONS,
)
from dataforge.modules.editing.constants import AUDIO_EDIT_MUXERS
from dataforge.modules.timeline.constants import VIDEO_PROJECT_AUDIO_EXTENSIONS

#: SVG is vector - nothing here decodes it.
UNSUPPORTED_EXTENSIONS = {".svg"}


class MediaExtensionInvariantTests(unittest.TestCase):
    def test_the_three_axes_do_not_overlap(self) -> None:
        self.assertNotIn(GIF_EXTENSION, IMAGE_EXTENSIONS)
        self.assertNotIn(GIF_EXTENSION, VIDEO_EXTENSIONS)
        self.assertEqual(IMAGE_EXTENSIONS & VIDEO_EXTENSIONS, set())

    def test_isobmff_is_a_subset_of_video(self) -> None:
        self.assertLessEqual(ISOBMFF_EXTENSIONS, VIDEO_EXTENSIONS)

    def test_renditions_are_for_listed_images_only(self) -> None:
        self.assertLessEqual(DISPLAY_RENDITION_EXTENSIONS, IMAGE_EXTENSIONS)
        self.assertEqual(DISPLAY_RENDITION_EXTENSIONS & NATIVE_IMAGE_EXTENSIONS, set())

    def test_every_listed_audio_format_is_edited_and_placed(self) -> None:
        self.assertEqual(set(AUDIO_EDIT_MUXERS), AUDIO_EXTENSIONS)
        self.assertEqual(VIDEO_PROJECT_AUDIO_EXTENSIONS, set(AUDIO_EDIT_MUXERS))

    def test_every_media_extension_has_a_mime_type(self) -> None:
        # Otherwise `mimetypes.guess_type` asks the Windows registry and may say text/plain.
        self.assertEqual(GALLERY_EXTENSIONS - set(MEDIA_MIME_TYPES), set())

    def test_unsupported_formats_stay_out(self) -> None:
        self.assertEqual(GALLERY_EXTENSIONS & UNSUPPORTED_EXTENSIONS, set())
        self.assertEqual(set(MEDIA_MIME_TYPES) & UNSUPPORTED_EXTENSIONS, set())


class CandidateFactsParityTests(unittest.TestCase):
    def test_every_measured_fact_has_a_sidecar_field(self) -> None:
        """The sidecar splats the facts; a field on only one side is dropped in silence."""
        from dataclasses import fields

        from dataforge.modules.generation.operations.process import CandidateFacts
        from dataforge.modules.generation.wire import ComfyCandidateSidecar

        measured = {field.name for field in fields(CandidateFacts)}

        self.assertLessEqual(measured, set(ComfyCandidateSidecar.model_fields))


if __name__ == "__main__":
    unittest.main()
