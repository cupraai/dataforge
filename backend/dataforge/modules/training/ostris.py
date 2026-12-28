from __future__ import annotations

import json
import os
import re
import sqlite3
import time
from contextlib import closing
from pathlib import Path
from typing import Any
from urllib.parse import quote

import httpx

from dataforge.modules.training.port import (
    SAVE_MAX_WAIT_SECONDS,
    STOP_MAX_WAIT_SECONDS,
    STOP_POLL_INTERVAL_SECONDS,
    ExternalJobStopError,
    TrainerSnapshot,
)
from dataforge.modules.training.wire import ExternalJobResponse, ExternalJobStatus
from dataforge.platform.files.paths import is_unc_path, path_leaf_name
from dataforge.platform.settings import EffectiveSettings, is_loopback_url, resolve_env_settings

OSTRIS_JOBS_PATH = "/api/jobs"
OSTRIS_SETTINGS_PATH = "/api/settings"
OSTRIS_REQUEST_TIMEOUT_SECONDS = 3.0
OSTRIS_STOP_OPERATION_TIMEOUT_SECONDS = 600.0
ACTIVE_OSTRIS_STATUSES = frozenset({"running", "queued", "stopping"})
TERMINAL_OSTRIS_STATUSES = frozenset({"stopped", "completed", "error"})

# As AI-Toolkit's new-job form names them (ui/src/app/jobs/new/options.ts, modelArchs).
OSTRIS_MODEL_LABELS: dict[str, str] = {
    "ai-toolkit/Wan2.2-I2V-A14B-Diffusers-bf16": "Wan 2.2 I2V",
    "ai-toolkit/Wan2.2-T2V-A14B-Diffusers-bf16": "Wan 2.2 T2V",
    "Alpha-VLLM/Lumina-Image-2.0": "Lumina2",
    "baidu/ERNIE-Image": "ERNIE",
    "black-forest-labs/FLUX.1-dev": "FLUX.1",
    "black-forest-labs/FLUX.2-dev": "FLUX.2",
    "black-forest-labs/FLUX.2-klein-base-4B": "FLUX.2 [klein] 4B",
    "black-forest-labs/FLUX.2-klein-base-9B": "FLUX.2 [klein] 9B",
    "black-forest-labs/flux-3-image-klein-base": "FLUX.3 Image Klein",
    "Boogu/Boogu-Image-0.1-Base": "Boogu",
    "Boogu/Boogu-Image-0.1-Edit": "Boogu Edit",
    "Comfy-Org/MiniMax-H3": "MiniMax H3",
    "Comfy-Org/Qwen-Image-2.1": "Qwen Image 2.1",
    "HiDream-ai/HiDream-E1-1": "HiDream E1",
    "HiDream-ai/HiDream-I1-Full": "HiDream",
    "HiDream-ai/HiDream-O1-Image": "HiDream-O1",
    "ideogram-ai/ideogram-4-fp8": "Ideogram 4",
    "ideogram-ai/Ideogram-4.6-dev": "Ideogram 4.6",
    "krea/Krea-2-Raw": "Krea 2",
    "krea/Krea-2-Turbo": "Krea 2 Turbo",
    "Lightricks/LTX-2.3/ltx-2.3-22b-dev.safetensors": "LTX 2.3",
    "lodestones/Chroma1-Base": "Chroma",
    "lodestones/Zeta-Chroma/zeta-chroma-base-x0-pixel-dino-distance.safetensors": "Zeta Chroma",
    "NucleusAI/Nucleus-Image": "Nucleus",
    "OmniGen2/OmniGen2": "OmniGen2",
    "OpenMOSS-Team/MOSS-Image-Base": "MOSS-Image",
    "OpenMOSS-Team/MOSS-Image-SFT": "MOSS-Image SFT",
    "ostris/Flex.1-alpha": "Flex.1",
    "ostris/Flex.2-preview": "Flex.2",
    "ostris/Z-Image-De-Turbo": "Z-Image De-Turbo",
    "Qwen/Qwen-Image-2512": "Qwen Image 2512",
    "Qwen/Qwen-Image-Edit-2511": "Qwen Image Edit 2511",
    "stabilityai/stable-diffusion-xl-base-1.0": "SDXL",
    "stable-diffusion-v1-5/stable-diffusion-v1-5": "SD 1.5",
    "Tongyi-MAI/Z-Image": "Z-Image",
    "Tongyi-MAI/Z-Image-Turbo": "Z-Image Turbo",
}

_SAFETENSORS_SUFFIX = ".safetensors"


class OstrisJobStopError(ExternalJobStopError):
    pass


