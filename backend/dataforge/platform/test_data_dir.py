from __future__ import annotations

import os
import unittest
from pathlib import Path
from unittest.mock import patch

from dataforge.platform import env_file
from dataforge.platform.comfy.settings import DEFAULT_WORKFLOWS_DIR, FILL_TEMPLATES_DIR
from dataforge.platform.data_dir import BACKEND_ROOT, DATA_DIR_ENV, REPO_ROOT, data_dir, data_path
from dataforge.platform.ffmpeg.binary import SETUP_FFMPEG_DIR

BACKEND = Path(__file__).resolve().parents[2]
REPO = BACKEND.parent


class DataDirTests(unittest.TestCase):
    def test_defaults_to_the_backend_data_folder(self) -> None:
        self.assertEqual(BACKEND_ROOT, BACKEND)
        self.assertEqual(REPO_ROOT, REPO)
        with patch.dict(os.environ, {}, clear=True):
            self.assertEqual(data_dir(), BACKEND / "data")
            self.assertEqual(data_path("app.db", "DATAFORGE_DB_PATH"), BACKEND / "data" / "app.db")

    def test_platform_root_paths_anchor_to_repo_and_backend(self) -> None:
        self.assertEqual(env_file._ENV_CANDIDATES, (REPO / ".env", BACKEND / ".env"))
        self.assertEqual(SETUP_FFMPEG_DIR, REPO / ".ffmpeg" / "bin")
        self.assertEqual(DEFAULT_WORKFLOWS_DIR, REPO / "comfy_workflows")
        self.assertEqual(FILL_TEMPLATES_DIR, REPO / "comfy_fill_templates")
        self.assertTrue(DEFAULT_WORKFLOWS_DIR.is_dir())
        self.assertTrue(FILL_TEMPLATES_DIR.is_dir())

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
