from __future__ import annotations

import subprocess
import sys
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

from dataforge.modules.editing.color.skin import _detector, skin_map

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
        with patch("dataforge.modules.editing.color.skin.face_boxes", return_value=[BOX]):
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

    def test_worker_thread_detection_disables_opencl_and_exits_cleanly(self) -> None:
        backend_dir = Path(__file__).resolve().parents[4]
        script = "\n".join(
            [
                "import threading, cv2, numpy as np",
                "from dataforge.modules.editing.color.skin import skin_map",
                "seen = []",
                "def run():",
                "    skin_map(np.full((64, 64, 3), 0.5))",
                "    seen.append(cv2.ocl.useOpenCL())",
                "t = threading.Thread(target=run, daemon=True)",
                "t.start()",
                "t.join()",
                "assert seen == [False], f'Expected OpenCL disabled on worker thread, got {seen}'",
            ]
        )
        completed = subprocess.run(
            [sys.executable, "-c", script],
            cwd=backend_dir,
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
        self.assertEqual(completed.returncode, 0, completed.stderr)


if __name__ == "__main__":
    unittest.main()
