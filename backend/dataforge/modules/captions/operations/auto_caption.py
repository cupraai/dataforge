from __future__ import annotations

import textwrap
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import get_args

from dataforge.assets.changes import Changes
from dataforge.assets.claims import MediaBusyError
from dataforge.assets.constants import MEDIA_EXTENSIONS, SYSPROMPT_FILENAME
from dataforge.assets.probe.stills import AUDIO_MAX_SECONDS, MediaFrames, MediaKind, media_kind_for
from dataforge.engine.messages import count_stats, plural_message
from dataforge.engine.operation import (
    FolderFile,
    Operation,
    PlanContext,
    PlanOutcome,
    RunContext,
    RunResult,
    Scope,
    build_plan,
)
from dataforge.engine.outcome import NO_CAPTION_WARNING, OutcomeRules
from dataforge.engine.runner import FileOutcome, ProgressCallback, ShouldCancel
from dataforge.engine.scope import filter_media_list, list_folder_media, require_folder
from dataforge.engine.wire import OperationPlan
from dataforge.modules.captions.batch import (
    caption_memory,
    caption_result,
    caption_undo_journal,
    caption_verdict,
    vision_plan_problem,
)
from dataforge.modules.captions.files import (
    CAPTION_CHANGED_STATUS,
    NO_CAPTION_FILE,
    NO_CAPTION_STATUS,
    CaptionConflictError,
    CaptionJournal,
    CaptionTarget,
    ReferenceCaption,
    caption_targets,
    load_reference_caption,
    read_folder_captions,
    reference_from_read,
    save_caption_undoably,
    stem_key_for_name,
)
from dataforge.modules.captions.ideogram import (
    JSON_ERROR,
    IdeogramCaptionError,
    ideogram_description,
    is_ideogram_caption,
    parse_ideogram_caption,
    with_ideogram_description,
    writes_ideogram,
)
from dataforge.modules.captions.model_audio import extract_audio_wav
from dataforge.modules.captions.model_media import (
    MediaLoadError,
    PreparedVisionMedia,
    encode_first_attempt,
    keyframe_sentence,
    load_media_images,
    request_vision_text,
)
from dataforge.modules.captions.operations.ideogram_auto_caption import (
    aspect_ratio,
    build_ideogram_system_prompt,
    build_ideogram_user_text,
    fill_ideogram_caption,
    needs_ideogram_fields,
    parse_ideogram_reply,
)
from dataforge.modules.captions.sysprompt import load_sysprompt
from dataforge.modules.captions.undo import undo_caption_writes
from dataforge.modules.captions.vision_runner import (
    SlotAcquirer,
    VisionItem,
    always_acquired,
    run_vision_job,
)
from dataforge.modules.captions.wire import AutoCaptionJobSettings, CaptionFormat
from dataforge.platform.ffmpeg.binary import ffmpeg_path
from dataforge.platform.model_server.client import (
    CANCELLED,
    ModelOutcome,
    ModelSettings,
    call_with_retries,
    clean_model_text,
    close_model_client,
)
from dataforge.platform.model_server.served_model import ThinkingObserver, model_session
from dataforge.platform.model_server.settings import DEFAULT_THINKING
from dataforge.platform.settings import EffectiveSettings


def get_draft_caption_threshold(settings: EffectiveSettings) -> int:
    """Generated captions this short or shorter are retried."""
    return settings.draft_caption_threshold


# Counted, not failed; the file is still captioned as silent.
AUDIO_ERROR = "audio_error"
#: An Ideogram reply that holds no usable caption.
PARSE_ERROR = "parse_error"
#: Left alone by an Ideogram 4 run: the caption has every field, or the media is not an image.
SKIPPED_COMPLETE = "skipped_complete"
SKIPPED_VIDEO = "skipped_video"

PROCESSED_STAT_KEYS = (
    "success",
    "busy",
    "read_error",
    "api_error",
    "frame_error",
    "too_short",
    "skipped_long",
    "write_error",
    SKIPPED_COMPLETE,
    SKIPPED_VIDEO,
    JSON_ERROR,
    PARSE_ERROR,
    CAPTION_CHANGED_STATUS,
)

