"""Build and launch Ostris AI-Toolkit training jobs from a YAML template."""

from __future__ import annotations

import re
import sqlite3
from contextlib import closing
from copy import deepcopy
from pathlib import Path
from typing import Any

import httpx
import yaml

from constants import MEDIA_EXTENSIONS, VIDEO_EXTENSIONS
from external.ostris_jobs import (
    OSTRIS_REQUEST_TIMEOUT_SECONDS,
    create_ostris_job,
    fetch_ostris_job_by_name,
    fetch_ostris_training_folder,
    job_sample_prompts,
    open_ostris_client,
    queue_ostris_job,
    start_ostris_queue,
)
from external.trainer_port import loss_points, loss_steps_per_point
from schemas import TrainingLossResponse, TrainingSample, TrainingSamplesResponse

TEMPLATES_DIR = Path(__file__).resolve().parents[2] / "ostris_templates"

DEFAULT_TRAINING_MODEL = "krea2_turbo"

# An allowlist, so no requested string reaches the filesystem.
TRAINING_TEMPLATES: dict[str, str] = {
    "krea2_raw": "krea2_raw.yml",
    "krea2_turbo": "krea2_turbo.yml",
    "moss_image_sft": "moss_image_sft.yml",
    "qwen_image_2": "qwen_image_2.yml",
    "qwen_image_2_turbo": "qwen_image_2_turbo.yml",
    "h3_fl2va": "h3_fl2va.yml",
    "h3_ref2va": "h3_ref2va.yml",
}

SAMPLES_DIR_NAME = "samples"
# AI-Toolkit's own loss graph reads this log (toolkit/logging_aitk.py).
LOSS_LOG_NAME = "loss_log.db"
LOSS_METRIC_KEY = "loss/loss"

MAX_TEMPLATE_TEXT_LENGTH = 256 * 1024


# "<epoch millis>__<step zero-padded to 9>_<prompt index>.<ext>".
_SAMPLE_FILENAME = re.compile(r"^\d+__(\d+)_(\d+)$")


def _sample_preference(path: Path) -> tuple[int, int, str]:
    suffix = path.suffix.lower()
    if suffix == ".mp4":
        return (0, 0, suffix)
    if suffix in VIDEO_EXTENSIONS:
        return (0, 1, suffix)
    return (1, 0, suffix)


class OstrisTrainingError(Exception):
    pass


def _process_config(config: dict[str, Any], source: str = "training template") -> dict[str, Any]:
    section = config.get("config")
    process = section.get("process") if isinstance(section, dict) else None
    if not isinstance(process, list) or not process or not isinstance(process[0], dict):
        raise OstrisTrainingError(f"The {source} has no process configuration.")
    return process[0]


def read_training_template_text(model: str = DEFAULT_TRAINING_MODEL) -> str:
    """Raw text: parsing and re-dumping would drop comments."""
    filename = TRAINING_TEMPLATES.get(model)
    if filename is None:
        raise OstrisTrainingError(f'Unknown training model "{model}".')

    try:
        return (TEMPLATES_DIR / filename).read_text(encoding="utf-8")
    except OSError as exc:
        raise OstrisTrainingError(f"Could not read the training template {filename}.") from exc


def parse_training_template(raw: str, *, source: str = "training template") -> dict[str, Any]:
    """Checks the shape ``build_training_config`` fills."""
    if len(raw) > MAX_TEMPLATE_TEXT_LENGTH:
        raise OstrisTrainingError(
            f"The {source} is larger than {MAX_TEMPLATE_TEXT_LENGTH // 1024} KB."
        )

    try:
        template = yaml.safe_load(raw)
    except yaml.YAMLError as exc:
        raise OstrisTrainingError(f"The {source} is not valid YAML: {exc}") from exc

    if not isinstance(template, dict):
        raise OstrisTrainingError(f"The {source} is not a mapping.")

    process = _process_config(template, source)

    datasets = process.get("datasets")
    if not isinstance(datasets, list) or not datasets or not isinstance(datasets[0], dict):
        raise OstrisTrainingError(f"The {source} has no dataset configuration.")

    if not isinstance(process.get("sample"), dict):
        raise OstrisTrainingError(f"The {source} has no sample configuration.")

    return template


