"""Runs ComfyUI workflows that make new files, for Generate and showcases."""

from __future__ import annotations

import json
import re
import uuid
from collections.abc import Generator as AbstractGenerator
from collections.abc import Mapping
from contextlib import ExitStack, contextmanager
from dataclasses import dataclass, field
from pathlib import Path

import httpx
from PIL import Image, UnidentifiedImageError

from dataforge.assets.changes import Changes, Direction, FileChange
from dataforge.assets.claims import ClaimActivity, MediaBusyError
from dataforge.assets.constants import (
    COMFY_CANDIDATE_SUFFIXES,
    IMAGE_EXTENSIONS,
    MOTION_EXTENSIONS,
    STAGING_DIR_NAME,
)
from dataforge.assets.numbered_files import (
    NameConflict,
    name_is_free,
    next_number,
    number_of,
    numbered_stem,
    temporary_file,
)
from dataforge.assets.probe.video_frames import validate_candidate_media
from dataforge.engine.operation import RunResult, SlotAcquirer
from dataforge.engine.runner import CANCELLED, ShouldCancel
from dataforge.modules.captions.files import encode_caption_bytes
from dataforge.modules.captions.wire import CaptionSidecarExtension
from dataforge.modules.generation.constants import MAX_COMFY_GENERATE_PREFIX_LENGTH
from dataforge.platform.comfy.client import (
    ComfyDownloadCancelled,
    ComfyError,
    ComfyUnavailableError,
    download_view_to,
    submit_prompt,
)
from dataforge.platform.comfy.execution import ComfyGate, ComfyRunCancelled, await_outputs, gpu_slot
from dataforge.platform.comfy.lora_chain import LoraRef, with_loras
from dataforge.platform.comfy.settings import get_comfy_media_timeout
from dataforge.platform.comfy.workflows import ComfyWorkflow, build_comfy_prompt
from dataforge.platform.wire import ComfyInputValue

# Omit ``cancelled`` and a cancelled run looks complete.
PROCESSED_STAT_KEYS = ("success", "comfy_error", "write_error")

#: Same range as the editor's fills.
SEED_LIMIT = 2**32

#: Anything else may write a clip and gets the video timeout.
_STILL_OUTPUT_CLASSES = frozenset({"SaveImage", "PreviewImage", "SaveImageWebsocket"})

#: A start file's kind, as the gallery tells them apart; one the loader cannot read fails with
#: ComfyUI's own error.
START_FILE_EXTENSIONS = {"image": IMAGE_EXTENSIONS, "video": MOTION_EXTENSIONS}

#: Characters Windows refuses in a name.
_UNSAFE_NAME = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
#: Characters forbidden in the job-sheet prefix validator (control chars include DEL 0x7f).
_UNSAFE_PLAN_PREFIX = re.compile(r'[<>:"/\\|?*\x00-\x1f\x7f]')


def name_prefix_for(preset: str, name_prefix: str) -> str:
    return name_prefix.strip() or preset


def validate_plan_prefix(prefix: str) -> str | None:
    """Job-sheet prefix validation shared by ``comfy_run`` and ``comfy_showcase`` plans."""
    trimmed = prefix.strip()
    if not trimmed:
        return None
    if len(trimmed) > MAX_COMFY_GENERATE_PREFIX_LENGTH:
        return f"The prefix can be at most {MAX_COMFY_GENERATE_PREFIX_LENGTH} characters."
    if _UNSAFE_PLAN_PREFIX.search(trimmed) or trimmed.startswith(".") or trimmed.endswith("."):
        return 'The prefix cannot contain < > : " / \\ | ? * or start/end with a dot.'
    return None


def generation_result(raw: dict[str, object]) -> RunResult:
    """Convert a generation job dict into a :class:`RunResult`."""
    raw_total = raw.get("total")
    raw_processed = raw.get("processed")
    raw_stats = raw.get("stats")
    raw_results = raw.get("results")
    return RunResult(
        total=raw_total if isinstance(raw_total, int) else 0,
        processed=raw_processed if isinstance(raw_processed, int) else 0,
        stats=dict(raw_stats) if isinstance(raw_stats, dict) else {},
        results=list(raw_results) if isinstance(raw_results, list) else [],
    )


def validate_name_prefix(prefix: str) -> None:
    if not prefix:
        raise ValueError("Choose a file name prefix.")
    if len(prefix) > MAX_COMFY_GENERATE_PREFIX_LENGTH:
        raise ValueError(
            f"The file name prefix can be at most {MAX_COMFY_GENERATE_PREFIX_LENGTH} characters."
        )
    if _UNSAFE_NAME.search(prefix) or prefix.startswith(".") or prefix.endswith((".", " ")):
        raise ValueError(
            'The file name prefix cannot contain < > : " / \\ | ? *, start with a dot, or end '
            "with a dot or space."
        )


