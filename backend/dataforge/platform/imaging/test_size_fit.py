from __future__ import annotations

import unittest

from pydantic import ValidationError

from dataforge.platform.imaging.size_fit import cover_size, fitted_size
from dataforge.platform.wire import ResizeMode, SizeFit

#: Shared with the frontend's sizeFit.test.ts: both ports must land on the same sizes.
CASES: tuple[tuple[tuple[int, int], float, int, ResizeMode, bool, tuple[int, int] | None], ...] = (
    ((3840, 2160), 2.0, 32, "larger", False, (1920, 1088)),
    ((2048, 1536), 2.0, 32, "larger", False, (1664, 1248)),
    ((3840, 2160), 2.0, 8, "larger", False, (1928, 1088)),
    ((2160, 3840), 2.0, 32, "larger", False, (1088, 1920)),
    ((1920, 1080), 2.0, 32, "larger", False, (1920, 1056)),
    ((1000, 1000), 4.0, 64, "larger", False, (960, 960)),
    ((1919, 1081), 64.0, 1, "larger", False, (1919, 1081)),
    ((1919, 1081), 64.0, 1, "larger", True, (1918, 1080)),
    ((1920, 1080), 1.0, 5, "larger", True, (1370, 770)),
    ((1000, 20), 1.0, 32, "larger", False, None),
    ((1000, 1000), 2.0, 32, "larger", False, (992, 992)),
    ((1000, 1000), 2.0, 32, "smaller", False, (1440, 1440)),
    ((1000, 1000), 2.0, 32, "both", False, (1440, 1440)),
    ((3840, 2160), 2.0, 32, "smaller", False, (3840, 2144)),
    ((3840, 2160), 2.0, 32, "both", False, (1920, 1088)),
    ((1000, 20), 1.0, 32, "smaller", False, (7232, 160)),
    ((1000, 20), 1.0, 32, "both", False, (7232, 160)),
    ((1000, 1000), 1.0, 5, "smaller", True, (1020, 1020)),
)


class FittedSizeTests(unittest.TestCase):
    def test_the_shared_table(self) -> None:
        for size, megapixels, multiple, mode, even, expected in CASES:
            with self.subTest(size=size, megapixels=megapixels, multiple=multiple, mode=mode):
                fit = SizeFit(megapixels=megapixels, multiple=multiple, mode=mode)
                self.assertEqual(fitted_size(size, fit, even=even), expected)

    def test_both_aspects_land_near_the_same_budget(self) -> None:
        fit = SizeFit(megapixels=2.0, multiple=32)
        for size in ((3840, 2160), (4000, 3000), (3000, 3000), (2160, 3840)):
            with self.subTest(size=size):
                result = fitted_size(size, fit)
                assert result is not None
                self.assertAlmostEqual(result[0] * result[1] / (1024 * 1024), 2.0, delta=0.1)
                self.assertEqual((result[0] % 32, result[1] % 32), (0, 0))

    def test_never_reaches_past_the_source(self) -> None:
        fit = SizeFit(megapixels=8.0, multiple=32)
        for size in ((640, 480), (1000, 333), (33, 4000)):
            with self.subTest(size=size):
                result = fitted_size(size, fit)
                assert result is not None
                self.assertLessEqual(result[0], size[0])
                self.assertLessEqual(result[1], size[1])

    def test_only_smaller_leaves_a_larger_frame_on_its_own_grid(self) -> None:
        fit = SizeFit(megapixels=0.5, multiple=32, mode="smaller")
        for size in ((1000, 700), (2000, 333), (3840, 2160)):
            with self.subTest(size=size):
                result = fitted_size(size, fit)
                assert result is not None
                self.assertEqual(result, (size[0] // 32 * 32, size[1] // 32 * 32))

    def test_a_zero_or_negative_budget_is_refused(self) -> None:
        for megapixels in (0.0, -1.0):
            with self.subTest(megapixels=megapixels), self.assertRaises(ValidationError):
                SizeFit(megapixels=megapixels, multiple=32)


class CoverSizeTests(unittest.TestCase):
    def test_covers_the_target_without_stretching(self) -> None:
        self.assertEqual(cover_size((3840, 2160), (1920, 1088)), (1934, 1088))

    def test_an_odd_source_at_full_scale_is_never_stretched(self) -> None:
        self.assertEqual(cover_size((1921, 1081), (1920, 1056)), (1920, 1080))
