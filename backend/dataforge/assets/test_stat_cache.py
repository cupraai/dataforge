from __future__ import annotations

import unittest
from pathlib import Path
from unittest.mock import patch

from dataforge.assets import stat_cache


class StatCacheBucketTests(unittest.TestCase):
    def setUp(self) -> None:
        stat_cache.clear_caption_cache_for_tests()

    def tearDown(self) -> None:
        stat_cache.clear_caption_cache_for_tests()

    def test_captions_findings_and_sizes_map_to_separate_buckets(self) -> None:
        self.assertEqual(stat_cache.cache_bucket_for("caption"), "captions")
        for namespace in ("issue", "duplicate", "quality", "candidate"):
            with self.subTest(namespace=namespace):
                self.assertEqual(stat_cache.cache_bucket_for(namespace), "findings")
        for namespace in ("media-info", "resize-source", "safetensors-header"):
            with self.subTest(namespace=namespace):
                self.assertEqual(stat_cache.cache_bucket_for(namespace), "sizes")

    def test_overflowing_captions_never_evicts_sizes_or_findings(self) -> None:
        small_limits = {"captions": 3, "findings": 3, "sizes": 3}
        with patch.dict(stat_cache.BUCKET_LIMITS, small_limits, clear=False):
            size_loads = 0
            finding_loads = 0

            def load_size() -> tuple[int, int]:
                nonlocal size_loads
                size_loads += 1
                return (640, 480)

            def load_finding() -> list[str]:
                nonlocal finding_loads
                finding_loads += 1
                return ["low_resolution"]

            media = Path("/dataset/photo_0.png")
            stat_cache.cached_by_stat("media-info", media, 1, 100, load_size, lambda: (0, 0))
            stat_cache.cached_by_stat("quality", media, 1, 100, load_finding, list)

            for index in range(10):
                caption_path = Path(f"/dataset/photo_{index}.txt")
                stat_cache.cached_by_stat(
                    "caption", caption_path, index, 10, lambda i=index: f"cap-{i}", lambda: ""
                )

            self.assertEqual(stat_cache.cache_bucket_size("captions"), 3)
            self.assertEqual(stat_cache.cache_bucket_size("sizes"), 1)
            self.assertEqual(stat_cache.cache_bucket_size("findings"), 1)

            # Both size and finding entries remain warm despite caption churn.
            self.assertEqual(
                stat_cache.cached_by_stat("media-info", media, 1, 100, load_size, lambda: (0, 0)),
                (640, 480),
            )
            self.assertEqual(
                stat_cache.cached_by_stat("quality", media, 1, 100, load_finding, list),
                ["low_resolution"],
            )
            self.assertEqual(size_loads, 1)
            self.assertEqual(finding_loads, 1)


if __name__ == "__main__":
    unittest.main()