# Without this a walking subject is captioned as standing.
MOTION_OBJECTIVE_SENTENCE = (
    "What changes between consecutive frames is directly observed, not speculation - "
    "compare them and state the motion that occurred, naming the action and its direction."
)

# A longer audio aside pulls the caption off what is on screen.
AUDIO_OBJECTIVE_SENTENCE = (
    "The clip's audio track is attached alongside the keyframes - analyze it as well and fold "
    "what is heard (speech, music, ambient sound, or silence) into the same caption."
)
AUDIO_USER_SENTENCE = (
    f"The clip's audio track is attached (up to the first {AUDIO_MAX_SECONDS} seconds)."
)


SYSPROMPT_REQUIRED = (
    f"Auto-captioning needs a valid Markdown {SYSPROMPT_FILENAME} starting with a # heading "
    "in this folder or one above it"
)


def _load_specific_sysprompt(folder: Path) -> str:
    specific_sys_prompt = load_sysprompt(folder)
    if specific_sys_prompt is None:
        raise ValueError(SYSPROMPT_REQUIRED)
    return specific_sys_prompt


def _draft_guidance(subject: str) -> str:
    """Only for a caption written from a draft."""
    return (
        f" Use the user provided description as **very close guidance** for analyzing the "
        f"{subject} and creating the caption; **never** change its meaning."
    )


def build_system_prompt(
    folder: Path,
    *,
    media_kind: MediaKind = "image",
    caption_audio: bool = False,
    from_draft: bool = True,
) -> str:
    specific_sys_prompt = _load_specific_sysprompt(folder)
    # Inline so a single-line .sysprompt still dedents.
    audio_objective = f" {AUDIO_OBJECTIVE_SENTENCE}" if caption_audio else ""

    if media_kind == "video":
        return textwrap.dedent(
            f"""
            # Role
            You are an expert video captioning assistant specializing in high-density, descriptive captions for training generative AI LoRA models. Your specific task is to analyze a sequence of video keyframes in chronological order and describe the video with extreme accuracy and structural consistency.

            # Objective
            You are given keyframes extracted evenly across the video timeline, presented in chronological order. Treat them as a single continuous video. {MOTION_OBJECTIVE_SENTENCE} Generate one comprehensive, single-paragraph caption for the full video. Do not use conversational filler, introductions, or structural bullet points in the final output.{_draft_guidance("video") if from_draft else ""}{audio_objective}

            {specific_sys_prompt}

            # Output Format
            A video caption that is factual, flowing, and concise (ideally 80-120 words). Focus only on what is clearly visible across the frame sequence. **Never** add artistic interpretation, poetic wording, mood speculation, or story elements.
            """
        ).strip()

    return textwrap.dedent(
        f"""
        # Role
        You are an expert image captioning assistant specializing in high-density, descriptive captions for training generative AI LoRA models. Your specific task is to analyze and describe images with extreme accuracy, structural consistency.

        # Objective
        Generate a comprehensive, single-paragraph caption for the provided image. Do not use conversational filler, introductions, or structural bullet points in the final output.{_draft_guidance("image") if from_draft else ""}

        {specific_sys_prompt}

        # Output Format
        An image caption that is factual, flowing, and concise (ideally 80-120 words). Focus only on what is clearly visible. **Never** add artistic interpretation, poetic wording, mood speculation, or story elements.
        """
    ).strip()


@dataclass(frozen=True)
class CaptionPrompts:
    from_draft: dict[MediaKind, str]
    from_scratch: dict[MediaKind, str]
    #: Ideogram 4 prompts, keyed by whether there is a draft; empty unless asked for.
    ideogram: dict[bool, str] = field(default_factory=dict)

    def for_caption(self, media_kind: MediaKind, *, has_draft: bool) -> str:
        return (self.from_draft if has_draft else self.from_scratch)[media_kind]


