from __future__ import annotations

import os
import unittest
from pathlib import Path
from unittest.mock import patch

from data_dir import DATA_DIR_ENV, data_dir, data_path

BACKEND = Path(__file__).resolve().parent


class DataDirTests(unittest.TestCase):
    def test_defaults_to_the_backend_data_folder(self) -> None:
        with patch.dict(os.environ, {}, clear=True):
            self.assertEqual(data_dir(), BACKEND / "data")
            self.assertEqual(data_path("app.db", "DATAFORGE_DB_PATH"), BACKEND / "data" / "app.db")

    def test_one_variable_moves_every_item(self) -> None:
        with patch.dict(os.environ, {DATA_DIR_ENV: "elsewhere"}, clear=True):
            self.assertEqual(
                data_path("thumbnails", "DATAFORGE_THUMBNAIL_CACHE"), Path("elsewhere/thumbnails")
            )

    def test_an_item_variable_wins_for_that_item_only(self) -> None:
        overrides = {DATA_DIR_ENV: "elsewhere", "DATAFORGE_DB_PATH": "jobs.db"}
        with patch.dict(os.environ, overrides, clear=True):
            self.assertEqual(data_path("app.db", "DATAFORGE_DB_PATH"), Path("jobs.db"))
            self.assertEqual(
                data_path("thumbnails", "DATAFORGE_THUMBNAIL_CACHE"), Path("elsewhere/thumbnails")
            )


if __name__ == "__main__":
    unittest.main()
