"""Renders a story's prompts with ComfyUI: several as a job in line, a single one right away.

Both read the saved project when a prompt's turn comes, so edits made while it waited count.
"""

from __future__ import annotations

import os
import threading
import time
import uuid
from collections import defaultdict
from collections.abc import Collection, Generator, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING

import httpx
from pydantic import BaseModel

from dataforge.assets.claims import ClaimRegistry
from dataforge.assets.constants import STUDIO_TAKE_SUFFIX
from dataforge.assets.numbered_files import NameConflict
from dataforge.assets.project_files import new_id, now_iso
from dataforge.engine.direct import DirectPrepared, DirectRunContext
from dataforge.engine.messages import count_stats
from dataforge.engine.model import ACTIVE_STATUSES, Job
from dataforge.engine.operation import (
    DirectLimits,
    Operation,
    PlanContext,
    RunContext,
    RunResult,
    RunStats,
    Scope,
    Verdict,
)
from dataforge.engine.runner import CANCELLED, StepSnapshot
from dataforge.engine.wire import JobStatus, OperationPlan, run_progress_payload
from dataforge.modules.generation.generator import GenerationRun, RunRecord
from dataforge.modules.generation.generator import Generator as ComfyGenerator
from dataforge.modules.generation.operations.generate import load_generation, seed_for, start_file
from dataforge.modules.generation.references import reference_files, without_empty_loaders
from dataforge.modules.studio.constants import STUDIO_SOURCE_SLOT
from dataforge.modules.studio.failures import forget_failure, record_failure
from dataforge.modules.studio.project import read_saved_project
from dataforge.modules.studio.recipe import (
    caption_text,
    plugged_references,
    preset_shape,
    prompt_as_written,
    recipe_of,
    sent_text,
    workflow_of,
)
from dataforge.modules.studio.sending import mention_tags
from dataforge.modules.studio.takes import read_takes, take_names, takes_folder
from dataforge.modules.studio.wire import (
    StudioProject,
    StudioPrompt,
    StudioRecipe,
    StudioRender,
    StudioRenderSettings,
    StudioTakePrompt,
    StudioTakeRecord,
)
from dataforge.platform.comfy.client import (
    COMFY_TRANSFER_TIMEOUT_SECONDS,
    ComfyDownloadCancelled,
    ComfyError,
    ComfyUnavailableError,
    open_comfy_client,
    upload_media,
)
from dataforge.platform.comfy.execution import ComfyRunCancelled
from dataforge.platform.comfy.progress import StepProgress, StepSession, watch_step_progress
from dataforge.platform.comfy.sampling_plan import SamplingPlan
from dataforge.platform.comfy.workflows import (
    ComfyWorkflow,
    ComfyWorkflowError,
    resolve_custom_inputs,
)
from dataforge.platform.wire import ComfyInputValue

if TYPE_CHECKING:
    from dataforge.engine.manager import JobManager

STUDIO_RENDER_OPERATION_ID = "studio_render"
STUDIO_PROMPT_OPERATION_ID = "studio_prompt"


def prompt_label(project: StudioProject, prompt: StudioPrompt) -> str:
    ids = [item.id for item in project.items if item.type == "prompt"]
    return prompt.title.strip() or f"Prompt {ids.index(prompt.id) + 1}"


def _find_prompt(project: StudioProject, prompt_id: str) -> StudioPrompt | None:
    """None for a prompt that is gone or has no text to send."""
    for item in project.items:
        if item.type == "prompt" and item.id == prompt_id:
            return item if item.text.strip() else None
    return None


def _is_unreachable(error: Exception) -> bool:
    return isinstance(error, ComfyUnavailableError) or isinstance(
        error.__cause__, ComfyUnavailableError
    )


@dataclass(frozen=True)
class _Submission:
    """One prompt, ready to be sent as often as takes are asked for."""

    workflow: ComfyWorkflow
    text: str
    caption: str | None
    values: dict[str, ComfyInputValue]
    media_ref: str | None
    reference_refs: dict[str, str]
    recipe: StudioRecipe
    written: StudioTakePrompt


class _Ended(BaseModel):
    """Stands in the details of a single run whose prompt is done."""