def build_system_prompts(
    folder: Path, *, caption_audio: bool = False, ideogram: bool = False
) -> CaptionPrompts:
    def prompts(from_draft: bool) -> dict[MediaKind, str]:
        return {
            kind: build_system_prompt(
                folder, media_kind=kind, caption_audio=caption_audio, from_draft=from_draft
            )
            for kind in get_args(MediaKind)
        }

    ideogram_prompts: dict[bool, str] = {}
    if ideogram:
        subject_prompt = _load_specific_sysprompt(folder)
        ideogram_prompts = {
            from_draft: build_ideogram_system_prompt(subject_prompt, from_draft=from_draft)
            for from_draft in (True, False)
        }
    return CaptionPrompts(
        from_draft=prompts(True), from_scratch=prompts(False), ideogram=ideogram_prompts
    )


def list_auto_caption_media(folder: Path) -> list[Path]:
    return list_folder_media(folder, MEDIA_EXTENSIONS, order="mtime")


def _build_user_text(
    ref_caption: str,
    media_kind: MediaKind,
    frame_count: int,
    *,
    has_audio: bool = False,
    seconds: float | None = None,
) -> str:
    """``has_audio`` follows the attachment; an empty ``ref_caption`` uses the media alone."""
    if not ref_caption.strip():
        audio_note = f" {AUDIO_USER_SENTENCE}" if has_audio and media_kind == "video" else ""
        frames = (
            f"\n\n{keyframe_sentence(frame_count, seconds)}{audio_note}"
            if media_kind == "video"
            else ""
        )
        return (
            f"Caption the {media_kind} for LoRA training.{frames}\n\n"
            "Follow **all** rules from the system instructions exactly."
        )

    if media_kind == "video":
        audio_note = f" {AUDIO_USER_SENTENCE}" if has_audio else ""
        return textwrap.dedent(
            f"""
            Caption the video for LoRA training.

            {keyframe_sentence(frame_count, seconds)}{audio_note}

            Use the provided description as **very close guidance** — keep its overall meaning and wording style as much as possible.
            Follow **all** rules from the system instructions exactly.

            User description:
            {ref_caption.strip()}
            """
        ).strip()

    return textwrap.dedent(
        f"""
        Caption the image for LoRA training.

        Use the provided description as **very close guidance** — keep its overall meaning and wording style as much as possible.
        Follow **all** rules from the system instructions exactly.

        User description:
        {ref_caption.strip()}
        """
    ).strip()


def complete_caption(
    client,
    media_path: Path,
    system_prompt: str,
    ref_caption: str,
    *,
    frames: MediaFrames,
    settings: ModelSettings,
    audio_wav: bytes | None = None,
    attempt: int = 1,
    prepared_b64: list[str] | None = None,
    should_cancel: ShouldCancel | None = None,
) -> str | None:
    media_kind = media_kind_for(media_path)
    user_text = _build_user_text(
        ref_caption,
        media_kind,
        len(frames.images),
        has_audio=audio_wav is not None,
        seconds=frames.seconds,
    )
    return request_vision_text(
        client,
        system_prompt,
        frames,
        user_text,
        media_kind=media_kind,
        settings=settings,
        audio_wav=audio_wav,
        attempt=attempt,
        prepared_b64=prepared_b64,
        should_cancel=should_cancel,
    )


def _draft_caption(
    reference: ReferenceCaption,
    caption_format: CaptionFormat = "text",
    *,
    media_kind: MediaKind = "image",
    threshold: int,
) -> tuple[str | None, str]:
    """The draft to expand, ``""`` to caption from scratch, or ``None`` with why not.

    An Ideogram caption's draft is its description. An Ideogram 4 run captions images only, and
    a caption with every field filled is complete however short its description: Ideogram's
    description is a one-sentence summary, so the draft threshold does not measure it.
    """
    if caption_format == "ideogram":
        return _ideogram_draft(reference, media_kind)
    ref_caption, status, _revision = reference
    if status == NO_CAPTION_STATUS:
        return "", "ok"
    if status != "ok" or ref_caption is None:
        return None, status
    if is_ideogram_caption(ref_caption):
        ref_caption = ideogram_description(ref_caption)
    if len(ref_caption) > threshold:
        return None, "skipped_long"
    return ref_caption, "ok"