def refuse_staging_folder(folder: Path) -> None:
    if not folder.is_dir():
        raise ValueError(f"Folder not found: {folder}")
    if folder.name == STAGING_DIR_NAME:
        raise ValueError(
            "This is a staging folder, which holds candidates for review. Generate into the "
            "dataset folder above it instead."
        )


def _check_output(temp_path: Path, suffix: str) -> None:
    if suffix in MOTION_EXTENSIONS:
        try:
            validate_candidate_media(temp_path, suffix=suffix)
        except ValueError as error:
            raise ComfyError(str(error)) from error
        return

    try:
        with Image.open(temp_path) as opened:
            opened.load()
    except (OSError, UnidentifiedImageError, Image.DecompressionBombError) as exc:
        raise ComfyError(f"ComfyUI returned something that is not an image: {exc}") from exc


@dataclass(frozen=True)
class GenerationRun:
    """What one submission writes into the graph."""

    #: Empty runs the graph's saved prompt.
    prompt_text: str
    custom_values: Mapping[str, ComfyInputValue]
    #: Written beside every file it makes; None writes none.
    caption_text: str | None
    seed: int | None
    #: The uploaded start file, for a preset with a source loader.
    media_ref: str | None = None
    loras: tuple[LoraRef, ...] = ()
    model_outputs: Mapping[str, int] = field(default_factory=dict)
    #: Runs instead of the generator's own, with the same output node.
    workflow: ComfyWorkflow | None = None


@dataclass
class RunOutcome:
    #: Published before any failure, so they are reported too.
    written: list[Path]
    #: ``success``, ``cancelled`` or a failure stat key.
    status: str
    message: str | None = None


@contextmanager
def open_numbered_change(
    folder: Path,
    prefix: str,
    suffix: str,
    first: int,
    activity: ClaimActivity,
    *,
    direction: Direction = "create",
    caption_ext: CaptionSidecarExtension | None = None,
    changes: Changes,
    run_id: str | None = None,
) -> AbstractGenerator[tuple[Path, Path | None, FileChange]]:
    """Reserve the first free numbered filename and open a :class:`FileChange` covering it."""
    number = first
    for _ in range(1000):
        if name_is_free(folder, prefix, number):
            stem = numbered_stem(prefix, number)
            destination = folder / f"{stem}{suffix}"
            caption_path = folder / f"{stem}{caption_ext}" if caption_ext is not None else None
            claim_paths = [destination, caption_path] if caption_path is not None else [destination]
            try:
                with changes.begin(
                    claim_paths, activity, run_id=run_id, direction=direction
                ) as change:
                    if not name_is_free(folder, prefix, number):
                        number += 1
                        continue
                    yield destination, caption_path, change
                    return
            except MediaBusyError:
                pass
        number += 1
    raise NameConflict(f'No free file name was found after "{numbered_stem(prefix, first)}".')