@dataclass
class _Announcer:
    """Tells every open window where a prompt's render stands."""

    ctx: RunContext
    operation_id: str
    state: StudioRender
    _lock: threading.Lock = field(default_factory=threading.Lock)
    _stepped_in_take: bool = field(default=False)

    def _publish_unlocked(self, status: JobStatus, *, error: str | None = None) -> None:
        state = self.state
        if isinstance(self.ctx, DirectRunContext):
            # Its run goes on for a moment, in which nobody should take it for one under way.
            self.ctx.update_details(state if status == "running" else _Ended())
        self.ctx.events.publish(
            run_progress_payload(
                kind="render",
                id=self.ctx.run_id,
                operation=self.operation_id,
                revision=self.ctx.revisions.next(),
                status=status,
                folder=str(takes_folder(Path(state.project_path))),
                target=state.prompt_id,
                progress=state.step / state.steps if state.step and state.steps else None,
                error=error,
                render=state.model_dump(),
            )
        )

    def publish(self, status: JobStatus, *, error: str | None = None) -> None:
        with self._lock:
            self._publish_unlocked(status, error=error)

    def next_take(self) -> None:
        """Clear the finished take's steps before the next take of the same prompt begins."""
        with self._lock:
            self._stepped_in_take = False
            self.state = self.state.model_copy(
                update={
                    "running": True,
                    "started_at": self.state.started_at or now_iso(),
                    "step": None,
                    "steps": None,
                }
            )
            self._publish_unlocked("running")

    def started(self) -> bool:
        """Mark the prompt running when ComfyUI starts it, unless a step already arrived."""
        with self._lock:
            if self._stepped_in_take:
                return False
            if not self.state.running or self.state.step is not None:
                self.state = self.state.model_copy(
                    update={
                        "running": True,
                        "started_at": self.state.started_at or now_iso(),
                        "step": None,
                        "steps": None,
                    }
                )
                self._publish_unlocked("running")
            return True

    def stepped(self, update: StepProgress) -> None:
        with self._lock:
            self._stepped_in_take = True
            self.state = self.state.model_copy(
                update={
                    "running": True,
                    "started_at": self.state.started_at or now_iso(),
                    "step": update.step,
                    "steps": update.steps,
                }
            )
            if self.ctx.on_step is not None:
                self.ctx.on_step(
                    StepSnapshot(
                        step=update.step,
                        steps=update.steps,
                        seconds_per_step=update.seconds_per_step,
                        updated_at=update.updated_at,
                        remaining_seconds=update.remaining_seconds,
                        item_seconds=update.item_seconds,
                    )
                )
            self._publish_unlocked("running")


