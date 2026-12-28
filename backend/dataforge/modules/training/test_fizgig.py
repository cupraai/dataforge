from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from typing import Any
from unittest.mock import patch

from dataforge.modules.training._test_fizgig import FakeFizgig, serving
from dataforge.modules.training.fizgig import (
    GONE_MESSAGE,
    SAVE_MISSED_MESSAGE,
    FizgigTrainer,
    _sample_inside_dir,
    latest_samples,
    seconds_per_step,
)
from dataforge.modules.training.port import ExternalJobStopError
from testing_fixtures import get_test_context

TRAINER = FizgigTrainer(settings=get_test_context().settings)


def _run(**fields: Any) -> dict[str, Any]:
    """A training run as Fizgig's /api/run describes it."""
    return {
        "state": "running",
        "running": True,
        "stage": "Training",
        "lora": "sample_train_v1",
        "output_dir": "C:\\outputs",
        "family": "krea2",
        "image_folder": "C:\\datasets\\photos",
        "history_id": "0123456789ab",
        "progress": {
            "epoch": 2,
            "total_epochs": 10,
            "step": 120,
            "total_steps": 600,
            "speed": "1.50 s/it",
            "loss": "0.1234",
            "eta": "02:00",
            "note": "",
        },
        "web_queue": {"items": [], "held": False, "reason": ""},
        **fields,
    }


def _queue(*items: dict[str, Any], held: bool = False, reason: str = "") -> dict[str, Any]:
    return {"items": list(items), "held": held, "reason": reason}


def _queued(item_id: str, lora: str, **fields: Any) -> dict[str, Any]:
    return {
        "id": item_id,
        "family": "krea2",
        "lora": lora,
        "image_folder": "C:\\datasets\\next",
        "output_dir": "C:\\outputs",
        "kind": None,
        **fields,
    }


class SpeedTests(unittest.TestCase):
    def test_reads_every_rate_the_trainers_print(self) -> None:
        cases = {
            "1.50 s/it": 1.5,
            "1.50s/it": 1.5,
            "4.00 it/s": 0.25,
            "12.5 s/step": 12.5,
        }
        for speed, expected in cases.items():
            with self.subTest(speed=speed):
                self.assertEqual(seconds_per_step(speed), expected)

    def test_ignores_what_is_not_a_rate(self) -> None:
        for speed in ("", "fast", None, 1.5, "0 s/it"):
            with self.subTest(speed=speed):
                self.assertIsNone(seconds_per_step(speed))


