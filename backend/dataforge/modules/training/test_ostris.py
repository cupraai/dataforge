from __future__ import annotations

import contextlib
import json
import sqlite3
import tempfile
import unittest
from collections.abc import Generator
from pathlib import Path
from unittest.mock import Mock, patch

import httpx

from dataforge.modules.training.ostris import (
    OstrisJobStopError,
    _get_dict,
    _ostris_job_path,
    fetch_active_ostris_jobs,
    normalize_ostris_job,
    ostris_job_speed_seconds_per_step,
    ostris_model_label,
    request_graceful_stop,
    resolve_sqlite_db_path,
    stop_ostris_job_with_checkpoint,
    wait_for_save_next_step,
)
from dataforge.modules.training.port import ExternalJobStopError, TrainerSnapshot
from dataforge.platform.settings import resolve_env_settings


def _response(payload: object) -> Mock:
    return Mock(raise_for_status=Mock(), json=Mock(return_value=payload))


@contextlib.contextmanager
def _patched_client(client: Mock) -> Generator[None]:
    with patch("dataforge.modules.training.ostris.httpx.Client") as client_cls:
        client_cls.return_value.__enter__.return_value = client
        yield


def _fetch_active_with(payload: object) -> TrainerSnapshot:
    client = Mock()
    client.get.return_value = _response(payload)
    with _patched_client(client):
        return fetch_active_ostris_jobs(settings=resolve_env_settings())


class OstrisJobSpeedTests(unittest.TestCase):
    def test_quotes_special_characters_in_job_id_paths(self) -> None:
        self.assertEqual(_ostris_job_path("run/1?x=2"), "/api/jobs/run%2F1%3Fx%3D2")

    def test_parses_seconds_per_step_from_the_speed_string(self) -> None:
        self.assertEqual(ostris_job_speed_seconds_per_step({"speed_string": "2.15 sec/iter"}), 2.15)
        self.assertEqual(ostris_job_speed_seconds_per_step({"speed_string": "3 SEC/ITER"}), 3.0)

    def test_returns_none_when_no_usable_speed_is_reported(self) -> None:
        for raw_job in (
            {},
            {"speed_string": None},
            {"speed_string": 2.15},
            {"speed_string": "1.20 it/sec"},
            {"speed_string": "0 sec/iter"},
        ):
            with self.subTest(raw_job=raw_job):
                self.assertIsNone(ostris_job_speed_seconds_per_step(raw_job))


def _sample_job_config(*, steps: int = 100, dataset_folder: str = "C:\\datasets\\photos") -> str:
    return json.dumps(
        {
            "job": "extension",
            "config": {
                "name": "sample_train",
                "process": [
                    {
                        "type": "diffusion_trainer",
                        "training_folder": "C:\\AI-Toolkit\\output",
                        "sqlite_db_path": "./aitk_db.db",
                        "datasets": [{"folder_path": dataset_folder}],
                        "train": {"steps": steps},
                        "model": {"name_or_path": "krea/Krea-2-Turbo"},
                    }
                ],
            },
        }
    )