def ostris_model_label(name_or_path: str | None) -> str | None:
    """A single-file model is named after its file."""
    if not name_or_path:
        return None
    known = OSTRIS_MODEL_LABELS.get(name_or_path)
    if known is not None:
        return known
    if name_or_path.lower().endswith(_SAFETENSORS_SUFFIX):
        return path_leaf_name(name_or_path)[: -len(_SAFETENSORS_SUFFIX)]
    return name_or_path


def get_ostris_base_url(settings: EffectiveSettings | None = None) -> str:
    return (settings if settings is not None else resolve_env_settings()).ai_toolkit_base_url


def open_ostris_client(
    timeout: float, *, settings: EffectiveSettings | None = None
) -> httpx.Client:
    """So a run keeps talking to the AI-Toolkit it started on."""
    return httpx.Client(base_url=get_ostris_base_url(settings), timeout=timeout)


def _first_process_config(job_config: dict[str, Any]) -> dict[str, Any]:
    config = job_config.get("config")
    if not isinstance(config, dict):
        return {}

    process = config.get("process")
    if not isinstance(process, list) or not process:
        return {}

    first = process[0]
    return first if isinstance(first, dict) else {}


def _parse_job_config(raw_job: dict[str, Any]) -> dict[str, Any]:
    try:
        job_config = json.loads(raw_job.get("job_config") or "{}")
    except json.JSONDecodeError:
        return {}

    return job_config if isinstance(job_config, dict) else {}


def _dataset_folder(process_config: dict[str, Any]) -> str | None:
    datasets = process_config.get("datasets")
    if not isinstance(datasets, list) or not datasets:
        return None

    first = datasets[0]
    if not isinstance(first, dict):
        return None

    folder_path = first.get("folder_path")
    return folder_path if isinstance(folder_path, str) and folder_path else None


def job_sample_prompts(raw_job: dict[str, Any]) -> list[str]:
    """In the order the samples are numbered."""
    sample = _first_process_config(_parse_job_config(raw_job)).get("sample")
    if not isinstance(sample, dict):
        return []

    samples = sample.get("samples")
    if not isinstance(samples, list):
        return []

    prompts: list[str] = []
    for item in samples:
        prompt = item.get("prompt") if isinstance(item, dict) else None
        prompts.append(prompt if isinstance(prompt, str) else "")
    return prompts


def _total_steps(raw_job: dict[str, Any], process_config: dict[str, Any]) -> int | None:
    total_steps = raw_job.get("total_steps")
    if isinstance(total_steps, int) and total_steps > 0:
        return total_steps

    train = process_config.get("train")
    if not isinstance(train, dict):
        return None

    steps = train.get("steps")
    return steps if isinstance(steps, int) and steps > 0 else None


def ostris_job_total_steps(raw_job: dict[str, Any]) -> int | None:
    """Falls back to the job config."""
    return _total_steps(raw_job, _first_process_config(_parse_job_config(raw_job)))


_SPEED_SEC_PER_ITER = re.compile(r"([\d.]+)\s*sec/iter", re.IGNORECASE)


def ostris_job_speed_seconds_per_step(raw_job: dict[str, Any]) -> float | None:
    """Parsed from ``speed_string``."""
    raw = raw_job.get("speed_string")
    if not isinstance(raw, str):
        return None

    match = _SPEED_SEC_PER_ITER.search(raw)
    if match is None:
        return None

    try:
        seconds = float(match.group(1))
    except ValueError:
        return None

    return seconds if seconds > 0 else None


def _as_bool(value: Any) -> bool:
    return value is True or value == 1


def _is_checkpoint_save_in_progress(job: dict[str, Any]) -> bool:
    return _as_bool(job.get("save_now")) or job.get("info") == "Saving model"


def _str_or_none(raw_job: dict[str, Any], key: str) -> str | None:
    value = raw_job.get(key)
    return value if isinstance(value, str) else None


def _confined_db_candidate(root: Path, configured: Path) -> Path | None:
    try:
        resolved_root = root.resolve()
        candidate = (configured if configured.is_absolute() else root / configured).resolve()
    except OSError:
        return None
    if not candidate.is_relative_to(resolved_root):
        return None
    return candidate if candidate.is_file() else None


def resolve_sqlite_db_path(raw_job: dict[str, Any]) -> Path | None:
    process_config = _first_process_config(_parse_job_config(raw_job))
    sqlite_path = process_config.get("sqlite_db_path")
    if not isinstance(sqlite_path, str) or not sqlite_path:
        sqlite_path = "./aitk_db.db"
    if is_unc_path(sqlite_path):
        return None

    configured = Path(sqlite_path)
    roots: list[Path] = []
    training_folder = process_config.get("training_folder")
    if isinstance(training_folder, str) and training_folder and not is_unc_path(training_folder):
        roots.append(Path(training_folder).parent)

    toolkit_root = os.environ.get("OSTRIS_TOOLKIT_ROOT")
    if toolkit_root and not is_unc_path(toolkit_root):
        roots.append(Path(toolkit_root))

    for root in roots:
        found = _confined_db_candidate(root, configured)
        if found is not None:
            return found

    return None