class FetchActiveJobsTests(unittest.TestCase):
    def test_describes_the_training_run_in_dataforge_terms(self) -> None:
        with serving(FakeFizgig(_run())):
            snapshot = TRAINER.fetch_active_jobs()

        self.assertTrue(snapshot.available)
        [job] = snapshot.jobs
        self.assertEqual(job.provider, "fizgig")
        self.assertEqual(job.id, "run:0123456789ab")
        self.assertEqual(job.name, "sample_train_v1")
        self.assertEqual(job.status, "running")
        self.assertEqual((job.step, job.total_steps), (120, 600))
        self.assertEqual((job.epoch, job.total_epochs), (2, 10))
        self.assertEqual(job.loss, 0.1234)
        self.assertEqual(job.seconds_per_step, 1.5)
        self.assertEqual(job.info, "Training")
        self.assertEqual(job.model, "Krea 2")
        self.assertEqual(job.dataset_folder_name, "photos")
        self.assertTrue(job.stop_saves_checkpoint)

    def test_maps_the_runs_state_not_its_flickering_process_flag(self) -> None:
        cases = [
            ({"state": "starting", "running": False, "stage": ""}, "running"),
            # Between two stages the old process has ended before the next one starts.
            ({"state": "running", "running": False}, "running"),
            ({"state": "paused", "running": False}, "paused"),
        ]
        for fields, status in cases:
            with self.subTest(fields=fields), serving(FakeFizgig(_run(**fields))):
                [job] = TRAINER.fetch_active_jobs().jobs
                self.assertEqual(job.status, status)

    def test_lists_no_run_once_it_is_over(self) -> None:
        for state in ("idle", "stopped", "failed", "completed", "moved"):
            with self.subTest(state=state), serving(FakeFizgig(_run(state=state))):
                self.assertEqual(TRAINER.fetch_active_jobs().jobs, [])

    def test_only_a_run_that_is_training_can_save_on_stop(self) -> None:
        cases = [
            ({"stage": "Cache Preparation"}, False),
            ({"family": "minimax_refmod"}, False),
            ({"values": {"FAMILY_KIND": "Fine-tune the whole model"}}, False),
            ({"values": {"FAMILY_KIND": "finetune"}}, False),
            ({"values": {"FAMILY_KIND": "LoKR"}}, True),
            ({"family": "family_added_later"}, True),
            ({"state": "paused", "stage": ""}, True),
        ]
        for fields, saves in cases:
            with self.subTest(fields=fields), serving(FakeFizgig(_run(**fields))):
                [job] = TRAINER.fetch_active_jobs().jobs
                self.assertEqual(job.stop_saves_checkpoint, saves)

    def test_shows_the_caching_count_while_caching(self) -> None:
        run = _run(stage="Cache Preparation")
        run["progress"] = {"step": 0, "total_steps": 0, "note": "Caching latents: 40 of 120"}
        with serving(FakeFizgig(run)):
            [job] = TRAINER.fetch_active_jobs().jobs

        self.assertEqual(job.info, "Caching latents: 40 of 120")
        self.assertIsNone(job.total_steps)

    def test_tolerates_progress_it_cannot_read(self) -> None:
        run = _run()
        run["progress"] = {
            "step": "?",
            "total_steps": None,
            "loss": "nan?",
            "speed": "",
            "epoch": True,
        }
        with serving(FakeFizgig(run)):
            [job] = TRAINER.fetch_active_jobs().jobs

        self.assertEqual(job.step, 0)
        self.assertIsNone(job.total_steps)
        self.assertIsNone(job.loss)
        self.assertIsNone(job.seconds_per_step)
        self.assertIsNone(job.epoch)

    def test_a_run_restored_after_a_restart_is_named_by_its_lora(self) -> None:
        run = _run(state="paused")
        del run["history_id"]
        with serving(FakeFizgig(run)):
            [job] = TRAINER.fetch_active_jobs().jobs

        self.assertEqual(job.id, "run:sample_train_v1")

    def test_lists_queued_training_runs_after_the_current_one(self) -> None:
        queue = _queue(
            _queued("q1", "next_train"),
            _queued("q2", "folder captions", kind="captions", family=""),
            _queued("q3", "later_train"),
            held=True,
            reason="The last run is paused.",
        )
        with serving(FakeFizgig(_run(web_queue=queue))):
            jobs = TRAINER.fetch_active_jobs().jobs

        self.assertEqual(
            [(job.id, job.status) for job in jobs],
            [("run:0123456789ab", "running"), ("queue:q1", "queued"), ("queue:q3", "queued")],
        )
        self.assertEqual(jobs[1].info, "The last run is paused.")
        self.assertFalse(jobs[1].stop_saves_checkpoint)

    def test_an_idle_fizgig_is_available_without_reading_its_models(self) -> None:
        fake = FakeFizgig()
        with serving(fake):
            snapshot = TRAINER.fetch_active_jobs()

        self.assertTrue(snapshot.available)
        self.assertNotIn(("GET", "/api/schema"), fake.api_requests)

    def test_reads_the_model_names_once_per_fizgig_start(self) -> None:
        fake = FakeFizgig(_run())
        with serving(fake):
            TRAINER.fetch_active_jobs()
            TRAINER.fetch_active_jobs()

        self.assertEqual(fake.api_requests.count(("GET", "/api/schema")), 1)

    def test_an_unreachable_fizgig_is_unavailable(self) -> None:
        fake = FakeFizgig(_run())
        fake.running = False
        with serving(fake):
            snapshot = TRAINER.fetch_active_jobs()

        self.assertFalse(snapshot.available)
        self.assertEqual(snapshot.jobs, [])


class TrainingRun:
    """Moves a Fizgig run one step per poll, saving when asked as its trainer does."""

    def __init__(self, output_dir: Path, *, saves: bool = True) -> None:
        self.output_dir = output_dir
        self.saves = saves

    def __call__(self, fake: FakeFizgig) -> None:
        if fake.run["state"] != "running":
            return
        progress = fake.run["progress"]
        progress["step"] += 1
        if fake.save_requested and self.saves:
            # The trainer saves after the step it was asked during, then moves on.
            name = f"{fake.run['lora']}-step{progress['step']:07d}.safetensors"
            (self.output_dir / name).write_bytes(b"")
            fake.save_requested = False