class NormalizeOstrisJobTests(unittest.TestCase):
    def test_returns_none_for_completed_jobs(self) -> None:
        raw_job = {
            "id": "job-1",
            "name": "done_train",
            "status": "completed",
            "step": 100,
            "job_config": _sample_job_config(),
        }

        self.assertIsNone(normalize_ostris_job(raw_job))

    def test_normalizes_running_training_job(self) -> None:
        raw_job = {
            "id": "job-2",
            "name": "active_train",
            "status": "running",
            "step": 42,
            "total_steps": None,
            "info": "Training",
            "speed_string": "2.15 sec/iter",
            "job_type": "train",
            "created_at": "2026-01-01T00:00:00.000Z",
            "save_now": True,
            "stop": False,
            "job_config": _sample_job_config(steps=500, dataset_folder="C:\\datasets\\landscapes"),
        }

        normalized = normalize_ostris_job(raw_job)

        assert normalized is not None
        self.assertEqual(normalized.provider, "ai_toolkit")
        self.assertEqual(normalized.id, "job-2")
        self.assertEqual(normalized.name, "active_train")
        self.assertEqual(normalized.step, 42)
        self.assertEqual(normalized.total_steps, 500)
        self.assertEqual(normalized.dataset_folder, "C:\\datasets\\landscapes")
        self.assertEqual(normalized.dataset_folder_name, "landscapes")
        self.assertEqual(normalized.model, "Krea 2 Turbo")
        self.assertEqual(normalized.seconds_per_step, 2.15)
        self.assertEqual(normalized.status, "saving")
        self.assertTrue(normalized.stop_saves_checkpoint)

    def test_states_a_save_or_stop_in_progress_as_the_status(self) -> None:
        cases = [
            ({"status": "running"}, "running", True),
            ({"status": "running", "save_now": 1}, "saving", True),
            ({"status": "running", "info": "Saving model"}, "saving", True),
            ({"status": "running", "stop": 1}, "stopping", True),
            ({"status": "stopping"}, "stopping", False),
            ({"status": "queued"}, "queued", False),
        ]
        for fields, expected, saves_checkpoint in cases:
            with self.subTest(fields=fields):
                raw_job = {"id": "job-3", "name": "a_train", "job_config": _sample_job_config()}
                normalized = normalize_ostris_job({**raw_job, **fields})
                assert normalized is not None
                self.assertEqual(normalized.status, expected)
                self.assertEqual(normalized.stop_saves_checkpoint, saves_checkpoint)


class OstrisModelLabelTests(unittest.TestCase):
    def test_names_known_models_as_ai_toolkit_does(self) -> None:
        cases = {
            "ai-toolkit/Wan2.2-I2V-A14B-Diffusers-bf16": "Wan 2.2 I2V",
            "krea/Krea-2-Turbo": "Krea 2 Turbo",
            "black-forest-labs/FLUX.2-dev": "FLUX.2",
            "Lightricks/LTX-2.3/ltx-2.3-22b-dev.safetensors": "LTX 2.3",
        }
        for model, label in cases.items():
            with self.subTest(model=model):
                self.assertEqual(ostris_model_label(model), label)

    def test_falls_back_to_the_raw_model_path(self) -> None:
        self.assertEqual(ostris_model_label("custom/vendor-model"), "custom/vendor-model")
        self.assertIsNone(ostris_model_label(None))

    def test_names_a_single_file_model_after_its_file(self) -> None:
        cases = {
            "C:\\models\\checkpoints\\flux-dev-fp8.safetensors": "flux-dev-fp8",
            "/home/models/my-lora.safetensors": "my-lora",
            "local-checkpoint.safetensors": "local-checkpoint",
        }
        for model, label in cases.items():
            with self.subTest(model=model):
                self.assertEqual(ostris_model_label(model), label)


