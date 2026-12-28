from __future__ import annotations

import unittest

from dataforge.platform.time_format import EPOCH_ISO, format_iso_timestamp, optional_iso_timestamp


class TimeFormatTests(unittest.TestCase):
    def test_formats_valid_unix_timestamps_in_utc(self) -> None:
        self.assertEqual(format_iso_timestamp(0.0), EPOCH_ISO)
        self.assertEqual(optional_iso_timestamp(0.0), EPOCH_ISO)
        self.assertEqual(format_iso_timestamp(1_700_000_000.0), "2023-11-14T22:13:20+00:00")

    def test_handles_none_non_finite_and_out_of_range_timestamps(self) -> None:
        self.assertIsNone(optional_iso_timestamp(None))
        for bad in (-1e12, -1e16, 1e18, float("inf"), float("-inf"), float("nan")):
            with self.subTest(timestamp=bad):
                self.assertEqual(format_iso_timestamp(bad), EPOCH_ISO)
                self.assertIsNone(optional_iso_timestamp(bad))


if __name__ == "__main__":
    unittest.main()
