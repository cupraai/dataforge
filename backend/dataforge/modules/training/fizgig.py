"""Fizgig as an external trainer: its one current run and the runs queued behind it."""

from __future__ import annotations

import os
import re
import threading
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from pathlib import Path, PureWindowsPath
from typing import Any, Literal

from dataforge.assets.constants import MEDIA_EXTENSIONS
from dataforge.modules.training.fizgig_client import (
    FIZGIG_CONTROL_TIMEOUT_SECONDS,
    FIZGIG_LOSS_TIMEOUT_SECONDS,
    FizgigRefused,
    FizgigSession,
    FizgigTokenStore,
    FizgigUnavailable,
)
from dataforge.modules.training.port import (
    SAVE_MAX_WAIT_SECONDS,
    STOP_MAX_WAIT_SECONDS,
    STOP_POLL_INTERVAL_SECONDS,
    ExternalJobStopError,
    TrainerSnapshot,
    loss_points,
)
from dataforge.modules.training.wire import (
    ExternalJobResponse,
    ExternalJobStatus,
    ExternalJobStopResponse,
    TrainingLossResponse,
    TrainingSample,
    TrainingSamplesResponse,
)
from dataforge.platform.files.paths import is_unc_path, looks_like_windows_path, path_leaf_name
from dataforge.platform.settings import SettingsStore

RUN_PATH = "/api/run"
SCHEMA_PATH = "/api/schema"
SAMPLES_PATH = "/api/samples"
LOSS_PATH = "/api/runs/loss"
SAVE_NOW_PATH = "/api/run/now"
STOP_PATH = "/api/stop"
QUEUE_REMOVE_PATH = "/api/queue/remove"

SAMPLES_DIR_NAME = "sample"
TRAINING_STAGE = "Training"
# A save is taken after the next step, so a few steps without one means it never will be.
SAVE_MISSED_AFTER_STEPS = 3

_RUN_ID_PREFIX = "run:"
_QUEUE_ID_PREFIX = "queue:"
_LIVE_STATES = frozenset({"starting", "running"})
_LISTED_STATES: dict[str, ExternalJobStatus] = {
    "starting": "running",
    "running": "running",
    "paused": "paused",
}
_FINE_TUNE_KIND = "finetune"
_SPEED = re.compile(r"(\d+(?:\.\d+)?)\s*(s/it|it/s|s/step)")
# "<run>_e<epoch>_<prompt>_<round start>_<seed>[_s<strength>].<ext>": the round tells a Sample now
# apart from the epoch's own previews, which share its epoch.
_SAMPLE_ROUND = re.compile(r"_e\d{6}_\d{2}_(\d{14})_\d+(?:_s\d{3})?\.\w+$")

GONE_MESSAGE = "That Fizgig run has already ended."
SAVE_MISSED_MESSAGE = "Fizgig did not save a checkpoint, so the run keeps training."
SAVE_TIMEOUT_MESSAGE = "Timed out waiting for Fizgig to save a checkpoint."
STOP_TIMEOUT_MESSAGE = "Timed out waiting for Fizgig to stop the run."


def _text(source: Mapping[str, Any], key: str) -> str:
    value = source.get(key)
    return value.strip() if isinstance(value, str) else ""


def _mapping(source: Mapping[str, Any], key: str) -> Mapping[str, Any]:
    value = source.get(key)
    return value if isinstance(value, dict) else {}


def _dicts(value: Any) -> list[Mapping[str, Any]]:
    return [item for item in value if isinstance(item, dict)] if isinstance(value, list) else []


def _number(value: Any) -> float | None:
    """Fizgig passes its progress on as the text the trainer printed."""
    if isinstance(value, bool):
        return None
    if isinstance(value, int | float):
        return float(value)
    if isinstance(value, str):
        try:
            return float(value.strip())
        except ValueError:
            return None
    return None