class _StudioRun:
    """One job or single render: its connection to ComfyUI and what it has made so far."""

    def __init__(
        self,
        ctx: RunContext,
        operation_id: str,
        settings: StudioRenderSettings,
        client: httpx.Client,
    ) -> None:
        project_path = Path(settings.project_path)
        self.prompt_ids = settings.prompt_ids
        self.ctx = ctx
        self.operation_id = operation_id
        self.project_path = project_path
        self.folder = takes_folder(project_path)
        self.client = client
        self.done = 0
        self.stats: dict[str, int] = {"total": len(settings.prompt_ids)}
        self.results: list[dict[str, object]] = []
        self._tag = uuid.uuid4().hex[:8]
        #: ComfyUI's names for the files it has, which prompts share.
        self._uploaded: dict[tuple[Path, int, int], str] = {}
        #: Per-preset step memory across prompts and takes in this Studio render.
        self._step_sessions: dict[str, StepSession] = {}

    def _count(self, status: str) -> None:
        self.stats[status] = self.stats.get(status, 0) + 1

    def _upload(self, name: str, path: Path) -> str:
        try:
            stat = path.stat()
            key = (path, stat.st_mtime_ns, stat.st_size)
            if key not in self._uploaded:
                number = len(self._uploaded) + 1
                self._uploaded[key] = upload_media(
                    self.client,
                    path,
                    name=f"{self._tag}_ref{number:03d}{path.suffix.lower()}",
                )
        except ComfyUnavailableError:
            raise
        except (OSError, ComfyError) as exc:
            raise ValueError(f"{name} was not uploaded: {exc}") from exc
        return self._uploaded[key]

    def _prepare(self, project: StudioProject, prompt: StudioPrompt) -> _Submission:
        """Raises ``ValueError`` or ``ComfyWorkflowError`` with what to do about it."""
        story_folder = self.project_path.parent
        workflow = load_generation(workflow_of(project, prompt).preset, None)
        if workflow.prompt_node is None:
            raise ValueError(f'The preset "{workflow.preset}" takes no prompt.')
        shape = preset_shape(workflow)
        plugged = plugged_references(prompt, shape, project.references)
        recipe = recipe_of(project, prompt, shape, story_folder)
        for reference in plugged.values():
            if not (story_folder / reference.file).is_file():
                raise ValueError(f"{reference.name}: {reference.file} is no longer there.")

        paths = {name: str(story_folder / entry.file) for name, entry in plugged.items()}
        start = start_file(workflow, paths.pop(STUDIO_SOURCE_SLOT, None))
        files = reference_files(workflow, paths)
        run = without_empty_loaders(
            self.client, workflow, files, source=start is not None, remedy="Plug one in."
        )
        as_tags = workflow_of(project, prompt).mentions == "tag"
        tags = mention_tags(run, plugged, story_folder) if as_tags else {}
        return _Submission(
            workflow=run,
            text=sent_text(project, prompt, tags),
            caption=caption_text(project, prompt) if project.output.caption else None,
            values=resolve_custom_inputs(workflow, recipe.inputs),
            media_ref=None if start is None else self._upload("The start file", start),
            reference_refs={name: self._upload(name, path) for name, path in files.items()},
            recipe=recipe,
            written=prompt_as_written(project, prompt),
        )

    def _submit(
        self,
        project: StudioProject,
        prompt: StudioPrompt,
        label: str,
        submission: _Submission,
        announcer: _Announcer,
        written: list[Path],
    ) -> None:
        """Files land in ``written`` as published, so a later failure still reports them."""
        began = time.monotonic()

        def on_running() -> None:
            nonlocal began
            if announcer.started():
                began = time.monotonic()

        session = self._step_sessions.setdefault(submission.workflow.preset, StepSession())

        @contextmanager
        def listen(client_id: str, plan: SamplingPlan | None) -> Generator[None]:
            nonlocal began
            began = time.monotonic()
            with watch_step_progress(
                client_id,
                announcer.stepped,
                settings=self.ctx.settings,
                plan=plan,
                session=session,
            ):
                yield

        generator = ComfyGenerator(
            self.folder,
            submission.workflow,
            names=take_names(project, prompt),
            should_cancel=self.ctx.should_cancel,
            acquire_slot=self.ctx.slot,
            changes=self.ctx.changes,
            run_id=self.ctx.run_id,
            on_running=on_running,
            listen=listen,
        )
        taken = [
            take.record.number
            for take in read_takes(self.project_path, project.id)
            if take.record.prompt_id == prompt.id
        ]
        # The files of a prompt are numbered through, whatever they were called at the time.
        generator.next_number = max([generator.next_number - 1, *taken]) + 1

        for index in range(project.output.takes):
            if index > 0:
                self._report(prompt.id, label)
                announcer.next_take()
            seed = seed_for(submission.recipe.seed, index, bool(submission.workflow.seed_nodes))

            def record(number: int, seed: int | None = seed) -> bytes:
                return (
                    StudioTakeRecord(
                        id=new_id(),
                        project_id=project.id,
                        prompt_id=prompt.id,
                        number=number,
                        created_at=now_iso(),
                        seconds=round(time.monotonic() - began, 1),
                        seed=seed,
                        text=submission.text,
                        recipe=submission.recipe,
                        prompt=submission.written,
                    )
                    .model_dump_json(indent=2)
                    .encode("utf-8")
                )

            made = len(written)
            generator.run_once(
                self.client,
                index + 1,
                GenerationRun(
                    prompt_text=submission.text,
                    custom_values=submission.values,
                    caption_text=submission.caption,
                    seed=seed,
                    media_ref=submission.media_ref,
                    reference_refs=submission.reference_refs,
                    record=RunRecord(STUDIO_TAKE_SUFFIX, record),
                ),
                written,
            )
            note = f"Seed {seed}" if seed is not None else None
            self.results.extend(generator.success_row(path, [note]) for path in written[made:])

    def _fail(self, project_id: str, prompt_id: str, label: str, status: str, message: str) -> None:
        self._count(status)
        self.results.append(
            {
                "path": str(self.folder / prompt_id),
                "name": label,
                "status": status,
                "message": message,
            }
        )
        record_failure(self.ctx.db, project_id, prompt_id, message)

    def render_all(self) -> None:
        """Stops at a cancel. Raises ``ComfyUnavailableError`` when ComfyUI does not answer."""
        for prompt_id in self.prompt_ids:
            if self.ctx.should_cancel() or not self._render(prompt_id):
                self.stats[CANCELLED] = len(self.prompt_ids) - self.done
                return

    def _report(self, prompt_id: str, label: str) -> None:
        if self.ctx.on_progress is not None:
            total = len(self.prompt_ids)
            self.ctx.on_progress(prompt_id, label, self.done, total, dict(self.stats))

    def _finish(self, announcer: _Announcer, status: JobStatus, error: str | None = None) -> None:
        """Counted first: whoever hears that a prompt is done asks what is still in line."""
        self.done += 1
        self._report("", "")
        announcer.publish(status, error=error)

    def _render(self, prompt_id: str) -> bool:
        """False when it was cancelled."""
        announcer = _Announcer(
            self.ctx,
            self.operation_id,
            StudioRender(
                project_path=str(self.project_path), prompt_id=prompt_id, run_id=self.ctx.run_id
            ),
        )
        project = read_saved_project(self.project_path, claims=self.ctx.claims)
        prompt = _find_prompt(project, prompt_id)
        if prompt is None:
            self._count("skipped")
            self._finish(announcer, "cancelled")
            return True

        label = prompt_label(project, prompt)
        self._report(prompt_id, label)
        try:
            submission = self._prepare(project, prompt)
            self._submit(project, prompt, label, submission, announcer, [])
        except ComfyRunCancelled, ComfyDownloadCancelled:
            announcer.publish("cancelled")
            return False
        except (ComfyError, ComfyWorkflowError, ValueError, OSError, NameConflict) as exc:
            message = str(exc) or type(exc).__name__
            if isinstance(exc, ComfyUnavailableError):
                message = f"ComfyUI is not reachable: {exc}"
            status = "write_error" if isinstance(exc, OSError | NameConflict) else "comfy_error"
            self._fail(project.id, prompt_id, label, status, message)
            self._finish(announcer, "failed", message)
            if _is_unreachable(exc):
                raise ComfyUnavailableError(message) from exc
            return True

        self._count("success")
        forget_failure(self.ctx.db, project.id, prompt_id)
        self._finish(announcer, "completed")
        return True