def _ostris_job_path(job_id: str) -> str:
    return f"{OSTRIS_JOBS_PATH}/{quote(job_id, safe='')}"


def _get_ok(client: httpx.Client, path: str) -> None:
    client.get(path).raise_for_status()


def _get_dict(client: httpx.Client, path: str, **params: str) -> dict[str, Any]:
    response = client.get(path, params=params) if params else client.get(path)
    response.raise_for_status()
    content = getattr(response, "content", None)
    if isinstance(content, (bytes, bytearray)) and len(content) > 8 * 1024 * 1024:
        raise ValueError("AI-Toolkit returned an oversized response")
    try:
        payload = response.json()
    except RecursionError as exc:
        raise ValueError("AI-Toolkit returned deeply nested JSON") from exc
    return payload if isinstance(payload, dict) else {}


def fetch_ostris_job(client: httpx.Client, job_id: str) -> dict[str, Any] | None:
    return _get_dict(client, OSTRIS_JOBS_PATH, id=job_id) or None


def fetch_ostris_job_by_name(client: httpx.Client, name: str) -> dict[str, Any] | None:
    """Ostris enforces unique names."""
    raw_jobs = _get_dict(client, OSTRIS_JOBS_PATH).get("jobs")
    if not isinstance(raw_jobs, list):
        return None

    for raw_job in raw_jobs:
        if isinstance(raw_job, dict) and raw_job.get("name") == name:
            return raw_job
    return None


def fetch_ostris_training_folder(client: httpx.Client) -> str | None:
    training_folder = _get_dict(client, OSTRIS_SETTINGS_PATH).get("TRAINING_FOLDER")
    return training_folder if isinstance(training_folder, str) and training_folder else None


def mark_ostris_job_stopped(client: httpx.Client, job_id: str) -> None:
    """The checkpoint stop only accepts running jobs."""
    _get_ok(client, f"{_ostris_job_path(job_id)}/mark_stopped")


def request_save_next_step(client: httpx.Client, job_id: str) -> None:
    _get_ok(client, f"{_ostris_job_path(job_id)}/save_now")


def wait_for_save_next_step(
    client: httpx.Client,
    job_id: str,
    *,
    poll_interval_seconds: float = STOP_POLL_INTERVAL_SECONDS,
    max_wait_seconds: float = SAVE_MAX_WAIT_SECONDS,
) -> dict[str, Any]:
    """Only once a save is requested or pending."""
    deadline = time.monotonic() + max_wait_seconds

    while time.monotonic() < deadline:
        job = fetch_ostris_job(client, job_id)
        if job is None:
            raise OstrisJobStopError("Ostris job not found while waiting for checkpoint save.")

        status = job.get("status")
        if isinstance(status, str) and status in TERMINAL_OSTRIS_STATUSES:
            raise OstrisJobStopError(f"Ostris job ended ({status}) before saving a checkpoint.")

        if not _is_checkpoint_save_in_progress(job):
            return job

        time.sleep(poll_interval_seconds)

    raise OstrisJobStopError("Timed out waiting for Ostris to save the next-step checkpoint.")


def request_graceful_stop(db_path: Path, job_id: str) -> None:
    with closing(sqlite3.connect(db_path, timeout=10.0)) as conn:
        cursor = conn.execute(
            "UPDATE Job SET stop = 1, info = 'Stopping job...' WHERE id = ?",
            (job_id,),
        )
        if cursor.rowcount != 1:
            raise OstrisJobStopError("Failed to request a graceful stop for the Ostris job.")
        conn.commit()


def wait_for_job_stop(
    client: httpx.Client,
    job_id: str,
    *,
    poll_interval_seconds: float = STOP_POLL_INTERVAL_SECONDS,
    max_wait_seconds: float = STOP_MAX_WAIT_SECONDS,
) -> dict[str, Any]:
    deadline = time.monotonic() + max_wait_seconds

    while time.monotonic() < deadline:
        job = fetch_ostris_job(client, job_id)
        if job is None:
            raise OstrisJobStopError("Ostris job not found while waiting for stop.")

        status = job.get("status")
        if isinstance(status, str) and status in TERMINAL_OSTRIS_STATUSES:
            return job

        time.sleep(poll_interval_seconds)

    raise OstrisJobStopError("Timed out waiting for the Ostris job to stop.")


