"""The external trainers whose runs the jobs drawer shows, in the order it shows them."""

from __future__ import annotations

from dataforge.modules.training.fizgig import FizgigTrainer
from dataforge.modules.training.ostris_trainer import OstrisTrainer
from dataforge.modules.training.port import ExternalTrainerAdapter
from dataforge.modules.training.wire import ExternalTrainer

TRAINERS: dict[ExternalTrainer, ExternalTrainerAdapter] = {
    "ai_toolkit": OstrisTrainer(),
    "fizgig": FizgigTrainer(),
}