def _ideogram_draft(reference: ReferenceCaption, media_kind: MediaKind) -> tuple[str | None, str]:
    ref_caption, status, _revision = reference
    if media_kind != "image":
        return None, SKIPPED_VIDEO
    if status == NO_CAPTION_STATUS:
        return "", "ok"
    if status != "ok" or ref_caption is None:
        return None, status
    try:
        data = parse_ideogram_caption(ref_caption)
    except IdeogramCaptionError:
        return None, JSON_ERROR
    if data is None:
        description, missing = ref_caption.strip(), True
    elif isinstance(data, dict):
        description, missing = ideogram_description(ref_caption), needs_ideogram_fields(data)
    else:
        # Only an object can take Ideogram's fields.
        return None, JSON_ERROR
    if description and not missing:
        return None, SKIPPED_COMPLETE
    return description, "ok"


@dataclass(frozen=True)
class _PreparedAutoCaption:
    reference: ReferenceCaption
    media_kind: MediaKind
    ref_caption: str
    keeps_json: bool
    keep_description: bool
    media: PreparedVisionMedia


def _prepare_media(
    media_path: Path,
    *,
    settings: ModelSettings,
    caption_audio: bool,
    caption_format: CaptionFormat,
    reference: ReferenceCaption | None = None,
) -> _PreparedAutoCaption | tuple[str, str | None]:
    resolved_ref = reference or load_reference_caption(media_path)
    media_kind = media_kind_for(media_path)
    threshold = get_draft_caption_threshold(settings.app_settings)
    ref_caption, status = _draft_caption(
        resolved_ref, caption_format, media_kind=media_kind, threshold=threshold
    )
    if status != "ok" or ref_caption is None:
        return status, None

    ideogram = caption_format == "ideogram"
    # In the Prose format an Ideogram caption keeps its JSON, with the prose as its description.
    keeps_json = not ideogram and is_ideogram_caption(resolved_ref.text)
    # Only an Ideogram 4 run gets here with a description long enough to keep.
    keep_description = len(ref_caption) > threshold
    frames = load_media_images(media_path, settings=settings.app_settings)
    if isinstance(frames, MediaLoadError):
        return frames.status, frames.message

    images_b64 = encode_first_attempt(frames, media_kind=media_kind, settings=settings.app_settings)
    if not images_b64:
        return "read_error", "Could not encode media for the model"

    # Decoded once so retries re-send the same bytes.
    audio_wav = extract_audio_wav(media_path) if caption_audio and media_kind == "video" else None
    audio_missing = caption_audio and media_kind == "video" and audio_wav is None
    return _PreparedAutoCaption(
        reference=resolved_ref,
        media_kind=media_kind,
        ref_caption=ref_caption,
        keeps_json=keeps_json,
        keep_description=keep_description,
        media=PreparedVisionMedia(
            frames=frames,
            images_b64=images_b64,
            audio_wav=audio_wav,
            audio_missing=audio_missing,
        ),
    )