def _count(value: Any) -> int | None:
    number = _number(value)
    return int(number) if number is not None and number >= 0 else None


def seconds_per_step(speed: Any) -> float | None:
    """From tqdm's rate, which flips to steps per second once a step takes under a second."""
    match = _SPEED.search(speed) if isinstance(speed, str) else None
    if match is None:
        return None
    rate = float(match.group(1))
    if rate <= 0:
        return None
    return 1.0 / rate if match.group(2) == "it/s" else rate


def _is_fine_tune(kind: str) -> bool:
    """As Fizgig's page tells: the kind is stored by key or by its label, worded per family."""
    return kind == _FINE_TUNE_KIND or "fine-tune" in kind.lower()


@dataclass(frozen=True)
class _Family:
    label: str
    # Takes Sample now / Save now; RefMod makes its mod in one go and never reads them.
    takes_requests: bool


@dataclass(frozen=True)
class _QueuedRun:
    id: str
    name: str
    family: str
    image_folder: str


@dataclass(frozen=True)
class _RunReport:
    """One read of /api/run: the current run (if any) and the queue behind it."""

    name: str = ""
    state: str = ""
    stage: str = ""
    family: str = ""
    fine_tune: bool = False
    output_dir: str = ""
    image_folder: str = ""
    # A run restored as paused after a restart has no history id, only its name.
    job_id: str = ""
    progress: Mapping[str, Any] = field(default_factory=dict)
    queue: tuple[_QueuedRun, ...] = ()
    queue_held_reason: str | None = None

    @classmethod
    def parse(cls, payload: Mapping[str, Any]) -> _RunReport:
        queue = _mapping(payload, "web_queue")
        name = _text(payload, "lora")
        return cls(
            name=name,
            state=_text(payload, "state"),
            stage=_text(payload, "stage"),
            family=_text(payload, "family"),
            fine_tune=_is_fine_tune(_text(_mapping(payload, "values"), "FAMILY_KIND")),
            output_dir=_text(payload, "output_dir"),
            image_folder=_text(payload, "image_folder"),
            job_id=_RUN_ID_PREFIX + (_text(payload, "history_id") or name),
            progress=_mapping(payload, "progress"),
            queue=tuple(
                _QueuedRun(
                    _text(item, "id"),
                    _text(item, "lora"),
                    _text(item, "family"),
                    _text(item, "image_folder"),
                )
                for item in _dicts(queue.get("items"))
                # Fizgig queues caption jobs in the same line; they carry a kind.
                if not item.get("kind") and _text(item, "id") and _text(item, "lora")
            ),
            queue_held_reason=(_text(queue, "reason") or None)
            if queue.get("held") is True
            else None,
        )

    @property
    def status(self) -> ExternalJobStatus | None:
        """None when no run is in the drawer: idle, finished, failed or moved."""
        return _LISTED_STATES.get(self.state) if self.name else None

    @property
    def step(self) -> int:
        return _count(self.progress.get("step")) or 0

    def is_live(self, job_id: str) -> bool:
        """Its `running` flag flickers between stages, so only the state counts."""
        return self.state in _LIVE_STATES and self.job_id == job_id

    def saves_on_stop(self, families: Mapping[str, _Family]) -> bool:
        """What Fizgig's own Save now button allows; a paused run keeps its saves anyway."""
        if self.state == "paused":
            return True
        family = families.get(self.family)
        takes_requests = family is None or family.takes_requests
        return self.stage == TRAINING_STAGE and takes_requests and not self.fine_tune


def _read_run(session: FizgigSession) -> _RunReport:
    return _RunReport.parse(session.get_json(RUN_PATH))


def _current_run(session: FizgigSession, name: str) -> _RunReport | None:
    """The run in the drawer under ``name``; a finished or queued run of that name is not it."""
    run = _read_run(session)
    return run if run.name == name and run.status is not None else None