def stop_ostris_job_with_checkpoint(
    job_id: str, *, settings: EffectiveSettings | None = None
) -> dict[str, Any]:
    try:
        with open_ostris_client(OSTRIS_STOP_OPERATION_TIMEOUT_SECONDS, settings=settings) as client:
            job = fetch_ostris_job(client, job_id)
            if job is None:
                raise OstrisJobStopError("Ostris job not found.")

            status = job.get("status")
            if status == "queued":
                # Nothing trained yet, so no checkpoint to save.
                mark_ostris_job_stopped(client, job_id)
                return wait_for_job_stop(client, job_id)

            if status != "running":
                raise OstrisJobStopError("Only running or queued Ostris jobs can be stopped.")

            if not is_loopback_url(get_ostris_base_url(settings)):
                raise OstrisJobStopError(
                    "Stopping a running AI-Toolkit job with a checkpoint requires a local "
                    "AI-Toolkit server."
                )

            if not _as_bool(job.get("save_now")):
                request_save_next_step(client, job_id)
            wait_for_save_next_step(client, job_id)

            db_path = resolve_sqlite_db_path(job)
            if db_path is None:
                raise OstrisJobStopError(
                    "Could not locate the Ostris SQLite database to request a graceful stop.",
                )

            request_graceful_stop(db_path, job_id)
            return wait_for_job_stop(client, job_id)
    except OstrisJobStopError:
        raise
    except (httpx.HTTPError, sqlite3.Error, OSError, ValueError) as exc:
        raise OstrisJobStopError(f"Failed to stop the Ostris job: {exc}") from exc


def _queue_position(raw_job: dict[str, Any]) -> int:
    value = raw_job.get("queue_position")
    return value if isinstance(value, int) and not isinstance(value, bool) else 0


_STATUS_RANK = {"running": 0, "stopping": 1}


def _queue_sort_key(raw_job: dict[str, Any]) -> tuple[int, int]:
    """The running job first, then queued jobs by queue_position."""
    return (_STATUS_RANK.get(raw_job.get("status"), 2), _queue_position(raw_job))


def _external_status(raw_job: dict[str, Any], status: str) -> ExternalJobStatus:
    if status != "running":
        return "queued" if status == "queued" else "stopping"
    if _is_checkpoint_save_in_progress(raw_job):
        return "saving"
    return "stopping" if _as_bool(raw_job.get("stop")) else "running"


def normalize_ostris_job(raw_job: dict[str, Any]) -> ExternalJobResponse | None:
    status = raw_job.get("status")
    if not isinstance(status, str) or status not in ACTIVE_OSTRIS_STATUSES:
        return None

    job_id = raw_job.get("id")
    name = raw_job.get("name")
    if not isinstance(job_id, str) or not job_id:
        return None
    if not isinstance(name, str) or not name:
        return None

    job_config = _parse_job_config(raw_job)
    process_config = _first_process_config(job_config)
    dataset_folder = _dataset_folder(process_config)
    model = process_config.get("model")
    model_name = (_str_or_none(model, "name_or_path") or None) if isinstance(model, dict) else None

    step = raw_job.get("step")
    normalized_step = step if isinstance(step, int) and step >= 0 else 0

    return ExternalJobResponse(
        provider="ai_toolkit",
        id=job_id,
        name=name,
        status=_external_status(raw_job, status),
        step=normalized_step,
        total_steps=ostris_job_total_steps(raw_job),
        seconds_per_step=ostris_job_speed_seconds_per_step(raw_job),
        info=_str_or_none(raw_job, "info"),
        model=ostris_model_label(model_name),
        dataset_folder=dataset_folder,
        dataset_folder_name=path_leaf_name(dataset_folder or ""),
        # A queued job has trained nothing yet.
        stop_saves_checkpoint=status == "running",
    )


def fetch_active_ostris_jobs(*, settings: EffectiveSettings | None = None) -> TrainerSnapshot:
    try:
        with open_ostris_client(OSTRIS_REQUEST_TIMEOUT_SECONDS, settings=settings) as client:
            payload = _get_dict(client, OSTRIS_JOBS_PATH)
    except httpx.HTTPError, TypeError, ValueError:
        return TrainerSnapshot("ai_toolkit", available=False)

    if not payload:
        return TrainerSnapshot("ai_toolkit", available=False)

    raw_jobs = payload.get("jobs")
    if not isinstance(raw_jobs, list):
        return TrainerSnapshot("ai_toolkit", available=True)

    ranked: list[tuple[tuple[int, int], ExternalJobResponse]] = []
    for raw_job in raw_jobs:
        if not isinstance(raw_job, dict):
            continue
        normalized = normalize_ostris_job(raw_job)
        if normalized is not None:
            ranked.append((_queue_sort_key(raw_job), normalized))

    ranked.sort(key=lambda item: item[0])
    return TrainerSnapshot("ai_toolkit", available=True, jobs=[job for _, job in ranked])
