from __future__ import annotations

import uuid
from collections.abc import Mapping
from contextlib import nullcontext
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from pathlib import Path

import httpx
from PIL import Image, UnidentifiedImageError

from dataforge.assets.candidate_pairing import candidate_sidecar_path
from dataforge.assets.changes import Changes
from dataforge.assets.claims import MediaBusyError
from dataforge.assets.constants import (
    COMFY_CANDIDATE_SUFFIXES,
    MOTION_EXTENSIONS,
    STAGING_DIR_NAME,
)
from dataforge.assets.probe.dimensions import media_info
from dataforge.assets.probe.video import SourceProbe, probe_source
from dataforge.assets.probe.video_frames import (
    media_first_frame,
    media_has_audio,
    validate_candidate_media,
)
from dataforge.assets.scan import get_media_type
from dataforge.engine.operation import SlotAcquirer
from dataforge.engine.runner import (
    FileOutcome,
    ProgressCallback,
    ShouldCancel,
    StepCallback,
    run_media_job,
)
from dataforge.engine.scope import filter_media_list, list_folder_media
from dataforge.modules.captions.files import read_caption
from dataforge.modules.generation.candidates import (
    candidate_write_path,
    difference_percent,
    discard_candidate_paths,
    encode_candidate_sidecar,
    has_candidate,
    staging_dir,
    stale_candidate_paths,
    stale_path_for,
    sweep_comfy_temp_files,
    temp_path_for,
    validate_candidate_destination,
    write_candidate_sidecar,
)
from dataforge.modules.generation.constants import COMFY_CAPTION_TOKEN, COMFY_PROCESS_EXTENSIONS
from dataforge.modules.generation.generator import StepListener, step_listener
from dataforge.modules.generation.references import (
    reference_files,
    upload_references,
    without_empty_loaders,
)
from dataforge.modules.generation.wire import ComfyCandidateSidecar
from dataforge.platform.comfy.client import (
    COMFY_TRANSFER_TIMEOUT_SECONDS,
    ComfyDownloadCancelled,
    ComfyError,
    ComfyUnavailableError,
    download_view_to,
    open_comfy_client,
    submit_prompt,
    upload_media,
)
from dataforge.platform.comfy.execution import ComfyRunCancelled, await_output
from dataforge.platform.comfy.sampling_plan import sampling_plan
from dataforge.platform.comfy.settings import get_comfy_media_timeout
from dataforge.platform.comfy.workflows import (
    PROMPT_NODE_TITLE,
    ComfyWorkflow,
    ComfyWorkflowError,
    build_comfy_prompt,
    load_comfy_workflow,
    require_source_input,
    resolve_custom_inputs,
)
from dataforge.platform.files.publish import publish_replacing, unlink_quietly
from dataforge.platform.imaging.io import ImageReadError, load_image_for_edit
from dataforge.platform.settings import EffectiveSettings
from dataforge.platform.wire import ComfyInputValue

# Omit ``cancelled`` and a cancelled run looks complete.
PROCESSED_STAT_KEYS = (
    "success",
    "skipped",
    "busy",
    "comfy_error",
    "read_error",
    "write_error",
)

#: Container rounding and a re-encode move the last frame.
CANDIDATE_DURATION_TOLERANCE_SECONDS = 0.25
CANDIDATE_DURATION_TOLERANCE_FRACTION = 0.02


class CandidateConflictError(Exception):
    """Another source in the folder claims this candidate's name."""


class CaptionUnreadableError(Exception):
    """The caption the prompt asks for cannot be read, so the file is not run without it."""


def prompt_for(media_path: Path, prompt_text: str) -> str:
    """The prompt with each ``{caption}`` replaced by the file's caption; no caption is empty."""
    if COMFY_CAPTION_TOKEN not in prompt_text:
        return prompt_text
    caption = read_caption(media_path)
    if caption.status == "unreadable":
        raise CaptionUnreadableError(
            f"The caption could not be read, so it cannot replace {COMFY_CAPTION_TOKEN}"
        )
    return prompt_text.replace(COMFY_CAPTION_TOKEN, caption.text or "").strip()