def _parse_families(schema: dict[str, Any]) -> dict[str, _Family]:
    return {
        _text(family, "key"): _Family(
            label=_text(family, "display_name"), takes_requests=family.get("no_pause") is not True
        )
        for family in _dicts(schema.get("families"))
        if _text(family, "key")
    }


def _model_label(families: Mapping[str, _Family], key: str) -> str | None:
    family = families.get(key)
    return (family.label if family is not None and family.label else key) or None


def _dataset_fields(folder: str) -> dict[str, Any]:
    return {"dataset_folder": folder or None, "dataset_folder_name": path_leaf_name(folder)}


def _run_job(run: _RunReport, families: Mapping[str, _Family]) -> ExternalJobResponse | None:
    if run.status is None:
        return None
    progress = run.progress
    return ExternalJobResponse(
        provider="fizgig",
        id=run.job_id,
        name=run.name,
        status=run.status,
        step=run.step,
        total_steps=_count(progress.get("total_steps")) or None,
        seconds_per_step=seconds_per_step(progress.get("speed")),
        epoch=_count(progress.get("epoch")),
        total_epochs=_count(progress.get("total_epochs")),
        loss=_number(progress.get("loss")),
        info=_text(progress, "note") or run.stage or None,
        model=_model_label(families, run.family),
        stop_saves_checkpoint=run.saves_on_stop(families),
        **_dataset_fields(run.image_folder),
    )


def _queue_jobs(run: _RunReport, families: Mapping[str, _Family]) -> list[ExternalJobResponse]:
    return [
        ExternalJobResponse(
            provider="fizgig",
            id=_QUEUE_ID_PREFIX + item.id,
            name=item.name,
            status="queued",
            info=run.queue_held_reason,
            model=_model_label(families, item.family),
            **_dataset_fields(item.image_folder),
        )
        for item in run.queue
    ]


def _sample_inside_dir(sample_path: str, samples_dir: str | None) -> bool:
    if not sample_path or is_unc_path(sample_path):
        return False
    if not samples_dir:
        return True
    if is_unc_path(samples_dir):
        return False
    if os.name != "nt" and (looks_like_windows_path(samples_dir) or "\\" in samples_dir):
        sample = PureWindowsPath(sample_path)
        root = PureWindowsPath(samples_dir)
        return (
            ".." not in sample.parts
            and len(sample.parts) > len(root.parts)
            and tuple(p.lower() for p in sample.parts[: len(root.parts)])
            == tuple(p.lower() for p in root.parts)
        )
    try:
        resolved_root = Path(samples_dir).resolve(strict=False)
        resolved_sample = Path(sample_path).resolve(strict=False)
    except OSError:
        return False
    return resolved_sample.is_relative_to(resolved_root)


def _latest_step_checkpoint(output_dir: str, name: str) -> int | None:
    """The newest "<name>-step<step>.safetensors" a Save now wrote."""
    if not output_dir or is_unc_path(output_dir):
        return None
    pattern = re.compile(rf"^{re.escape(name)}-step(\d+)\.safetensors$")
    try:
        steps = [
            int(match.group(1))
            for entry in os.scandir(output_dir)
            if (match := pattern.match(entry.name)) is not None
        ]
    except OSError:
        return None
    return max(steps, default=None)


def _save_checkpoint(session: FizgigSession, run: _RunReport) -> bool:
    """Asks for a save after the next step and waits until it is written; False if the run
    ended meanwhile. Never stops a run whose save did not happen."""
    requested_at = run.step
    try:
        session.post_json(SAVE_NOW_PATH, {"what": "save"})
    except FizgigRefused as error:
        raise ExternalJobStopError(str(error)) from error

    deadline = time.monotonic() + SAVE_MAX_WAIT_SECONDS
    while time.monotonic() < deadline:
        time.sleep(STOP_POLL_INTERVAL_SECONDS)
        current = _read_run(session)
        if not current.is_live(run.job_id):
            return False
        saved = _latest_step_checkpoint(run.output_dir, run.name)
        saved_now = saved is not None and saved >= requested_at
        # Fizgig only moves on to the next step once the file is written.
        if saved_now and current.step > saved:
            return True
        if not saved_now and current.step >= requested_at + SAVE_MISSED_AFTER_STEPS:
            raise ExternalJobStopError(SAVE_MISSED_MESSAGE)
    raise ExternalJobStopError(SAVE_TIMEOUT_MESSAGE)


