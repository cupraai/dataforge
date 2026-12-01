"""The external trainers whose runs the jobs drawer shows, in the order it shows them."""

from __future__ import annotations

from external.fizgig_jobs import FizgigTrainer
from external.ostris_trainer import OstrisTrainer
from external.trainer_port import ExternalTrainerAdapter
from schemas import ExternalTrainer

TRAINERS: dict[ExternalTrainer, ExternalTrainerAdapter] = {
    "ai_toolkit": OstrisTrainer(),
    "fizgig": FizgigTrainer(),
}