@dataclass(frozen=True, slots=True)
class CandidateFacts:
    """Measured while both files are already open."""

    difference_percent: float | None = None
    frame_rate: float | None = None
    source_frame_rate: float | None = None
    frame_count: int | None = None
    source_frame_count: int | None = None
    duration_seconds: float | None = None
    source_duration_seconds: float | None = None
    length_mismatch: bool = False
    dropped_audio: bool = False


def list_comfy_process_files(folder: Path) -> list[Path]:
    return list_folder_media(folder, COMFY_PROCESS_EXTENSIONS, order="mtime")


def _is_motion(suffix: str) -> bool:
    return suffix.lower() in MOTION_EXTENSIONS


def validate_comfy_process_folder(
    folder: Path,
    *,
    preset: str = "",
    prompt_text: str = "",
    inputs: Mapping[str, object] | None = None,
    references: Mapping[str, str] | None = None,
    selected_paths: list[Path] | None = None,
) -> None:
    """Refuse at queue time what would fail on the first file; does not probe ComfyUI."""
    if not folder.is_dir():
        raise ValueError(f"Folder not found: {folder}")

    if folder.name == STAGING_DIR_NAME:
        raise ValueError(
            "This is a staging folder. Run the job on the dataset folder above it, or its "
            "candidates would get candidates of their own."
        )

    staging = staging_dir(folder)
    if staging.is_symlink() or (staging.exists() and not staging.is_dir()):
        raise ValueError(
            f"{STAGING_DIR_NAME} exists here as a file or symlink, so candidates cannot be written"
        )

    try:
        workflow = load_comfy_workflow(preset)
        require_source_input(workflow)
        resolve_custom_inputs(workflow, inputs or {})
    except ComfyWorkflowError as exc:
        # ComfyWorkflowError would escape the route as a 500.
        raise ValueError(str(exc)) from exc

    # Refuse rather than drop a prompt when the preset has no prompt node.
    if prompt_text.strip() and workflow.prompt_node is None:
        raise ValueError(
            f'The preset "{preset}" has no node titled "{PROMPT_NODE_TITLE}", so there is '
            f"nowhere to put a prompt. Title one in ComfyUI and re-export it, or clear the "
            f"prompt to run the workflow as saved."
        )

    reference_files(workflow, references or {})

    if not filter_media_list(list_comfy_process_files(folder), selected_paths):
        raise ValueError("No media to process in this folder")


def _validate_image_candidate(source: Path, temp_path: Path) -> CandidateFacts:
    """Validate and measure ComfyUI's PNG bytes before publishing."""
    try:
        with Image.open(temp_path) as opened:
            opened.load()
            produced = opened.convert("RGBA")
    except (OSError, UnidentifiedImageError, Image.DecompressionBombError) as exc:
        raise ComfyError(f"ComfyUI returned something that is not an image: {exc}") from exc

    original, _ = load_image_for_edit(source)
    return CandidateFacts(difference_percent=difference_percent(original, produced))


def _frame_count(probe: SourceProbe) -> int | None:
    """The probe measures rate and length, not frames."""
    if probe.frame_rate is None or probe.seconds is None:
        return None
    return round(probe.seconds * probe.frame_rate)


def _lengths_disagree(produced: float | None, original: float | None) -> bool:
    """Known and apart by more than rounding; unknown never flags."""
    if produced is None or original is None:
        return False
    tolerance = max(
        CANDIDATE_DURATION_TOLERANCE_SECONDS,
        original * CANDIDATE_DURATION_TOLERANCE_FRACTION,
    )
    return abs(produced - original) > tolerance


def _has_audio(media: Path, *, suffix: str | None = None) -> bool | None:
    try:
        stat = media.stat()
    except OSError:
        return None
    known = media_info(media, "video", stat.st_mtime_ns, stat.st_size).has_audio
    return known if known is not None else media_has_audio(media, suffix=suffix)


def _measure_video_candidate(
    source: Path, candidate: Path, *, suffix: str | None = None
) -> CandidateFacts:
    """The file is still named ``.comfy-tmp`` here."""
    produced = probe_source(candidate)
    original = probe_source(source)

    before = media_first_frame(source)
    after = media_first_frame(candidate, suffix=suffix)
    difference = (
        difference_percent(before, after) if before is not None and after is not None else None
    )

    return CandidateFacts(
        difference_percent=difference,
        frame_rate=produced.frame_rate,
        source_frame_rate=original.frame_rate,
        frame_count=_frame_count(produced),
        source_frame_count=_frame_count(original),
        duration_seconds=produced.seconds,
        source_duration_seconds=original.seconds,
        length_mismatch=_lengths_disagree(produced.seconds, original.seconds),
        dropped_audio=_has_audio(source) is True and _has_audio(candidate, suffix=suffix) is False,
    )