def _render_prompts(
    operation_id: str, ctx: RunContext, settings: StudioRenderSettings
) -> RunResult:
    folder = takes_folder(Path(settings.project_path))
    folder.mkdir(exist_ok=True)
    ctx.changes.sweep(folder)
    with open_comfy_client(COMFY_TRANSFER_TIMEOUT_SECONDS, settings=ctx.settings) as client:
        run = _StudioRun(ctx, operation_id, settings, client)
        run.render_all()
    return RunResult(
        total=len(settings.prompt_ids), processed=run.done, stats=run.stats, results=run.results
    )


def _prepare_render(
    ctx: RunContext, _scope: Scope, settings: StudioRenderSettings
) -> StudioRenderSettings:
    """Refuses a project that cannot be read, also when a waiting job's turn comes."""
    read_saved_project(Path(settings.project_path), claims=ctx.claims)
    return settings


def _prepare_prompt(
    ctx: RunContext, scope: Scope, settings: StudioRenderSettings
) -> DirectPrepared:
    return DirectPrepared(
        payload=_prepare_render(ctx, scope, settings),
        details=StudioRender(
            project_path=settings.project_path,
            prompt_id=settings.prompt_ids[0],
            run_id=ctx.run_id,
        ),
    )


def _plan_render(_ctx: PlanContext, _scope: Scope, settings: StudioRenderSettings) -> OperationPlan:
    count = len(settings.prompt_ids)
    return OperationPlan(action_count=count, makes=count, generates=True)


def _render_verdict(stats: RunStats, _generates: bool) -> Verdict:
    """A failed prompt says so in its row; the renders waiting behind it still run."""
    failed = count_stats(stats, "comfy_error", "write_error")
    if not failed:
        return Verdict(status="completed")
    return Verdict(
        status="completed",
        warning=(
            "1 prompt failed. Its row in Studio says why."
            if failed == 1
            else f"{failed} prompts failed. Their rows in Studio say why."
        ),
    )