def _stop_run(session: FizgigSession, job_id: str) -> None:
    session.post_json(STOP_PATH, {})
    deadline = time.monotonic() + STOP_MAX_WAIT_SECONDS
    while time.monotonic() < deadline:
        if not _read_run(session).is_live(job_id):
            return
        time.sleep(STOP_POLL_INTERVAL_SECONDS)
    raise ExternalJobStopError(STOP_TIMEOUT_MESSAGE)


def _stop(
    session: FizgigSession,
    job_id: str,
    families: Callable[[FizgigSession], dict[str, _Family]],
) -> str:
    run = _read_run(session)

    if job_id.startswith(_QUEUE_ID_PREFIX):
        item_id = job_id.removeprefix(_QUEUE_ID_PREFIX)
        if not any(item.id == item_id for item in run.queue):
            raise ExternalJobStopError(GONE_MESSAGE)
        session.post_json(QUEUE_REMOVE_PATH, {"id": item_id})
        return "Removed from the Fizgig queue."

    if run.status is None or run.job_id != job_id:
        raise ExternalJobStopError(GONE_MESSAGE)

    if run.state == "paused" or not run.saves_on_stop(families(session)):
        _stop_run(session, job_id)
        return "Job stopped."

    if not _save_checkpoint(session, run):
        return "The run had already ended."
    _stop_run(session, job_id)
    return "Checkpoint saved and job stopped."


def _loss_steps(graph: Mapping[str, Any]) -> list[tuple[int, float]]:
    """From its loss graph's ``[step, epoch, loss, learning rate]`` rows."""
    raw_points = graph.get("points")
    steps = []
    for row in raw_points if isinstance(raw_points, list) else []:
        if not isinstance(row, list) or len(row) < 3:
            continue
        step, loss = _count(row[0]), _number(row[2])
        if step is not None and loss is not None:
            steps.append((step, loss))
    return steps


def _sample_round(item: Mapping[str, Any]) -> tuple[int, str]:
    match = _SAMPLE_ROUND.search(_text(item, "name"))
    return (_count(item.get("epoch")) or 0, match.group(1) if match else "")


def _strength_rank(item: Mapping[str, Any]) -> tuple[int, float]:
    """The full-strength preview first, then the strongest of a strength sweep."""
    strength = _number(item.get("strength"))
    return (1, 0.0) if strength is None else (0, strength)


def latest_samples(
    listing: Mapping[str, Any], *, samples_dir: str | None = None
) -> TrainingSamplesResponse:
    """The newest preview round, one sample per prompt."""
    items = [
        item
        for item in _dicts(listing.get("items"))
        if _sample_inside_dir(_text(item, "path"), samples_dir)
        and _count(item.get("idx")) is not None
        and Path(_text(item, "path")).suffix.lower() in MEDIA_EXTENSIONS
    ]
    if not items:
        return TrainingSamplesResponse(unit="epoch", available=True)

    newest = max(_sample_round(item) for item in items)
    chosen: dict[int, Mapping[str, Any]] = {}
    for item in items:
        if _sample_round(item) != newest:
            continue
        index = _count(item.get("idx")) or 0
        if index not in chosen or _strength_rank(item) > _strength_rank(chosen[index]):
            chosen[index] = item

    recorded = _mapping(listing, "epoch_prompts").get(str(newest[0]))
    prompts = recorded if isinstance(recorded, list) else []

    def prompt(index: int, item: Mapping[str, Any]) -> str:
        own = _text(item, "prompt")
        if own:
            return own
        fallback = prompts[index] if index < len(prompts) else ""
        return fallback if isinstance(fallback, str) else ""

    return TrainingSamplesResponse(
        samples=[
            TrainingSample(
                path=_text(item, "path"), name=_text(item, "name"), prompt=prompt(i, item)
            )
            for i, item in sorted(chosen.items())
        ],
        unit="epoch",
        position=newest[0],
        available=True,
    )