def _infer_prepared(
    client,
    media_path: Path,
    system_prompts: CaptionPrompts,
    prepared: _PreparedAutoCaption,
    *,
    settings: ModelSettings,
    caption_format: CaptionFormat,
    should_cancel: ShouldCancel | None = None,
    acquire_slot: SlotAcquirer = always_acquired,
    on_abandon=None,
) -> ModelOutcome[str]:
    ideogram = caption_format == "ideogram"
    threshold = get_draft_caption_threshold(settings.app_settings)
    frames = prepared.media.frames
    prepared_b64 = prepared.media.images_b64
    audio_wav = prepared.media.audio_wav
    ref_caption = prepared.ref_caption

    def ideogram_attempt(number: int) -> ModelOutcome[str]:
        with acquire_slot() as acquired:
            if not acquired:
                return ModelOutcome(status=CANCELLED)
            raw_caption = request_vision_text(
                client,
                system_prompts.ideogram[bool(ref_caption)],
                frames,
                build_ideogram_user_text(ref_caption, aspect_ratio(*frames.images[0].size)),
                media_kind="image",
                settings=settings,
                attempt=number,
                prepared_b64=prepared_b64,
                should_cancel=should_cancel,
            )
        if raw_caption is None:
            return ModelOutcome(status="api_error")

        generated = parse_ideogram_reply(clean_model_text(raw_caption))
        if generated is None:
            return ModelOutcome(
                status=PARSE_ERROR,
                message="The reply was not an Ideogram JSON caption with a description and a "
                "background.",
            )
        # No length floor: the prompt asks for a description under 50 words.
        caption = fill_ideogram_caption(
            prepared.reference.text, generated, keep_description=prepared.keep_description
        )
        return ModelOutcome(status="success", value=caption)

    def attempt(number: int) -> ModelOutcome[str]:
        with acquire_slot() as acquired:
            if not acquired:
                return ModelOutcome(status=CANCELLED)
            raw_caption = complete_caption(
                client,
                media_path,
                system_prompts.for_caption(prepared.media_kind, has_draft=bool(ref_caption)),
                ref_caption,
                frames=frames,
                settings=settings,
                audio_wav=audio_wav,
                attempt=number,
                prepared_b64=prepared_b64,
                should_cancel=should_cancel,
            )
        if raw_caption is None:
            return ModelOutcome(status="api_error")

        clean_text = clean_model_text(raw_caption)
        if len(clean_text.strip()) <= threshold:
            return ModelOutcome(status="too_short", value=clean_text)
        if prepared.keeps_json:
            clean_text = with_ideogram_description(prepared.reference.text, clean_text)
        return ModelOutcome(status="success", value=clean_text)

    abandon = on_abandon if on_abandon is not None else lambda: close_model_client(client)
    return call_with_retries(
        ideogram_attempt if ideogram else attempt,
        job_label="Auto-caption",
        media_name=media_path.name,
        should_cancel=should_cancel,
        on_abandon=abandon,
    )


def process_media(
    client,
    media_path: Path,
    system_prompts: CaptionPrompts,
    *,
    settings: ModelSettings,
    caption_audio: bool = False,
    caption_format: CaptionFormat = "text",
    should_cancel: ShouldCancel | None = None,
    reference: ReferenceCaption | None = None,
) -> tuple[str | None, str, str | None, bool]:
    """The caption to write, as the file will hold it.

    The flag is True only for motion media missing audio on an audio run.
    """
    prepared = _prepare_media(
        media_path,
        settings=settings,
        caption_audio=caption_audio,
        caption_format=caption_format,
        reference=reference,
    )
    if not isinstance(prepared, _PreparedAutoCaption):
        status, message = prepared
        return None, status, message, False

    outcome = _infer_prepared(
        client,
        media_path,
        system_prompts,
        prepared,
        settings=settings,
        caption_format=caption_format,
        should_cancel=should_cancel,
    )
    return outcome.value, outcome.status, outcome.message, prepared.media.audio_missing


def validate_auto_caption_folder(folder: Path, *, caption_audio: bool = False) -> None:
    require_folder(folder)

    if load_sysprompt(folder) is None:
        raise ValueError(SYSPROMPT_REQUIRED)

    if not list_auto_caption_media(folder):
        raise ValueError("No supported images or videos found in folder")

    # Without ffmpeg every clip would silently caption without audio.
    if caption_audio and ffmpeg_path() is None:
        raise ValueError("ffmpeg is required for audio captioning")


def _initial_job_stats(total: int) -> dict[str, int]:
    return {
        "total": total,
        "success": 0,
        "busy": 0,
        "read_error": 0,
        "api_error": 0,
        "frame_error": 0,
        "too_short": 0,
        "skipped_long": 0,
        SKIPPED_COMPLETE: 0,
        SKIPPED_VIDEO: 0,
        "write_error": 0,
        JSON_ERROR: 0,
        PARSE_ERROR: 0,
        CAPTION_CHANGED_STATUS: 0,
        AUDIO_ERROR: 0,
        "cancelled": 0,
    }


