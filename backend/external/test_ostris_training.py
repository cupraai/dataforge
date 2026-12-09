from __future__ import annotations

import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

import httpx

from external.ostris_training import (
    LOSS_METRIC_KEY,
    fetch_training_samples,
    list_training_samples,
    read_training_loss,
)


class ListTrainingSamplesTests(unittest.TestCase):
    def test_returns_only_the_latest_step_in_prompt_order(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            samples_folder = Path(tmp) / "sample_train_v1" / "samples"
            samples_folder.mkdir(parents=True)
            for filename in (
                "1780000000000__000000250_0.jpg",
                "1780000000000__000000250_1.jpg",
                "1780000600000__000000500_1.jpg",
                "1780000600000__000000500_0.jpg",
                "notes.txt",
            ):
                (samples_folder / filename).write_text("", encoding="utf-8")

            samples, step = list_training_samples(
                tmp,
                "sample_train_v1",
                ["a mountain lake at sunrise", "a red hatchback on a wet street"],
            )

        self.assertEqual(step, 500)
        self.assertEqual(
            [sample["name"] for sample in samples],
            ["1780000600000__000000500_0.jpg", "1780000600000__000000500_1.jpg"],
        )
        self.assertEqual(samples[0]["prompt"], "a mountain lake at sunrise")
        self.assertEqual(samples[1]["prompt"], "a red hatchback on a wet street")

    def test_uses_a_blank_prompt_when_the_job_config_is_unavailable(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            samples_folder = Path(tmp) / "sample_train_v1" / "samples"
            samples_folder.mkdir(parents=True)
            (samples_folder / "1780000600000__000000500_0.jpg").write_text("", encoding="utf-8")

            samples, _ = list_training_samples(tmp, "sample_train_v1", [])

        self.assertEqual(samples[0]["prompt"], "")

    def test_returns_nothing_before_the_first_sample(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            samples, step = list_training_samples(tmp, "sample_train_v1", [])

        self.assertEqual(samples, [])
        self.assertIsNone(step)

    def test_prefers_the_video_when_a_still_preview_shares_the_stem(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            samples_folder = Path(tmp) / "sample_train_v1" / "samples"
            samples_folder.mkdir(parents=True)
            for filename in (
                "1780000600000__000000500_0.jpg",
                "1780000600000__000000500_0.mp4",
                "1780000600000__000000500_1.jpg",
                "1780000600000__000000500_1.mp4",
            ):
                (samples_folder / filename).write_text("", encoding="utf-8")

            samples, step = list_training_samples(
                tmp,
                "sample_train_v1",
                ["a mountain lake at sunrise", "a red hatchback on a wet street"],
            )

        self.assertEqual(step, 500)
        self.assertEqual(
            [sample["name"] for sample in samples],
            ["1780000600000__000000500_0.mp4", "1780000600000__000000500_1.mp4"],
        )
        self.assertEqual(samples[0]["prompt"], "a mountain lake at sunrise")
        self.assertEqual(samples[1]["prompt"], "a red hatchback on a wet street")

    def test_keeps_a_video_sample_when_there_is_no_still(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            samples_folder = Path(tmp) / "sample_train_v1" / "samples"
            samples_folder.mkdir(parents=True)
            (samples_folder / "1780000600000__000000500_0.mp4").write_text("", encoding="utf-8")

            samples, step = list_training_samples(
                tmp,
                "sample_train_v1",
                ["a mountain lake at sunrise"],
            )

        self.assertEqual(step, 500)
        self.assertEqual(samples[0]["name"], "1780000600000__000000500_0.mp4")

    def test_ignores_a_sidecar_that_shares_the_sample_stem(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            samples_folder = Path(tmp) / "sample_train_v1" / "samples"
            samples_folder.mkdir(parents=True)
            (samples_folder / "1780000600000__000000500_0.jpg").write_text("", encoding="utf-8")
            (samples_folder / "1780000600000__000000500_0.txt").write_text("", encoding="utf-8")

            samples, _ = list_training_samples(tmp, "sample_train_v1", [])

        self.assertEqual([sample["name"] for sample in samples], ["1780000600000__000000500_0.jpg"])


class FetchTrainingSamplesTests(unittest.TestCase):
    def test_reports_the_latest_samples_at_their_step(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            samples_folder = Path(tmp) / "sample_train_v1" / "samples"
            samples_folder.mkdir(parents=True)
            (samples_folder / "1780000600000__000000500_0.jpg").write_bytes(b"")
            with (
                patch("external.ostris_training.open_ostris_client"),
                patch("external.ostris_training.fetch_ostris_training_folder", return_value=tmp),
                patch("external.ostris_training.fetch_ostris_job_by_name", return_value=None),
            ):
                response = fetch_training_samples("sample_train_v1")

        self.assertTrue(response.available)
        self.assertEqual((response.unit, response.position), ("step", 500))
        self.assertEqual(
            [sample.name for sample in response.samples], ["1780000600000__000000500_0.jpg"]
        )

    def test_is_quiet_when_ai_toolkit_is_offline(self) -> None:
        with patch(
            "external.ostris_training.open_ostris_client",
            side_effect=httpx.ConnectError("refused"),
        ):
            response = fetch_training_samples("sample_train_v1")

        self.assertFalse(response.available)
        self.assertEqual(response.samples, [])


def _write_loss_log(path: Path, rows: list[tuple[int, str, float | None]]) -> None:
    """AI-Toolkit's loss log, as toolkit/logging_aitk.py creates it."""
    with closing(sqlite3.connect(path)) as db, db:
        db.execute("CREATE TABLE steps (step INTEGER PRIMARY KEY, wall_time REAL NOT NULL)")
        db.execute(
            "CREATE TABLE metrics (step INTEGER NOT NULL, key TEXT NOT NULL, value_real REAL,"
            " value_text TEXT, PRIMARY KEY (step, key))"
        )
        db.executemany("INSERT INTO metrics (step, key, value_real) VALUES (?, ?, ?)", rows)


class ReadTrainingLossTests(unittest.TestCase):
    def test_reads_the_loss_by_step(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            log = Path(tmp) / "loss_log.db"
            _write_loss_log(
                log,
                [
                    (1, LOSS_METRIC_KEY, 0.5),
                    (1, "learning_rate", 0.0001),
                    (2, LOSS_METRIC_KEY, 0.25),
                    (3, LOSS_METRIC_KEY, None),
                ],
            )

            response = read_training_loss(log)

        self.assertTrue(response.available)
        self.assertEqual(
            [(point.step, point.loss) for point in response.points], [(1, 0.5), (2, 0.25)]
        )

    def test_averages_a_long_run(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            log = Path(tmp) / "loss_log.db"
            _write_loss_log(log, [(step, LOSS_METRIC_KEY, 0.2) for step in range(1, 5001)])

            response = read_training_loss(log)

        self.assertLess(len(response.points), 5000)
        self.assertEqual(response.points[-1].step, 5000)

    def test_a_run_without_a_log_has_no_points(self) -> None:
        for content in (None, b"not a database"):
            with self.subTest(content=content), tempfile.TemporaryDirectory() as tmp:
                log = Path(tmp) / "loss_log.db"
                if content is not None:
                    log.write_bytes(content)

                response = read_training_loss(log)

            self.assertTrue(response.available)
            self.assertEqual(response.points, [])


if __name__ == "__main__":
    unittest.main()