@patch("dataforge.modules.training.fizgig.STOP_POLL_INTERVAL_SECONDS", 0)
class StopJobTests(unittest.TestCase):
    def setUp(self) -> None:
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.output_dir = Path(temp.name)

    def _training(self, **fields: Any) -> FakeFizgig:
        return FakeFizgig(_run(output_dir=str(self.output_dir), **fields))

    def test_saves_a_checkpoint_before_stopping_a_training_run(self) -> None:
        fake = self._training()
        fake.on_run_read = TrainingRun(self.output_dir)
        with serving(fake):
            response = TRAINER.stop_job("run:0123456789ab")

        self.assertEqual(response.message, "Checkpoint saved and job stopped.")
        self.assertEqual(fake.posted_paths, ["/api/run/now", "/api/stop"])
        self.assertTrue(any(self.output_dir.glob("sample_train_v1-step*.safetensors")))

    def test_never_stops_a_run_that_did_not_save(self) -> None:
        fake = self._training()
        fake.on_run_read = TrainingRun(self.output_dir, saves=False)
        with serving(fake), self.assertRaises(ExternalJobStopError) as raised:
            TRAINER.stop_job("run:0123456789ab")

        self.assertEqual(str(raised.exception), SAVE_MISSED_MESSAGE)
        self.assertNotIn("/api/stop", fake.posted_paths)

    def test_passes_on_fizgigs_refusal_to_save_and_keeps_training(self) -> None:
        fake = self._training()
        fake.save_refusal = "A fine-tune saves and previews at whole rotations only."
        with serving(fake), self.assertRaises(ExternalJobStopError) as raised:
            TRAINER.stop_job("run:0123456789ab")

        self.assertEqual(str(raised.exception), fake.save_refusal)
        self.assertNotIn("/api/stop", fake.posted_paths)

    def test_stops_without_saving_where_there_is_nothing_to_save(self) -> None:
        cases = [
            {"stage": "Cache Preparation"},
            {"family": "minimax_refmod"},
            {"values": {"FAMILY_KIND": "Fine-tune the whole model"}},
            {"state": "paused", "stage": ""},
        ]
        for fields in cases:
            with self.subTest(fields=fields):
                fake = self._training(**fields)
                with serving(fake):
                    response = TRAINER.stop_job("run:0123456789ab")

                self.assertEqual(response.message, "Job stopped.")
                self.assertEqual(fake.posted_paths, ["/api/stop"])

    def test_takes_a_queued_run_off_the_queue(self) -> None:
        fake = self._training(web_queue=_queue(_queued("q1", "next_train")))
        with serving(fake):
            response = TRAINER.stop_job("queue:q1")

        self.assertEqual(response.message, "Removed from the Fizgig queue.")
        self.assertEqual(fake.posts, [("/api/queue/remove", {"id": "q1"})])

    def test_never_stops_a_run_other_than_the_one_asked_for(self) -> None:
        for job_id in ("run:fedcba987654", "queue:q9"):
            with self.subTest(job_id=job_id):
                fake = self._training()
                with serving(fake), self.assertRaises(ExternalJobStopError) as raised:
                    TRAINER.stop_job(job_id)

                self.assertEqual(str(raised.exception), GONE_MESSAGE)
                self.assertEqual(fake.posts, [])

    def test_does_not_stop_the_next_run_when_the_saving_one_ends_by_itself(self) -> None:
        fake = self._training()

        def next_run_starts(fake: FakeFizgig) -> None:
            if fake.save_requested:
                fake.run.update(history_id="fedcba987654", lora="next_train")

        fake.on_run_read = next_run_starts
        with serving(fake):
            response = TRAINER.stop_job("run:0123456789ab")

        self.assertEqual(response.message, "The run had already ended.")
        self.assertNotIn("/api/stop", fake.posted_paths)


def _sample(name: str, epoch: int, idx: int, **fields: Any) -> dict[str, Any]:
    return {
        "name": name,
        "path": f"C:\\outputs\\sample\\{name}",
        "run": "sample_train_v1",
        "epoch": epoch,
        "idx": idx,
        "strength": None,
        "time": 0.0,
        **fields,
    }