def _caption_outcome(
    media_path: Path,
    clean_text: str | None,
    status: str,
    message: str | None,
    should_cancel: ShouldCancel | None,
    *,
    reference: ReferenceCaption,
    caption_format: CaptionFormat = "text",
    journal: CaptionJournal | None = None,
    changes: Changes,
) -> FileOutcome:
    """``clean_text`` is the caption as written, JSON and all for an Ideogram caption."""
    if status == "cancelled":
        return FileOutcome.cancelled()

    if status == "success" and clean_text:
        if should_cancel and should_cancel():
            return FileOutcome.cancelled()

        ideogram = writes_ideogram(caption_format, reference.text)
        try:
            save_caption_undoably(
                media_path,
                clean_text,
                base_revision=reference.revision,
                trailing_newline=False,
                new_extension=".json" if ideogram else ".txt",
                journal=journal,
                changes=changes,
            )
        except MediaBusyError as exc:
            return FileOutcome.counted("busy", exc)
        except CaptionConflictError as exc:
            return FileOutcome.counted(CAPTION_CHANGED_STATUS, f"{exc}; that edit was kept")
        except (OSError, ValueError) as exc:
            return FileOutcome.counted("write_error", exc)

        description = ideogram_description(clean_text) if ideogram else clean_text
        return FileOutcome.counted("success", description=description)

    return FileOutcome.counted(status, message)


def _with_audio_missing(outcome: FileOutcome, *, audio_missing: bool) -> FileOutcome:
    if not audio_missing or outcome.status == "cancelled":
        return outcome
    return replace(outcome, stats={**outcome.stats, AUDIO_ERROR: 1})


def run_auto_caption_job(
    folder: Path,
    *,
    model: str | None = None,
    thinking: str = DEFAULT_THINKING,
    caption_audio: bool = False,
    caption_format: CaptionFormat = "text",
    on_progress: ProgressCallback | None = None,
    should_cancel: ShouldCancel | None = None,
    selected_paths: list[Path] | None = None,
    journal: CaptionJournal | None = None,
    on_thinking: ThinkingObserver | None = None,
    changes: Changes,
    app_settings: EffectiveSettings,
) -> dict[str, object]:
    ideogram = caption_format == "ideogram"
    # An Ideogram 4 run captions images alone, so there is no audio to send.
    caption_audio = caption_audio and not ideogram
    validate_auto_caption_folder(folder, caption_audio=caption_audio)

    system_prompts = build_system_prompts(folder, caption_audio=caption_audio, ideogram=ideogram)
    media_files = filter_media_list(list_auto_caption_media(folder), selected_paths)
    targets = caption_targets(media_files)
    stems = {stem_key_for_name(target.primary.name) for target in targets}
    folder_captions = read_folder_captions(folder, stems, normalized=True)
    threshold = get_draft_caption_threshold(app_settings)

    def vision_item(target: CaptionTarget) -> VisionItem[CaptionTarget]:
        media_kind = media_kind_for(target.primary)
        read = folder_captions.get(stem_key_for_name(target.primary.name), NO_CAPTION_FILE)
        draft, _status = _draft_caption(
            reference_from_read(read),
            caption_format,
            media_kind=media_kind,
            threshold=threshold,
        )
        has_draft = bool(draft)
        return VisionItem(
            item=target,
            media_path=target.primary,
            workload=media_kind,
            group_key=(0 if media_kind == "image" else 1, 0 if not has_draft else 1),
            shared_with=tuple(target.shared_with),
        )

    vision_items = [vision_item(target) for target in targets]

    with model_session(
        model,
        thinking=thinking,
        on_thinking=on_thinking,
        app_settings=app_settings,
    ) as (
        client,
        settings,
    ):

        def prepare(target: CaptionTarget) -> _PreparedAutoCaption | FileOutcome:
            prepared = _prepare_media(
                target.primary,
                settings=settings,
                caption_audio=caption_audio,
                caption_format=caption_format,
            )
            if isinstance(prepared, _PreparedAutoCaption):
                return prepared
            status, message = prepared
            return FileOutcome.counted(status, message)

        def infer(
            target: CaptionTarget,
            prepared: _PreparedAutoCaption,
            phase_settings: ModelSettings,
            acquire_slot: SlotAcquirer,
            cancel: ShouldCancel | None,
            abandon,
        ) -> tuple[str | None, FileOutcome | None]:
            outcome = _infer_prepared(
                client,
                target.primary,
                system_prompts,
                prepared,
                settings=phase_settings,
                caption_format=caption_format,
                should_cancel=cancel,
                acquire_slot=acquire_slot,
                on_abandon=abandon,
            )
            if outcome.status == "cancelled":
                return None, FileOutcome.cancelled()
            if outcome.status != "success" or not outcome.value:
                return None, _with_audio_missing(
                    FileOutcome.counted(outcome.status, outcome.message),
                    audio_missing=prepared.media.audio_missing,
                )
            return outcome.value, None

        def commit(
            target: CaptionTarget,
            prepared: _PreparedAutoCaption,
            clean_text: str,
        ) -> FileOutcome:
            outcome = _caption_outcome(
                target.primary,
                clean_text,
                "success",
                None,
                should_cancel,
                reference=prepared.reference,
                caption_format=caption_format,
                journal=journal,
                changes=changes,
            )
            return _with_audio_missing(outcome, audio_missing=prepared.media.audio_missing)

        return run_vision_job(
            folder,
            vision_items,
            stats=_initial_job_stats(len(vision_items)),
            prepare=prepare,
            infer=infer,
            commit=commit,
            settings=settings,
            client=client,
            on_progress=on_progress,
            should_cancel=should_cancel,
            processed_stat_keys=PROCESSED_STAT_KEYS,
        )


