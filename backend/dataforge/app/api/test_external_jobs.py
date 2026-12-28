from __future__ import annotations

import unittest

from dataforge.app.api._test_client import client, context
from dataforge.modules.training._test_trainers import fake_trainer, trainers_replaced


def get_default_context():
    return context


from dataforge.modules.training.port import ExternalJobStopError
from dataforge.modules.training.wire import (
    ExternalJobResponse,
    ExternalJobStopResponse,
    TrainingLossPoint,
    TrainingLossResponse,
    TrainingSample,
    TrainingSamplesResponse,
)


class ExternalJobsEndpointTests(unittest.TestCase):
    def setUp(self) -> None:
        get_default_context().training.reset_snapshot()

    def test_lists_the_active_jobs_of_every_trainer(self) -> None:
        job = ExternalJobResponse(
            provider="fizgig",
            id="run:abc123",
            name="active_train",
            status="running",
            step=10,
            total_steps=100,
            loss=0.1234,
            dataset_folder="C:\\datasets\\photos",
            dataset_folder_name="photos",
        )

        with trainers_replaced(
            fake_trainer("ai_toolkit", available=False),
            fake_trainer("fizgig", jobs=[job]),
            service=get_default_context().training,
        ):
            response = client.get("/api/external/jobs")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["active_count"], 1)
        self.assertEqual(payload["jobs"][0]["provider"], "fizgig")
        self.assertEqual(payload["jobs"][0]["loss"], 0.1234)
        self.assertEqual(
            payload["trainers"],
            [
                {"provider": "ai_toolkit", "available": False},
                {"provider": "fizgig", "available": True},
            ],
        )


class ExternalJobStopEndpointTests(unittest.TestCase):
    def test_hands_the_stop_to_the_named_trainer(self) -> None:
        fizgig = fake_trainer("fizgig")
        fizgig.stop_job.return_value = ExternalJobStopResponse(success=True, message="Job stopped.")

        with trainers_replaced(
            fake_trainer("ai_toolkit"), fizgig, service=get_default_context().training
        ):
            # A Fizgig id carries a colon, which the client encodes.
            response = client.post("/api/external/fizgig/jobs/queue%3Aabc/stop")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"success": True, "message": "Job stopped."})
        fizgig.stop_job.assert_called_once_with("queue:abc")

    def test_returns_the_trainers_reason_when_the_stop_fails(self) -> None:
        toolkit = fake_trainer("ai_toolkit")
        toolkit.stop_job.side_effect = ExternalJobStopError("Only running jobs can be stopped.")

        with trainers_replaced(toolkit, service=get_default_context().training):
            response = client.post("/api/external/ai_toolkit/jobs/job-1/stop")

        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()["detail"], "Only running jobs can be stopped.")

    def test_rejects_an_unknown_trainer(self) -> None:
        response = client.post("/api/external/elsewhere/jobs/job-1/stop")

        self.assertEqual(response.status_code, 422)


class TrainingSamplesEndpointTests(unittest.TestCase):
    def test_returns_the_trainers_latest_samples(self) -> None:
        fizgig = fake_trainer("fizgig")
        fizgig.list_samples.return_value = TrainingSamplesResponse(
            samples=[
                TrainingSample(
                    path="C:\\outputs\\sample\\sample_train_v1_e000003_00_20260101120000_42.png",
                    name="sample_train_v1_e000003_00_20260101120000_42.png",
                    prompt="a mountain lake at sunrise",
                )
            ],
            unit="epoch",
            position=3,
            available=True,
        )

        with trainers_replaced(fizgig, service=get_default_context().training):
            response = client.get("/api/external/fizgig/training/sample_train_v1/samples")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual((payload["unit"], payload["position"]), ("epoch", 3))
        self.assertEqual(payload["samples"][0]["prompt"], "a mountain lake at sunrise")
        fizgig.list_samples.assert_called_once_with("sample_train_v1")

    def test_rejects_a_name_that_would_escape_the_training_folder(self) -> None:
        toolkit = fake_trainer("ai_toolkit")
        with trainers_replaced(toolkit, service=get_default_context().training):
            response = client.get("/api/external/ai_toolkit/training/..%5Csecrets/samples")

        self.assertEqual(response.status_code, 400)
        toolkit.list_samples.assert_not_called()


class TrainingLossEndpointTests(unittest.TestCase):
    def test_returns_the_trainers_loss_history(self) -> None:
        fizgig = fake_trainer("fizgig")
        fizgig.loss_history.return_value = TrainingLossResponse(
            points=[TrainingLossPoint(step=10, loss=0.12)], available=True
        )

        with trainers_replaced(fizgig, service=get_default_context().training):
            response = client.get("/api/external/fizgig/training/sample_train_v1/loss")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["points"], [{"step": 10, "loss": 0.12}])
        fizgig.loss_history.assert_called_once_with("sample_train_v1")

    def test_rejects_a_name_that_would_escape_the_training_folder(self) -> None:
        toolkit = fake_trainer("ai_toolkit")
        with trainers_replaced(toolkit, service=get_default_context().training):
            response = client.get("/api/external/ai_toolkit/training/..%5Csecrets/loss")

        self.assertEqual(response.status_code, 400)
        toolkit.loss_history.assert_not_called()


if __name__ == "__main__":
    unittest.main()