def load_training_template(model: str = DEFAULT_TRAINING_MODEL) -> dict[str, Any]:
    return parse_training_template(
        read_training_template_text(model), source=TRAINING_TEMPLATES[model]
    )


def build_training_config(
    template: dict[str, Any],
    *,
    name: str,
    training_folder: str,
    dataset_folder: str,
    trigger_word: str = "",
    prompts: list[str],
    caption_ext: str,
) -> dict[str, Any]:
    """Every other setting is untouched."""
    config = deepcopy(template)
    process = _process_config(config)

    config["config"]["name"] = name
    process["training_folder"] = training_folder
    process["trigger_word"] = trigger_word.strip() or None

    process["datasets"][0]["folder_path"] = dataset_folder
    process["datasets"][0]["caption_ext"] = caption_ext
    process["sample"]["samples"] = [{"prompt": prompt} for prompt in prompts]

    meta = config.get("meta")
    if isinstance(meta, dict):
        meta["name"] = name

    return config


def create_and_start_training(
    client: httpx.Client,
    *,
    name: str,
    gpu_ids: str,
    config: dict[str, Any],
) -> str:
    """Create, queue and start the GPU queue; returns the job id."""
    response = create_ostris_job(client, name=name, gpu_ids=gpu_ids, job_config=config)
    if response.status_code == 409:
        raise OstrisTrainingError(f'A training job named "{name}" already exists in AI-Toolkit.')
    response.raise_for_status()

    payload = response.json()
    job_id = payload.get("id") if isinstance(payload, dict) else None
    if not isinstance(job_id, str) or not job_id:
        raise OstrisTrainingError("AI-Toolkit did not return an id for the new training job.")

    queue_ostris_job(client, job_id)
    start_ostris_queue(client, gpu_ids)
    return job_id


def training_samples_folder(training_folder: str, name: str) -> Path:
    return Path(training_folder) / name / SAMPLES_DIR_NAME


def list_training_samples(
    training_folder: str,
    name: str,
    prompts: list[str],
) -> tuple[list[dict[str, Any]], int | None]:
    """In prompt order, with their prompts attached."""
    samples_folder = training_samples_folder(training_folder, name)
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


def fetch_training_samples(name: str) -> TrainingSamplesResponse:
    """Quiet when AI-Toolkit is offline."""
    try:
        with open_ostris_client(OSTRIS_REQUEST_TIMEOUT_SECONDS) as client:
            training_folder = fetch_ostris_training_folder(client)
            if training_folder is None:
                return TrainingSamplesResponse(available=True)
            raw_job = fetch_ostris_job_by_name(client, name)
    except (httpx.HTTPError, ValueError, TypeError):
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
        with closing(sqlite3.connect(f"{log_path.as_uri()}?mode=ro", uri=True, timeout=1)) as db:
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
    except sqlite3.Error:
        return TrainingLossResponse(available=True)
    return TrainingLossResponse(
        points=loss_points((int(step), float(loss)) for step, loss in rows), available=True
    )


def fetch_training_loss(name: str) -> TrainingLossResponse:
    """Quiet when AI-Toolkit is offline."""
    try:
        with open_ostris_client(OSTRIS_REQUEST_TIMEOUT_SECONDS) as client:
            training_folder = fetch_ostris_training_folder(client)
    except (httpx.HTTPError, ValueError, TypeError):
        return TrainingLossResponse(available=False)
    if training_folder is None:
        return TrainingLossResponse(available=True)
    return read_training_loss(Path(training_folder) / name / LOSS_LOG_NAME)