def _auto_caption_server_message(count: int) -> str:
    return plural_message(
        count,
        "Failed auto-caption for 1 file. Check that the local model server is running.",
        "Failed auto-caption for {n} files. Check that the local model server is running.",
    )


def auto_caption_failure_message(stats: dict[str, int]) -> str | None:
    """Decode failures never reached the model server; bad replies came from a running one."""
    api_errors = count_stats(stats, "api_error")
    if api_errors:
        return _auto_caption_server_message(api_errors)

    media_errors = count_stats(stats, "read_error", "frame_error")
    if media_errors:
        return plural_message(
            media_errors,
            "Failed auto-caption for 1 file. It could not be read or decoded into frames.",
            "Failed auto-caption for {n} files. They could not be read or decoded into frames.",
        )

    reply_errors = count_stats(stats, "parse_error", "too_short")
    if reply_errors:
        return plural_message(
            reply_errors,
            "Failed auto-caption for 1 file. The model's reply was too short or not in the "
            "requested format, so its caption was left unchanged.",
            "Failed auto-caption for {n} files. The model's replies were too short or not in the "
            "requested format, so their captions were left unchanged.",
        )

    write_errors = count_stats(stats, "write_error", "busy")
    if write_errors == 0:
        return None
    return plural_message(
        write_errors,
        "Failed auto-caption for 1 file. Its caption could not be written.",
        "Failed auto-caption for {n} files. Their captions could not be written.",
    )


def _no_audio_warning(count: int) -> str | None:
    if count == 0:
        return None
    if count == 1:
        return "1 video had no audio track and was captioned without it."
    return f"{count} videos had no audio track and were captioned without them."


OUTCOME_RULES = OutcomeRules(
    failure_keys=("api_error", "read_error", "frame_error", "parse_error", "too_short"),
    warning_rules=(NO_CAPTION_WARNING, ("audio_error", _no_audio_warning)),
)

_NON_MEDIA_TYPES = frozenset({"audio", "model"})