def _validate_video_candidate(source: Path, temp_path: Path, *, suffix: str) -> CandidateFacts:
    """Validate before publishing, so a bad clip never replaces a staged candidate."""
    try:
        validate_candidate_media(temp_path, suffix=suffix)
        return _measure_video_candidate(source, temp_path, suffix=suffix)
    except ValueError as error:
        raise ComfyError(str(error)) from error


def _process_one(
    client: httpx.Client,
    media_path: Path,
    *,
    workflow: ComfyWorkflow,
    job_tag: str,
    index: int,
    seed: int | None,
    # None runs the graph's saved prompt; "" (an empty caption) is written as it is.
    prompt_text: str | None,
    custom_values: dict[str, ComfyInputValue],
    reference_refs: Mapping[str, str],
    should_cancel: ShouldCancel | None,
    acquire_slot: SlotAcquirer | None = None,
    listen: StepListener | None = None,
    changes: Changes,
    run_id: str | None = None,
) -> Path:
    media_type = get_media_type(media_path)
    upload_name = f"{job_tag}_{index:05d}{media_path.suffix.lower()}"
    media_ref = upload_media(client, media_path, name=upload_name)

    prompt = build_comfy_prompt(
        workflow,
        media_ref=media_ref,
        filename_prefix=f"DataForge/{job_tag}/{media_path.stem}",
        seed=seed,
        prompt_text=prompt_text,
        custom_values=custom_values,
        reference_refs=reference_refs,
    )

    # Fresh client id per file so a closing socket can never evict the next file's.
    plan = sampling_plan(prompt, output_node=workflow.output_node)
    client_id = uuid.uuid4().hex
    # Waiting on ComfyUI claims nothing; only staging the result claims the file.
    with acquire_slot("comfy") if acquire_slot is not None else nullcontext():
        if should_cancel and should_cancel():
            raise ComfyRunCancelled
        with listen(client_id, plan) if listen is not None else nullcontext():
            prompt_id = submit_prompt(client, prompt, client_id=client_id)
            ref = await_output(
                client,
                prompt_id,
                output_node=workflow.output_node,
                timeout=get_comfy_media_timeout(media_type),
                should_cancel=should_cancel,
            )

    suffix = Path(ref["filename"]).suffix.lower()
    if suffix not in COMFY_CANDIDATE_SUFFIXES:
        staged = ", ".join(COMFY_CANDIDATE_SUFFIXES)
        raise ComfyError(
            f'The workflow returned a "{suffix}" file, which cannot be staged. '
            f"Set the output node's format to one of {staged}."
        )

    destination = candidate_write_path(media_path, suffix)
    # Before the transfer, so a contested name costs no download.
    try:
        validate_candidate_destination(media_path, destination)
    except ValueError as error:
        raise CandidateConflictError(str(error)) from error

    sidecar_path = candidate_sidecar_path(destination)
    temp_path = temp_path_for(destination)
    stale_path = stale_path_for(destination)
    # Open Changes before downloading so even a mid-download crash sweeps `.comfy-tmp`.
    with changes.begin(
        [media_path, destination, sidecar_path],
        "stage",
        run_id=run_id,
        direction="replace",
    ) as change:
        try:
            download_view_to(client, ref, temp_path, should_cancel=should_cancel)
            if _is_motion(suffix):
                facts = _validate_video_candidate(media_path, temp_path, suffix=suffix)
            else:
                facts = _validate_image_candidate(media_path, temp_path)

            sidecar = ComfyCandidateSidecar(
                source_name=media_path.name,
                preset=workflow.preset,
                prompt_id=prompt_id,
                seed=seed,
                prompt_text=prompt_text,
                inputs=custom_values,
                created_at=datetime.now(tz=UTC).isoformat(),
                **asdict(facts),
            )
            stale_paths = stale_candidate_paths(media_path, keeping=destination)

            # Plan candidate replace, stale cleanup, and sidecar write before touching disk.
            change.plan_replace(destination, temp_path, stale_path=stale_path)
            if stale_paths:
                change.plan_trash(*stale_paths)
            change.plan_write(sidecar_path, encode_candidate_sidecar(sidecar))

            change.replace(destination, temp_path, stale_path=stale_path, publish=publish_replacing)
        finally:
            unlink_quietly(temp_path)

        if stale_paths:
            discard_candidate_paths(stale_paths, change=change)
        write_candidate_sidecar(destination, sidecar, change=change)

    return destination