STUDIO_RENDER_OPERATION: Operation[StudioRenderSettings] = Operation(
    id=STUDIO_RENDER_OPERATION_ID,
    label="Render prompts",
    settings=StudioRenderSettings,
    plan=_plan_render,
    prepare=_prepare_render,
    run=lambda ctx, _scope, settings, _prepared: _render_prompts(
        STUDIO_RENDER_OPERATION_ID, ctx, settings
    ),
    verdict=_render_verdict,
    needs="comfy",
    generates=lambda _settings: True,
    in_menus=False,
    thread_prefix="studio-render",
)

#: Takes ComfyUI's next turn instead of waiting behind the folder's jobs.
STUDIO_PROMPT_OPERATION: Operation[StudioRenderSettings] = Operation(
    id=STUDIO_PROMPT_OPERATION_ID,
    label="Render prompt",
    settings=StudioRenderSettings,
    plan=_plan_render,
    prepare=_prepare_prompt,
    run=lambda ctx, _scope, settings, _prepared: _render_prompts(
        STUDIO_PROMPT_OPERATION_ID, ctx, settings
    ),
    verdict=_render_verdict,
    needs="comfy",
    generates=lambda _settings: True,
    direct=DirectLimits(active=None, per_target=None),
    thread_prefix="studio-prompt",
)


def _same_path(first: object, second: Path) -> bool:
    return isinstance(first, str) and os.path.normcase(first) == os.path.normcase(str(second))


def _single_runs(project_path: Path, engine: JobManager) -> list[StudioRender]:
    runs = engine.list_direct(STUDIO_PROMPT_OPERATION_ID)
    return [
        run.details
        for run in reversed(runs)
        if run.status in ACTIVE_STATUSES
        and isinstance(run.details, StudioRender)
        and _same_path(run.details.project_path, project_path)
    ]


def _render_jobs(project_path: Path, engine: JobManager) -> Iterator[tuple[Job, list[str]]]:
    """Each active render job of the project and the prompts it has left."""
    for job in engine.active_jobs():
        settings = job.settings or {}
        if job.job_type != STUDIO_RENDER_OPERATION_ID or not _same_path(
            settings.get("project_path"), project_path
        ):
            continue
        left = StudioRenderSettings.model_validate(settings).prompt_ids[job.processed :]
        yield job, left


def active_renders(project_path: Path, *, engine: JobManager) -> list[StudioRender]:
    """Every prompt of the project that is waiting or being rendered, single ones first."""
    renders = _single_runs(project_path, engine)
    for job, prompt_ids in _render_jobs(project_path, engine):
        current = job.current_file if job.status == "running" else None
        renders += [
            StudioRender(
                project_path=str(project_path),
                prompt_id=prompt_id,
                run_id=job.id,
                running=prompt_id == current,
                started_at=job.started_at if prompt_id == current else None,
                step=job.step if prompt_id == current else None,
                steps=job.steps if prompt_id == current else None,
            )
            for prompt_id in prompt_ids
        ]
    return renders


def start_renders(
    project_path: Path,
    prompt_ids: Collection[str],
    *,
    engine: JobManager,
    claims: ClaimRegistry,
) -> list[StudioRender]:
    """Render these prompts, except the ones that are waiting already.

    In story order, but workflow by workflow, as changing models can take longer than a render.
    """
    project = read_saved_project(project_path, claims=claims)
    waiting = {render.prompt_id for render in active_renders(project_path, engine=engine)}
    by_workflow: defaultdict[str, list[str]] = defaultdict(list)
    for item in project.items:
        if item.id in prompt_ids and item.id not in waiting:
            prompt = _find_prompt(project, item.id)
            if prompt is not None:
                by_workflow[prompt.workflow_id].append(prompt.id)
    chosen = [prompt_id for group in by_workflow.values() for prompt_id in group]
    if chosen:
        folder = takes_folder(project_path)
        folder.mkdir(exist_ok=True)
        settings = StudioRenderSettings(project_path=str(project_path), prompt_ids=chosen)
        if len(chosen) == 1:
            engine.start_direct(STUDIO_PROMPT_OPERATION_ID, folder, settings)
        else:
            engine.start(STUDIO_RENDER_OPERATION_ID, Scope(folder=folder), settings)
    return active_renders(project_path, engine=engine)


def stop_renders(project_path: Path, *, engine: JobManager) -> None:
    """The prompt ComfyUI is on, and everything waiting behind it."""
    for run_id in {render.run_id for render in active_renders(project_path, engine=engine)}:
        engine.cancel(run_id)