class ResolveSqliteDbPathTests(unittest.TestCase):
    def test_resolves_relative_db_path_from_training_folder(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            toolkit_root = Path(temp_dir)
            output_dir = toolkit_root / "output"
            output_dir.mkdir()
            db_path = toolkit_root / "aitk_db.db"
            db_path.write_text("", encoding="utf-8")

            raw_job = {
                "job_config": json.dumps(
                    {
                        "config": {
                            "process": [
                                {
                                    "training_folder": str(output_dir),
                                    "sqlite_db_path": "./aitk_db.db",
                                }
                            ]
                        }
                    }
                )
            }

            resolved = resolve_sqlite_db_path(raw_job)

            self.assertEqual(resolved, db_path.resolve())


class FetchActiveOstrisJobsTests(unittest.TestCase):
    def test_returns_empty_list_when_ostris_is_unreachable(self) -> None:
        client = Mock()
        client.get.side_effect = httpx.TimeoutException("timed out")
        with _patched_client(client):
            snapshot = fetch_active_ostris_jobs(settings=resolve_env_settings())

        self.assertEqual(snapshot.jobs, [])
        self.assertFalse(snapshot.available)

    def test_returns_only_running_jobs(self) -> None:
        snapshot = _fetch_active_with(
            {
                "jobs": [
                    {
                        "id": "done",
                        "name": "done_train",
                        "status": "completed",
                        "step": 100,
                        "job_config": _sample_job_config(),
                    },
                    {
                        "id": "active",
                        "name": "active_train",
                        "status": "running",
                        "step": 10,
                        "job_config": _sample_job_config(steps=100),
                    },
                ]
            }
        )

        self.assertTrue(snapshot.available)
        self.assertEqual([job.id for job in snapshot.jobs], ["active"])

    def test_orders_jobs_by_the_ostris_queue_not_created_at(self) -> None:
        # Newest-first; the queue runs the lowest queue_position next.
        snapshot = _fetch_active_with(
            {
                "jobs": [
                    _queued_job("newest", "queued", 3000, "2026-01-03T00:00:00.000Z"),
                    _queued_job("running", "running", 1000, "2026-01-01T00:00:00.000Z"),
                    _queued_job("next", "queued", 2000, "2026-01-02T00:00:00.000Z"),
                ]
            }
        )

        self.assertEqual([job.id for job in snapshot.jobs], ["running", "next", "newest"])

    def test_keeps_the_running_job_ahead_of_queued_jobs_even_when_reordered(self) -> None:
        snapshot = _fetch_active_with(
            {
                "jobs": [
                    _queued_job("bumped", "queued", 500),
                    _queued_job("running", "running", 1000),
                    _queued_job("stopping", "stopping", 2000),
                ]
            }
        )

        self.assertEqual([job.id for job in snapshot.jobs], ["running", "stopping", "bumped"])


def _queued_job(
    job_id: str, status: str, queue_position: int, created_at: str | None = None
) -> dict[str, object]:
    return {
        "id": job_id,
        "name": f"{job_id}_train",
        "status": status,
        "step": 0,
        "queue_position": queue_position,
        "created_at": created_at,
        "job_config": _sample_job_config(),
    }


class StopOstrisJobTests(unittest.TestCase):
    def test_wait_for_save_next_step_waits_until_checkpoint_save_finishes(self) -> None:
        client = Mock()
        client.get.side_effect = [
            _response({"id": "job-1", "save_now": True, "info": "Training"}),
            _response({"id": "job-1", "save_now": False, "info": "Saving model"}),
            _response({"id": "job-1", "save_now": False, "info": "Training"}),
        ]

        job = wait_for_save_next_step(client, "job-1", poll_interval_seconds=0, max_wait_seconds=1)

        self.assertFalse(job["save_now"])
        self.assertEqual(job["info"], "Training")
        self.assertEqual(client.get.call_count, 3)

    def test_request_graceful_stop_sets_stop_flag(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            db_path = Path(temp_dir) / "aitk_db.db"
            with contextlib.closing(sqlite3.connect(db_path)) as conn:
                conn.execute(
                    "CREATE TABLE Job (id TEXT PRIMARY KEY, stop BOOLEAN NOT NULL, info TEXT NOT NULL)"
                )
                conn.execute("INSERT INTO Job (id, stop, info) VALUES ('job-1', 0, 'Training')")
                conn.commit()

            request_graceful_stop(db_path, "job-1")

            with contextlib.closing(sqlite3.connect(db_path)) as conn:
                row = conn.execute("SELECT stop, info FROM Job WHERE id = 'job-1'").fetchone()

        self.assertEqual(row, (1, "Stopping job..."))

    def test_stop_ostris_job_with_checkpoint_waits_for_save_before_stop(self) -> None:
        running_job = {"id": "job-1", "status": "running", "save_now": False, "info": "Training"}
        db_path = Path("C:/AI-Toolkit/aitk_db.db")
        client = Mock()
        client.get.side_effect = [
            _response(running_job),
            _response(running_job),
            _response(running_job),
            _response({**running_job, "status": "stopped"}),
        ]

        with (
            _patched_client(client),
            patch("dataforge.modules.training.ostris.resolve_sqlite_db_path", return_value=db_path),
            patch("dataforge.modules.training.ostris.request_graceful_stop") as stop_mock,
        ):
            result = stop_ostris_job_with_checkpoint("job-1", settings=resolve_env_settings())

        self.assertEqual(result["status"], "stopped")
        requested = [str(call.args[0]) for call in client.get.call_args_list if call.args]
        self.assertEqual(sum(url.endswith("/save_now") for url in requested), 1)
        stop_mock.assert_called_once_with(db_path, "job-1")

    def test_stop_does_not_wait_again_for_a_save_that_finished_before_the_first_poll(self) -> None:
        pending = {"id": "job-1", "status": "running", "save_now": True}
        saved = {"id": "job-1", "status": "running", "save_now": False, "info": "Training"}
        client = Mock()
        client.get.side_effect = [
            _response(pending),
            _response(saved),
            _response({**saved, "status": "stopped"}),
        ]

        with (
            _patched_client(client),
            patch(
                "dataforge.modules.training.ostris.time.sleep",
                side_effect=AssertionError("kept waiting"),
            ),
            patch(
                "dataforge.modules.training.ostris.resolve_sqlite_db_path",
                return_value=Path("aitk_db.db"),
            ),
            patch("dataforge.modules.training.ostris.request_graceful_stop"),
        ):
            result = stop_ostris_job_with_checkpoint("job-1", settings=resolve_env_settings())

        self.assertEqual(result["status"], "stopped")

    def test_stop_ostris_job_with_checkpoint_rejects_finished_jobs(self) -> None:
        client = Mock()
        client.get.return_value = _response({"id": "job-1", "status": "stopped"})

        with _patched_client(client), self.assertRaises(ExternalJobStopError):
            stop_ostris_job_with_checkpoint("job-1", settings=resolve_env_settings())

    def test_stop_drops_a_queued_job_without_asking_for_a_checkpoint(self) -> None:
        client = Mock()
        client.get.side_effect = [
            _response({"id": "job-1", "status": "queued"}),
            _response({"id": "job-1"}),
            _response({"id": "job-1", "status": "stopped"}),
        ]

        with _patched_client(client):
            result = stop_ostris_job_with_checkpoint("job-1", settings=resolve_env_settings())

        self.assertEqual(result["status"], "stopped")
        requested = [str(call.args[0]) for call in client.get.call_args_list if call.args]
        self.assertTrue(any(url.endswith("/mark_stopped") for url in requested))
        self.assertFalse(any(url.endswith("/save_now") for url in requested))

    def test_resolve_sqlite_db_path_rejects_unc_and_outside_paths(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            training = root / "output"
            training.mkdir()
            inside_db = root / "aitk_db.db"
            inside_db.write_bytes(b"")
            outside = root.parent / "other_ostris_test.db"
            outside.write_bytes(b"")
            try:

                def job_with_db(db_path: str) -> dict[str, str]:
                    return {
                        "job_config": json.dumps(
                            {
                                "config": {
                                    "process": [
                                        {
                                            "training_folder": str(training),
                                            "sqlite_db_path": db_path,
                                        }
                                    ]
                                }
                            }
                        )
                    }

                self.assertIsNone(resolve_sqlite_db_path(job_with_db(r"\\server\share\aitk.db")))
                self.assertIsNone(resolve_sqlite_db_path(job_with_db(str(outside))))
                self.assertIsNone(resolve_sqlite_db_path(job_with_db("../escape.db")))
                self.assertEqual(
                    resolve_sqlite_db_path(job_with_db("./aitk_db.db")), inside_db.resolve()
                )
            finally:
                outside.unlink(missing_ok=True)

    def test_wait_for_save_fails_fast_on_terminal_status(self) -> None:
        response = Mock()
        response.content = b'{"status":"error","info":"boom"}'
        response.json.return_value = {"status": "error", "info": "boom"}
        client = Mock()
        client.get.return_value = response

        with self.assertRaises(OstrisJobStopError):
            wait_for_save_next_step(client, "job-1", poll_interval_seconds=0, max_wait_seconds=5)

    def test_job_path_quotes_traversal_and_get_dict_bounds_response_size(self) -> None:
        self.assertEqual(_ostris_job_path("../other?x=1"), "/api/jobs/..%2Fother%3Fx%3D1")

        oversized = Mock()
        oversized.content = b"{" + b" " * (8 * 1024 * 1024 + 5) + b"}"
        client = Mock()
        client.get.return_value = oversized
        with self.assertRaisesRegex(ValueError, "oversized"):
            _get_dict(client, "/api/jobs")