class Generator:
    """Submits runs of one workflow and publishes what each writes, numbered in order."""

    def __init__(
        self,
        folder: Path,
        workflow: ComfyWorkflow,
        *,
        prefix: str,
        should_cancel: ShouldCancel | None,
        acquire_slot: SlotAcquirer | None = None,
        changes: Changes,
        comfy_gate: ComfyGate | None = None,
        run_id: str | None = None,
    ) -> None:
        self.folder = folder
        self.workflow = workflow
        self.prefix = prefix
        self.should_cancel = should_cancel
        self.acquire_slot = acquire_slot
        self.changes = changes
        self.comfy_gate = comfy_gate if comfy_gate is not None else ComfyGate()
        self.run_id = run_id
        self.job_tag = uuid.uuid4().hex[:8]
        self.client_id = uuid.uuid4().hex
        self.next_number = next_number(folder, prefix)
        #: Why a published file got no caption, by path.
        self.caption_failures: dict[Path, str] = {}
        output_class = workflow.prompt[workflow.output_node]["class_type"]
        self.timeout = get_comfy_media_timeout(
            "image" if output_class in _STILL_OUTPUT_CLASSES else "video"
        )

    def build_prompt(self, index: int, run: GenerationRun) -> dict[str, object]:
        workflow = run.workflow or self.workflow
        prompt = build_comfy_prompt(
            workflow,
            media_ref=run.media_ref,
            filename_prefix=f"DataForge/{self.job_tag}/{self.prefix}_{index:05d}",
            seed=run.seed,
            # Empty means run the graph as saved.
            prompt_text=run.prompt_text or None,
            custom_values=run.custom_values,
        )
        return with_loras(workflow, prompt, run.loras, run.model_outputs)

    def run_once(
        self, client: httpx.Client, index: int, run: GenerationRun, written: list[Path]
    ) -> None:
        """Files land in ``written`` as published, so a later failure still reports them."""
        prompt = self.build_prompt(index, run)

        with ExitStack() as stack:
            if self.acquire_slot is not None:
                stack.enter_context(self.acquire_slot("comfy"))
                if self.should_cancel and self.should_cancel():
                    raise ComfyRunCancelled
            stack.enter_context(gpu_slot(self.should_cancel, gate=self.comfy_gate))
            prompt_id = submit_prompt(client, prompt, client_id=self.client_id)
            refs = await_outputs(
                client,
                prompt_id,
                output_node=self.workflow.output_node,
                timeout=self.timeout,
                should_cancel=self.should_cancel,
            )

        # Checked for the whole batch first, so a bad format writes none of it.
        suffixes = [Path(ref["filename"]).suffix.lower() for ref in refs]
        for suffix in suffixes:
            if suffix not in COMFY_CANDIDATE_SUFFIXES:
                allowed = ", ".join(COMFY_CANDIDATE_SUFFIXES)
                raise ComfyError(
                    f'The workflow returned a "{suffix}" file, which DataForge does not '
                    f"save. Set the output node's format to one of {allowed}."
                )

        for ref, suffix in zip(refs, suffixes, strict=True):
            written.append(self._save(client, ref, suffix, run.caption_text))

    def _save(
        self, client: httpx.Client, ref: dict[str, str], suffix: str, caption_text: str | None
    ) -> Path:
        caption_ext = _caption_extension(caption_text) if caption_text else None
        direction: Direction = "replace" if caption_text else "create"
        with open_numbered_change(
            self.folder,
            self.prefix,
            suffix,
            self.next_number,
            "generate",
            direction=direction,
            caption_ext=caption_ext,
            changes=self.changes,
            run_id=self.run_id,
        ) as (destination, caption_path, change):
            with temporary_file(self.folder) as temp_path:
                download_view_to(client, ref, temp_path, should_cancel=self.should_cancel)
                _check_output(temp_path, suffix)
                change.create(
                    destination,
                    temp_path,
                    rollback_on_abort=caption_path is not None,
                )

            if caption_path is not None and caption_text:
                caption_bytes = encode_caption_bytes(caption_text, trailing_newline=True)
                try:
                    change.write(caption_path, caption_bytes, commit_point=True)
                except OSError as exc:
                    self.caption_failures[destination] = f"No caption written: {exc}"

        self.next_number = number_of(destination) + 1
        return destination

    def attempt(self, client: httpx.Client, index: int, run: GenerationRun) -> RunOutcome:
        """One run, its failure caught and classified."""
        written: list[Path] = []
        try:
            self.run_once(client, index, run, written)
        except ComfyRunCancelled, ComfyDownloadCancelled:
            return RunOutcome(written, CANCELLED)
        except ComfyUnavailableError as exc:
            return RunOutcome(written, "comfy_error", f"ComfyUI is not reachable: {exc}")
        except ComfyError as exc:
            return RunOutcome(written, "comfy_error", str(exc))
        except (OSError, NameConflict) as exc:
            return RunOutcome(written, "write_error", str(exc))
        return RunOutcome(written, "success")

    def success_row(self, path: Path, notes: list[str | None]) -> dict[str, object]:
        """``notes`` join into the message, with any caption failure last."""
        message = ". ".join(note for note in (*notes, self.caption_failures.get(path)) if note)
        return {
            "path": str(path),
            "name": path.name,
            "status": "success",
            "preview": str(path),
            **({"message": message} if message else {}),
        }

    def failure_row(self, index: int, name: str, status: str, message: object) -> dict[str, object]:
        # The pseudo path only keeps rows distinct.
        return {
            "path": str(self.folder / f"generation-{self.job_tag}-{index}"),
            "name": name,
            "status": status,
            "message": str(message),
        }


def _caption_extension(text: str) -> CaptionSidecarExtension:
    """A JSON object prompt, such as Ideogram's, is kept as a JSON caption."""
    try:
        return ".json" if isinstance(json.loads(text), dict) else ".txt"
    except ValueError, RecursionError:
        return ".txt"


def caption_text_for(workflow: ComfyWorkflow, prompt_text: str) -> str | None:
    """The entered text, else what the preset was saved with."""
    text = prompt_text or (workflow.saved_prompt_text or "")
    return text.strip() or None