class LatestSamplesTests(unittest.TestCase):
    def test_keeps_one_sample_per_prompt_from_the_newest_round(self) -> None:
        listing = {
            "items": [
                _sample("r_e000002_01_20260101120000_2.png", 2, 1, prompt="a lake"),
                _sample("r_e000002_00_20260101120000_1.png", 2, 0, prompt="a forest"),
                _sample("r_e000001_00_20260101110000_1.png", 1, 0, prompt="old"),
            ],
        }

        response = latest_samples(listing)

        self.assertEqual((response.unit, response.position), ("epoch", 2))
        self.assertEqual([sample.prompt for sample in response.samples], ["a forest", "a lake"])

    def test_a_sample_now_round_replaces_the_epochs_own_previews(self) -> None:
        listing = {
            "items": [
                _sample("r_e000002_00_20260101120000_1.png", 2, 0),
                _sample("r_e000002_00_20260101123000_1.png", 2, 0),
            ],
        }

        [sample] = latest_samples(listing).samples

        self.assertEqual(sample.name, "r_e000002_00_20260101123000_1.png")

    def test_prefers_the_full_strength_preview_of_a_strength_sweep(self) -> None:
        listing = {
            "items": [
                _sample("r_e000002_00_20260101120000_1_s050.png", 2, 0, strength=0.5),
                _sample("r_e000002_00_20260101120000_1.png", 2, 0),
                _sample("r_e000002_01_20260101120000_1_s050.png", 2, 1, strength=0.5),
                _sample("r_e000002_01_20260101120000_1_s080.png", 2, 1, strength=0.8),
            ],
        }

        names = [sample.name for sample in latest_samples(listing).samples]

        self.assertEqual(
            names,
            ["r_e000002_00_20260101120000_1.png", "r_e000002_01_20260101120000_1_s080.png"],
        )

    def test_falls_back_to_the_prompts_recorded_for_the_epoch(self) -> None:
        listing = {
            "items": [_sample("r_e000003_00_20260101120000_1.png", 3, 0)],
            "epoch_prompts": {"3": ["a mountain lake at sunrise"]},
        }

        [sample] = latest_samples(listing).samples

        self.assertEqual(sample.prompt, "a mountain lake at sunrise")

    def test_leaves_out_what_the_gallery_cannot_show(self) -> None:
        listing = {"items": [_sample("r_e000003_00_20260101120000_1.wav", 3, 0)]}

        response = latest_samples(listing)

        self.assertEqual(response.samples, [])
        self.assertIsNone(response.position)


class ListSamplesTests(unittest.TestCase):
    def test_lists_the_current_runs_samples_from_its_output_folder(self) -> None:
        fake = FakeFizgig(_run())
        fake.samples = {"items": [_sample("r_e000002_00_20260101120000_1.png", 2, 0)]}
        with serving(fake):
            response = TRAINER.list_samples("sample_train_v1")

        self.assertTrue(response.available)
        self.assertEqual(len(response.samples), 1)
        self.assertEqual(fake.samples_params["run"], "sample_train_v1")
        self.assertEqual(Path(fake.samples_params["dir"]).name, "sample")

    def test_a_run_that_is_not_the_current_one_has_none(self) -> None:
        fake = FakeFizgig(_run(web_queue=_queue(_queued("q1", "next_train"))))
        with serving(fake):
            response = TRAINER.list_samples("next_train")

        self.assertTrue(response.available)
        self.assertEqual(response.samples, [])
        self.assertNotIn(("GET", "/api/samples"), fake.api_requests)


class LossHistoryTests(unittest.TestCase):
    def test_reads_the_current_runs_loss_graph(self) -> None:
        fake = FakeFizgig(_run())
        fake.loss["points"] = [[1, 1, 0.2, 5e-05], [2, 1, "0.1", None], [3, 1, "junk", None], "x"]
        with serving(fake):
            response = TRAINER.loss_history("sample_train_v1")

        self.assertTrue(response.available)
        self.assertEqual(
            [(point.step, point.loss) for point in response.points], [(1, 0.2), (2, 0.1)]
        )

    def test_a_run_that_is_not_the_current_one_has_none(self) -> None:
        fake = FakeFizgig(_run())
        fake.loss["points"] = [[1, 1, 0.2, None]]
        with serving(fake):
            response = TRAINER.loss_history("other_train")

        self.assertTrue(response.available)
        self.assertEqual(response.points, [])
        self.assertNotIn(("GET", "/api/runs/loss"), fake.api_requests)

    def test_an_offline_fizgig_is_unavailable(self) -> None:
        fake = FakeFizgig(_run())
        fake.running = False
        with serving(fake):
            response = TRAINER.loss_history("sample_train_v1")

        self.assertFalse(response.available)

    def test_sample_confinement_rejects_unc_traversal_and_prefix_sibling(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            samples = root / "sample"
            samples.mkdir()
            inside = samples / "img.png"
            inside.write_bytes(b"ok")
            outside = root / "outside.png"
            outside.write_bytes(b"no")
            sibling = root / "sample_evil"
            sibling.mkdir()
            prefix_trap = sibling / "leak.png"
            prefix_trap.write_bytes(b"no")

            self.assertTrue(_sample_inside_dir(str(inside), str(samples)))
            self.assertFalse(_sample_inside_dir(str(outside), str(samples)))
            self.assertFalse(_sample_inside_dir(str(prefix_trap), str(samples)))
            self.assertFalse(_sample_inside_dir(r"\\server\share\img.png", str(samples)))


if __name__ == "__main__":
    unittest.main()