def run_comfy_process_job(
    folder: Path,
    *,
    on_progress: ProgressCallback | None = None,
    on_step: StepCallback | None = None,
    should_cancel: ShouldCancel | None = None,
    preset: str = "",
    seed: int | None = None,
    prompt_text: str = "",
    inputs: Mapping[str, object] | None = None,
    references: Mapping[str, str] | None = None,
    overwrite_candidates: bool = False,
    selected_paths: list[Path] | None = None,
    acquire_slot: SlotAcquirer | None = None,
    changes: Changes,
    run_id: str | None = None,
    app_settings: EffectiveSettings,
) -> dict[str, object]:
    validate_comfy_process_folder(
        folder,
        preset=preset,
        prompt_text=prompt_text,
        inputs=inputs,
        references=references,
        selected_paths=selected_paths,
    )

    saved_workflow = load_comfy_workflow(preset)
    custom_values = resolve_custom_inputs(saved_workflow, inputs or {})
    files = reference_files(saved_workflow, references or {})
    media_files = filter_media_list(list_comfy_process_files(folder), selected_paths)

    stats: dict[str, int] = {"total": len(media_files)}
    job_tag = uuid.uuid4().hex[:8]

    client = open_comfy_client(COMFY_TRANSFER_TIMEOUT_SECONDS, settings=app_settings)
    listen = step_listener(on_step, settings=app_settings)
    counter = {"index": 0}
    # Empty means run the graph as saved.
    typed_prompt = prompt_text.strip()

    def process(media_path: Path) -> FileOutcome:
        counter["index"] += 1

        if not overwrite_candidates and has_candidate(media_path):
            return FileOutcome.counted("skipped", "A candidate is already staged for this file")

        try:
            prompt = prompt_for(media_path, typed_prompt) if typed_prompt else None
            destination = _process_one(
                client,
                media_path,
                workflow=workflow,
                job_tag=job_tag,
                index=counter["index"],
                seed=seed,
                prompt_text=prompt,
                custom_values=custom_values,
                reference_refs=reference_refs,
                should_cancel=should_cancel,
                acquire_slot=acquire_slot,
                listen=listen,
                changes=changes,
                run_id=run_id,
            )
        except ComfyRunCancelled, ComfyDownloadCancelled:
            return FileOutcome.cancelled()
        except MediaBusyError as exc:
            return FileOutcome.counted("busy", exc)
        except CandidateConflictError as exc:
            return FileOutcome.counted("write_error", exc)
        except ComfyUnavailableError as exc:
            return FileOutcome.counted("comfy_error", f"ComfyUI is not reachable: {exc}")
        except ComfyError as exc:
            return FileOutcome.counted("comfy_error", exc)
        except (ImageReadError, CaptionUnreadableError) as exc:
            return FileOutcome.counted("read_error", exc)
        except OSError as exc:
            return FileOutcome.counted("write_error", exc)

        # The destination actually written: a video candidate is not a PNG.
        return FileOutcome.counted("success", preview=str(destination))

    try:
        workflow = without_empty_loaders(
            client,
            saved_workflow,
            files,
            # A workflow step has nowhere to choose one.
            remedy="Choose one in Run ComfyUI workflow.",
        )
        reference_refs = upload_references(client, files, job_tag)
        # Only now, so a run refused above leaves no empty folder.
        staging_dir(folder).mkdir(exist_ok=True)
        sweep_comfy_temp_files(folder, changes=changes)
        return run_media_job(
            folder,
            media_files,
            stats=stats,
            process=process,
            on_progress=on_progress,
            should_cancel=should_cancel,
            processed_stat_keys=PROCESSED_STAT_KEYS,
            claims=changes.claims,
        )
    finally:
        client.close()