def _auto_caption_outcomes(caption_format: CaptionFormat) -> tuple[PlanOutcome, ...]:
    keep_label = "Keep, complete" if caption_format == "ideogram" else "Keep, long enough"
    return (
        PlanOutcome(key="from_scratch", tone="run", label="Write a caption", active=True),
        PlanOutcome(key="draft", tone="attn", label="Expand a short draft", active=True),
        PlanOutcome(key="keep", tone="dim", label=keep_label),
        PlanOutcome(key="unsupported", tone="dim", label="Skip, format not supported", rare=True),
    )


def _auto_caption_problem(ctx: PlanContext, scope: Scope) -> str | None:
    if scope.as_step:
        return None
    if load_sysprompt(scope.folder) is None:
        return "Add a system prompt in Instructions first."
    return vision_plan_problem(ctx, scope)


def plan_auto_caption(
    ctx: PlanContext, scope: Scope, settings: AutoCaptionJobSettings
) -> OperationPlan:
    """Classify scoped captions using one folder scandir, counting shared stems once."""
    problem = _auto_caption_problem(ctx, scope)
    items = ctx.folder_view.files(scope)
    stems = {
        stem_key_for_name(item.name) for item in items if item.media_type not in _NON_MEDIA_TYPES
    }
    captions = read_folder_captions(scope.folder, stems, normalized=True)
    threshold = ctx.settings.draft_caption_threshold

    def classify(item: FolderFile) -> str:
        read = captions.get(stem_key_for_name(item.name), NO_CAPTION_FILE)
        if settings.caption_format == "text":
            if read.status in ("none", "empty"):
                return "from_scratch"
            if read.status != "text" or read.text is None:
                return "unsupported"
            if not read.text.startswith("{"):
                return "keep" if len(read.text) > threshold else "draft"
        draft, status = _draft_caption(
            reference_from_read(read),
            settings.caption_format,
            media_kind="video" if item.media_type == "video" else "image",
            threshold=threshold,
        )
        if status in ("skipped_long", SKIPPED_COMPLETE):
            return "keep"
        if status == SKIPPED_VIDEO or draft is None:
            return "unsupported"
        return "from_scratch" if not draft else "draft"

    return build_plan(
        items,
        _auto_caption_outcomes(settings.caption_format),
        classify,
        problem=problem,
        shared_stem=True,
    )


def _prepare_auto_caption(_ctx: RunContext, scope: Scope, settings: AutoCaptionJobSettings) -> None:
    # An Ideogram 4 run captions images alone, so it never sends audio.
    audio = settings.caption_audio and settings.caption_format != "ideogram"
    validate_auto_caption_folder(scope.folder, caption_audio=audio)


def _run_auto_caption(
    ctx: RunContext,
    scope: Scope,
    settings: AutoCaptionJobSettings,
    _prepared: object,
) -> RunResult:
    raw = run_auto_caption_job(
        scope.folder,
        thinking=settings.thinking,
        caption_audio=settings.caption_audio,
        caption_format=settings.caption_format,
        on_progress=ctx.on_progress,
        should_cancel=ctx.should_cancel,
        selected_paths=scope.files,
        journal=caption_undo_journal(ctx),
        on_thinking=ctx.thinking_recorder,
        changes=ctx.changes,
        app_settings=ctx.settings,
    )
    return caption_result(raw)


AUTO_CAPTION_OPERATION: Operation[AutoCaptionJobSettings] = Operation(
    id="auto_caption",
    label="Auto-caption",
    settings=AutoCaptionJobSettings,
    plan=plan_auto_caption,
    prepare=_prepare_auto_caption,
    run=_run_auto_caption,
    verdict=caption_verdict("auto_caption", auto_caption_failure_message, OUTCOME_RULES),
    memory=caption_memory("auto_caption", AutoCaptionJobSettings),
    step_settings=AutoCaptionJobSettings,
    undo=undo_caption_writes,
    undo_kind="undo",
    needs="vision",
    slot="vision",
    instruction_files=lambda _settings: frozenset({SYSPROMPT_FILENAME}),
    outcome_rules=OUTCOME_RULES,
    thread_prefix="auto-caption",
)