class FizgigTrainer:
    provider: Literal["fizgig"] = "fizgig"

    def __init__(
        self,
        *,
        tokens: FizgigTokenStore | None = None,
        settings: SettingsStore | None = None,
    ) -> None:
        self.tokens = tokens if tokens is not None else FizgigTokenStore()
        self._settings = settings
        self._families_lock = threading.Lock()
        self._families_cache: tuple[str, dict[str, _Family]] | None = None

    def _base_url(self) -> str | None:
        return self._settings.effective().fizgig_base_url if self._settings is not None else None

    def _families(self, session: FizgigSession) -> dict[str, _Family]:
        token = session.server_token
        with self._families_lock:
            if self._families_cache is not None and self._families_cache[0] == token:
                return self._families_cache[1]

        try:
            schema = session.get_json(SCHEMA_PATH)
        except FizgigUnavailable, FizgigRefused:
            return {}
        families = _parse_families(schema)
        with self._families_lock:
            self._families_cache = (token, families)
        return families

    def fetch_active_jobs(self) -> TrainerSnapshot:
        try:
            with FizgigSession(base_url=self._base_url(), tokens=self.tokens) as session:
                run = _read_run(session)
                listed = run.status is not None or bool(run.queue)
                families = self._families(session) if listed else {}
        except FizgigUnavailable, FizgigRefused:
            return TrainerSnapshot("fizgig", available=False)

        jobs = [job for job in [_run_job(run, families)] if job is not None]
        return TrainerSnapshot("fizgig", available=True, jobs=jobs + _queue_jobs(run, families))

    def stop_job(self, job_id: str) -> ExternalJobStopResponse:
        try:
            with FizgigSession(
                FIZGIG_CONTROL_TIMEOUT_SECONDS, base_url=self._base_url(), tokens=self.tokens
            ) as session:
                message = _stop(session, job_id, self._families)
        except (FizgigUnavailable, FizgigRefused) as error:
            raise ExternalJobStopError(str(error)) from error
        return ExternalJobStopResponse(success=True, message=message)

    def list_samples(self, name: str) -> TrainingSamplesResponse:
        """Only the current run's: a queued or finished run of the same name shows none."""
        try:
            with FizgigSession(base_url=self._base_url(), tokens=self.tokens) as session:
                run = _current_run(session, name)
                if run is None or not run.output_dir or is_unc_path(run.output_dir):
                    return TrainingSamplesResponse(unit="epoch", available=True)
                samples_dir = os.path.join(run.output_dir, SAMPLES_DIR_NAME)
                listing = session.get_json(SAMPLES_PATH, dir=samples_dir, run=name)
        except FizgigUnavailable, FizgigRefused:
            return TrainingSamplesResponse(unit="epoch", available=False)
        return latest_samples(listing, samples_dir=samples_dir)

    def loss_history(self, name: str) -> TrainingLossResponse:
        """Only the current run's, as its samples are."""
        try:
            with FizgigSession(
                FIZGIG_LOSS_TIMEOUT_SECONDS, base_url=self._base_url(), tokens=self.tokens
            ) as session:
                if _current_run(session, name) is None:
                    return TrainingLossResponse(available=True)
                graph = session.get_json(LOSS_PATH, live="1")
        except FizgigUnavailable, FizgigRefused:
            return TrainingLossResponse(available=False)
        return TrainingLossResponse(points=loss_points(_loss_steps(graph)), available=True)
