"""Samples and loss of Ostris AI-Toolkit runs, read from its training folder."""

from __future__ import annotations

import re
import sqlite3
from contextlib import closing
from pathlib import Path
from typing import Any

import httpx

from dataforge.assets.constants import MEDIA_EXTENSIONS, VIDEO_EXTENSIONS
from dataforge.modules.training.ostris import (
    OSTRIS_REQUEST_TIMEOUT_SECONDS,
    fetch_ostris_job_by_name,
    fetch_ostris_training_folder,
    get_ostris_base_url,
    job_sample_prompts,
    open_ostris_client,
)
from dataforge.modules.training.port import loss_points, loss_steps_per_point
from dataforge.modules.training.wire import (
    TrainingLossResponse,
    TrainingSample,
    TrainingSamplesResponse,
)
from dataforge.platform.files.paths import is_unc_path
from dataforge.platform.settings import EffectiveSettings, is_loopback_url

SAMPLES_DIR_NAME = "samples"
# AI-Toolkit's own loss graph reads this log (toolkit/logging_aitk.py).
LOSS_LOG_NAME = "loss_log.db"
LOSS_METRIC_KEY = "loss/loss"


# "<epoch millis>__<step zero-padded to 9>_<prompt index>.<ext>".
_SAMPLE_FILENAME = re.compile(r"^\d+__(\d+)_(\d+)$")


def _sample_preference(path: Path) -> tuple[int, int, str]:
    suffix = path.suffix.lower()
    if suffix == ".mp4":
        return (0, 0, suffix)
    if suffix in VIDEO_EXTENSIONS:
        return (0, 1, suffix)
    return (1, 0, suffix)


def list_training_samples(
    training_folder: str,
    name: str,
    prompts: list[str],
) -> tuple[list[dict[str, Any]], int | None]:
    """In prompt order, with their prompts attached."""
    samples_folder = Path(training_folder) / name / SAMPLES_DIR_NAME
    try:
        entries = [entry for entry in samples_folder.iterdir() if entry.is_file()]
    except OSError:
        return [], None

    grouped: dict[tuple[int, int], list[Path]] = {}
    for entry in entries:
        if entry.suffix.lower() not in MEDIA_EXTENSIONS:
            continue
        match = _SAMPLE_FILENAME.match(entry.stem)
        if match is None:
            continue
        key = (int(match.group(1)), int(match.group(2)))
        grouped.setdefault(key, []).append(entry)

    if not grouped:
        return [], None

    latest_step = max(step for step, _ in grouped)
    latest = sorted(
        (
            (step, index, min(paths, key=_sample_preference))
            for (step, index), paths in grouped.items()
            if step == latest_step
        ),
        key=lambda item: item[1],
    )

    samples = [
        {
            "path": str(path),
            "name": path.name,
            "step": step,
            "prompt": prompts[index] if index < len(prompts) else "",
        }
        for step, index, path in latest
    ]
    return samples, latest_step


def _is_local_training_folder(
    training_folder: str | None, *, settings: EffectiveSettings | None = None
) -> bool:
    return (
        isinstance(training_folder, str)
        and bool(training_folder)
        and not is_unc_path(training_folder)
        and is_loopback_url(get_ostris_base_url(settings))
    )


def fetch_training_samples(
    name: str, *, settings: EffectiveSettings | None = None
) -> TrainingSamplesResponse:
    """Quiet when AI-Toolkit is offline."""
    try:
        with open_ostris_client(OSTRIS_REQUEST_TIMEOUT_SECONDS, settings=settings) as client:
            training_folder = fetch_ostris_training_folder(client)
            if not _is_local_training_folder(training_folder, settings=settings):
                return TrainingSamplesResponse(available=True)
            assert training_folder is not None
            raw_job = fetch_ostris_job_by_name(client, name)
    except httpx.HTTPError, ValueError, TypeError:
        return TrainingSamplesResponse(available=False)

    prompts = job_sample_prompts(raw_job) if raw_job is not None else []
    samples, step = list_training_samples(training_folder, name, prompts)
    return TrainingSamplesResponse(
        samples=[TrainingSample.model_validate(sample) for sample in samples],
        unit="step",
        position=step,
        available=True,
    )


def read_training_loss(log_path: Path) -> TrainingLossResponse:
    """Averaged in SQLite: a long run logs a loss for every step."""
    if not log_path.is_file():
        return TrainingLossResponse(available=True)
    try:
        uri = f"{log_path.resolve().as_uri()}?mode=ro"
        with closing(sqlite3.connect(uri, uri=True, timeout=1)) as db:
            (last_step,) = db.execute(
                "SELECT MAX(step) FROM metrics WHERE key = ?", (LOSS_METRIC_KEY,)
            ).fetchone()
            if last_step is None:
                return TrainingLossResponse(available=True)
            rows = db.execute(
                "SELECT MAX(step), AVG(value_real) FROM metrics"
                " WHERE key = ? AND value_real IS NOT NULL"
                " GROUP BY (step - 1) / ? ORDER BY 1",
                (LOSS_METRIC_KEY, loss_steps_per_point(int(last_step))),
            ).fetchall()
    except sqlite3.Error, ValueError, OSError:
        return TrainingLossResponse(available=True)
    return TrainingLossResponse(
        points=loss_points((int(step), float(loss)) for step, loss in rows), available=True
    )


def fetch_training_loss(
    name: str, *, settings: EffectiveSettings | None = None
) -> TrainingLossResponse:
    """Quiet when AI-Toolkit is offline."""
    try:
        with open_ostris_client(OSTRIS_REQUEST_TIMEOUT_SECONDS, settings=settings) as client:
            training_folder = fetch_ostris_training_folder(client)
    except httpx.HTTPError, ValueError, TypeError:
        return TrainingLossResponse(available=False)
    if not _is_local_training_folder(training_folder, settings=settings):
        return TrainingLossResponse(available=True)
    assert training_folder is not None
    return read_training_loss(Path(training_folder) / name / LOSS_LOG_NAME)
