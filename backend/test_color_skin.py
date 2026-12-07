from __future__ import annotations

import threading
import unittest
from unittest.mock import patch

import numpy as np

from color_skin import _detector, skin_map

SKIN = np.array([0.86, 0.64, 0.53])
BOX = (16, 16, 64, 64)


def framed(face: np.ndarray | list[float], *, eyes: bool) -> np.ndarray:
    """A grey frame with a 64 px square at ``BOX``; eyes darken the band where they sit."""
    rgb = np.full((96, 96, 3), 0.5)
    rgb[16:80, 16:80] = face
    if eyes:
        rgb[34:42, 26:42] = [0.25, 0.18, 0.15]
        rgb[34:42, 54:70] = [0.25, 0.18, 0.15]
    return rgb


class SkinMapTests(unittest.TestCase):
    def mapped(self, rgb: np.ndarray) -> np.ndarray:
        with patch("color_skin.face_boxes", return_value=[BOX]):
            return skin_map(rgb)

    def test_a_face_marks_the_skin_inside_it(self) -> None:
        skin = self.mapped(framed(SKIN, eyes=True))

        self.assertGreater(skin.sum(), 500)
        self.assertEqual(skin[:16].sum() + skin[80:].sum(), 0)

    def test_a_skin_patch_without_eyes_is_a_false_hit(self) -> None:
        self.assertFalse(self.mapped(framed(SKIN, eyes=False)).any())

    def test_a_box_that_is_not_skin_is_a_false_hit(self) -> None:
        self.assertFalse(self.mapped(framed([0.3, 0.5, 0.8], eyes=True)).any())

    def test_a_frame_without_faces_has_no_skin(self) -> None:
        self.assertFalse(skin_map(framed(SKIN, eyes=False)).any())

    def test_each_thread_gets_its_own_detector(self) -> None:
        detectors = []
        threads = [
            threading.Thread(target=lambda: detectors.append(_detector()[0])) for _ in range(2)
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()

        self.assertIsNot(detectors[0], detectors[1])


if __name__ == "__main__":
    unittest.main()
