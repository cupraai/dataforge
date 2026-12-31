"""Rewrite captions with the local model from a user instruction, optionally with the media."""

from __future__ import annotations

import json
import textwrap
from dataclasses import dataclass, replace
from pathlib import Path

from dataforge.assets.changes import Changes
from dataforge.assets.claims import MediaBusyError
from dataforge.assets.constants import MEDIA_EXTENSIONS, SYSPROMPT_FILENAME
from dataforge.assets.probe.stills import MediaFrames, MediaKind, media_kind_for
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
from dataforge.modules.captions.backup_dir import back_up_caption, ensure_backup_dir
from dataforge.modules.captions.batch import (
    caption_memory,
    caption_result,
    caption_undo_journal,
    caption_verdict,
    vision_plan_problem,
)
from dataforge.modules.captions.constants import CAPTION_EDIT_PREVIEW_LIMIT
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
    save_caption_undoably,
    stem_key_for_name,
)
from dataforge.modules.captions.ideogram import (
    JsonString,
    ideogram_description,
    ideogram_prose_fields,
    is_ideogram_caption,
    parse_prose_fields,
    with_ideogram_prose,
)
from dataforge.modules.captions.messages import model_server_hint
from dataforge.modules.captions.model_media import (
    FRAME_ERROR,
    MediaLoadError,
    PreparedVisionMedia,
    encode_first_attempt,
    keyframe_sentence,
    load_media_images,
    request_vision_text,
)
from dataforge.modules.captions.sysprompt import load_placed_sysprompt, place_sysprompt
from dataforge.modules.captions.undo import undo_caption_writes
from dataforge.modules.captions.vision_runner import (
    SlotAcquirer,
    VisionItem,
    VisionWorkload,
    always_acquired,
    run_vision_job,
)
from dataforge.modules.captions.wire import (
    CaptionEditPreviewSample,
    EditCaptionsJobSettings,
    EditCaptionsPreviewResponse,
    EditCaptionsRunSettings,
    SyspromptPlacement,
)
from dataforge.platform.model_server.client import (
    CANCELLED,
    ModelOutcome,
    ModelSettings,
    StreamAbort,
    StreamGuard,
    call_with_retries,
    clean_model_text,
    close_model_client,
    run_chat_completion,
    strip_code_fences,
    visible_stream_answer,
)
from dataforge.platform.model_server.served_model import ThinkingObserver, model_session
from dataforge.platform.model_server.settings import DEFAULT_THINKING
from dataforge.platform.settings import EffectiveSettings
from dataforge.platform.wire import Thinking

REJECTED = "rejected"
UNCHANGED = "unchanged"


# Omit one and the progress bar stops short of ``total``.
PROCESSED_STAT_KEYS = (
    "success",
    UNCHANGED,
    REJECTED,
    NO_CAPTION_STATUS,
    "busy",
    "read_error",
    FRAME_ERROR,
    "api_error",
    "write_error",
    CAPTION_CHANGED_STATUS,
)

MIN_EDIT_LENGTH_RATIO = 0.25
MAX_EDIT_LENGTH_RATIO = 4.0
# With the media in hand an edit may grow a short caption past the ratio.
MAX_VISION_EDIT_CHARS = 1500

# Floor for "shorten to one sentence"; not ``DRAFT_CAPTION_THRESHOLD``.
MIN_EDITED_CAPTION_CHARS = 40

# Headroom above edit_rejection_reason's ceiling for stripped prefixes, quotes, or fences.
EDIT_STREAM_ABORT_MARGIN = 128

_QUOTE_PAIRS = (('"', '"'), ("'", "'"), ("“", "”"))


_VISION_MEDIA_WORDING: dict[MediaKind, tuple[str, str]] = {
    "image": ("the image it describes", "the image"),
    "video": ("keyframes from the video it describes", "the keyframes"),
}


def build_edit_system_prompt(
    instruction: str,
    *,
    media_kind: MediaKind | None = None,
    sysprompt: str | None = None,
    sysprompt_placement: SyspromptPlacement = "off",
    ideogram: bool = False,
) -> str:
    """Built once per job so the prefix cache stays warm.

    ``ideogram`` is for an Ideogram JSON caption, which the model gets as its text fields.
    """
    if media_kind is None:
        given = "The caption text is all you are given."
        keep_rule = (
            "- Keep every detail the caption already states, unless the edit is to remove it."
        )
        add_rule = "- Add nothing the caption does not already state."
    else:
        sent, seen = _VISION_MEDIA_WORDING[media_kind]
        given = f"You are also given {sent}. Use {seen} to check and add what the edit asks for."
        keep_rule = (
            "- Keep every detail the caption already states, unless the edit is to remove or "
            "correct it."
        )
        add_rule = f"- Add only details the edit asks for that are clearly visible in {seen}."

    if ideogram:
        given = (
            "The caption is an Ideogram JSON caption, given as an object from each of its text "
            "fields (Description, the Style fields, Background, and Element N for each element's "
            f"description) to that field's text. {given}"
        )
        output = textwrap.dedent(
            """
            # Output Format
            Reply with the same JSON object and nothing else: the same keys, each holding that
            field's edited text, or its text unchanged when the edit does not concern it. No code
            fences, no markdown, no preamble, and no note about what you changed.
            """
        ).strip()
    else:
        output = textwrap.dedent(
            """
            # Output Format
            Reply with the edited caption and nothing else: plain prose, no quotation marks
            around it, no code fences, no markdown, no preamble, and no note about what you
            changed. The first character of your reply is the first character of the caption.
            """
        ).strip()

    sections = [
        textwrap.dedent(
            """
            # Role
            You are a caption editor for LoRA training data.
            """
        ).strip(),
        "# Objective\nRewrite the caption you are given so that it satisfies the requested "
        f"edit, and return the rewritten caption. {given}",
        *place_sysprompt(f"# Edit to apply\n{instruction.strip()}", sysprompt, sysprompt_placement),
        # Judging only; output mechanics here break verify-captions.
        "\n".join(
            (
                "# Rules",
                "- Make the requested edit and change nothing else.",
                keep_rule,
                add_rule,
                "- When the edit does not apply to this caption, return the caption unchanged.",
            )
        ),
        output,
    ]

    return "\n\n".join(sections)


def build_edit_system_prompts(
    instruction: str,
    *,
    vision: bool,
    sysprompt: str | None = None,
    sysprompt_placement: SyspromptPlacement = "off",
    ideogram: bool = False,
) -> dict[MediaKind, str]:
    def build(media_kind: MediaKind | None) -> str:
        return build_edit_system_prompt(
            instruction,
            media_kind=media_kind,
            sysprompt=sysprompt,
            sysprompt_placement=sysprompt_placement,
            ideogram=ideogram,
        )

    if not vision:
        prompt = build(None)
        return {"image": prompt, "video": prompt}
    return {kind: build(kind) for kind in _VISION_MEDIA_WORDING}


def build_edit_user_text(
    caption: str,
    media_kind: MediaKind | None = None,
    frame_count: int = 1,
    seconds: float | None = None,
    *,
    ideogram: bool = False,
) -> str:
    """Set only when the media is sent with the caption."""
    if media_kind == "video":
        media_line = f"{keyframe_sentence(frame_count, seconds)}\n"
    elif media_kind == "image":
        media_line = "The image this caption describes is attached.\n"
    else:
        media_line = ""
    if ideogram:
        return (
            f"Caption fields to edit:\n{caption.strip()}\n\n"
            f"{media_line}"
            "Apply the edit from the system instructions to these fields. "
            "Output only the JSON object."
        )
    return (
        f"Caption to edit:\n{caption.strip()}\n\n"
        f"{media_line}"
        "Apply the edit from the system instructions to this caption. "
        "Output only the edited caption."
    )


def strip_wrapping_quotes(text: str) -> str:
    """Keeps a caption that is itself a quotation."""
    stripped = text.strip()
    if len(stripped) < 2:
        return stripped

    for opening, closing in _QUOTE_PAIRS:
        if stripped.startswith(opening) and stripped.endswith(closing):
            interior = stripped[1:-1]
            if opening not in interior and closing not in interior:
                return interior.strip()

    return stripped


def clean_edited_caption(raw_text: str) -> str:
    return strip_wrapping_quotes(strip_code_fences(clean_model_text(raw_text))).strip()


def edit_length_ceiling(original: str, *, vision: bool = False) -> float:
    ceiling = len(original.strip()) * MAX_EDIT_LENGTH_RATIO
    return max(ceiling, MAX_VISION_EDIT_CHARS) if vision else ceiling


def edit_stream_guard(original: str, *, vision: bool = False) -> StreamGuard:
    """Abort once the visible answer (past ``</think>``) is guaranteed to fail length checks."""
    abort_limit = edit_length_ceiling(original, vision=vision) + EDIT_STREAM_ABORT_MARGIN

    def guard(content: str, _reasoning: str) -> StreamAbort | None:
        answer = visible_stream_answer(content)
        if len(answer) <= abort_limit:
            return None
        # Collapsed whitespace is a strict lower bound for both prose and indent=2 JSON.
        if len(" ".join(answer.split())) > abort_limit:
            return StreamAbort(
                reason="edited caption exceeded maximum length guardrail",
                return_partial=True,
            )
        return None

    return guard


def edit_rejection_reason(original: str, edited: str, *, vision: bool = False) -> str | None:
    """``None`` when the reply is a valid edited caption."""
    edited = edited.strip()
    if not edited:
        return "The model returned no text."

    reference = len(original.strip())
    if len(edited) > edit_length_ceiling(original, vision=vision):
        return "The model returned far more text than the caption it was given."

    if len(edited) < reference * MIN_EDIT_LENGTH_RATIO and len(edited) < MIN_EDITED_CAPTION_CHARS:
        return "The model returned too little text to be the edited caption."

    return None


def list_edit_captions_media(folder: Path) -> list[Path]:
    return list_folder_media(folder, MEDIA_EXTENSIONS, order="mtime")


def validate_edit_captions_folder(folder: Path, *, instruction: str = "") -> None:
    require_folder(folder)

    if not instruction.strip():
        raise ValueError("Enter an instruction for the edit")

    if not list_edit_captions_media(folder):
        raise ValueError("No supported images or videos found in folder")


def edit_caption(
    client,
    system_prompt: str,
    caption: str,
    *,
    settings: ModelSettings,
    frames: MediaFrames | None = None,
    media_kind: MediaKind = "image",
    attempt: int = 1,
    ideogram: bool = False,
    prepared_b64: list[str] | None = None,
    should_cancel: ShouldCancel | None = None,
    stream_guard: StreamGuard | None = None,
) -> str | None:
    """Text-only unless ``frames`` is given."""
    if frames is not None:
        return request_vision_text(
            client,
            system_prompt,
            frames,
            build_edit_user_text(
                caption, media_kind, len(frames.images), frames.seconds, ideogram=ideogram
            ),
            media_kind=media_kind,
            settings=settings,
            attempt=attempt,
            prepared_b64=prepared_b64,
            should_cancel=should_cancel,
            stream_guard=stream_guard,
        )

    return run_chat_completion(
        client,
        [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": build_edit_user_text(caption, ideogram=ideogram)},
        ],
        settings,
        should_cancel=should_cancel,
        stream_guard=stream_guard,
    )


@dataclass(frozen=True)
class _PreparedEdit:
    reference: ReferenceCaption
    draft: str
    media_kind: MediaKind
    fields: dict[str, JsonString] | None
    model_caption: str
    media: PreparedVisionMedia | None


def _prepare_edit(
    media_path: Path,
    *,
    vision: bool,
    settings: ModelSettings,
    reference: ReferenceCaption | None = None,
    reference_caption: str | None = None,
) -> _PreparedEdit | tuple[str, str | None]:
    if reference is not None:
        resolved_ref = reference
    elif reference_caption is not None:
        resolved_ref = ReferenceCaption(reference_caption, "ok", None)
    else:
        resolved_ref = load_reference_caption(media_path)

    if resolved_ref.status != "ok" or resolved_ref.text is None:
        return resolved_ref.status, None

    draft = resolved_ref.text
    media_kind = media_kind_for(media_path)
    fields = ideogram_prose_fields(draft) if is_ideogram_caption(draft) else None
    if fields is not None:
        model_caption = json.dumps(
            {label: string.value for label, string in fields.items()},
            ensure_ascii=False,
            indent=2,
        )
    else:
        model_caption = draft

    media: PreparedVisionMedia | None = None
    if vision:
        loaded = load_media_images(media_path, settings=settings.app_settings)
        if isinstance(loaded, MediaLoadError):
            return loaded.status, loaded.message or "Could not read the media."
        images_b64 = encode_first_attempt(
            loaded, media_kind=media_kind, settings=settings.app_settings
        )
        if not images_b64:
            return "read_error", "Could not encode the media for the model."
        media = PreparedVisionMedia(frames=loaded, images_b64=images_b64)

    return _PreparedEdit(
        reference=resolved_ref,
        draft=draft,
        media_kind=media_kind,
        fields=fields,
        model_caption=model_caption,
        media=media,
    )


def _infer_edit(
    client,
    media_path: Path,
    system_prompts: dict[MediaKind, str],
    prepared: _PreparedEdit,
    *,
    vision: bool,
    settings: ModelSettings,
    should_cancel: ShouldCancel | None = None,
    ideogram_prompts: dict[MediaKind, str] | None = None,
    acquire_slot: SlotAcquirer = always_acquired,
    on_abandon=None,
) -> ModelOutcome[str]:
    fields = prepared.fields
    prompts = (ideogram_prompts or system_prompts) if fields is not None else system_prompts
    frames = prepared.media.frames if prepared.media is not None else None
    prepared_b64 = prepared.media.images_b64 if prepared.media is not None else None
    guard = edit_stream_guard(prepared.model_caption, vision=vision)

    def attempt(number: int) -> ModelOutcome[str]:
        with acquire_slot() as acquired:
            if not acquired:
                return ModelOutcome(status=CANCELLED)
            raw = edit_caption(
                client,
                prompts[prepared.media_kind],
                prepared.model_caption,
                settings=settings,
                frames=frames,
                media_kind=prepared.media_kind,
                attempt=number,
                ideogram=fields is not None,
                prepared_b64=prepared_b64,
                should_cancel=should_cancel,
                stream_guard=guard,
            )
        if raw is None:
            return ModelOutcome(
                status="api_error",
                message="Model request failed or returned no content.",
            )

        if fields is not None:
            return _ideogram_outcome(
                prepared.draft, fields, prepared.model_caption, raw, vision=vision
            )

        edited = clean_edited_caption(raw)
        reason = edit_rejection_reason(prepared.draft, edited, vision=vision)
        if reason is not None:
            return ModelOutcome(status=REJECTED, value=edited, message=reason)

        return ModelOutcome(status="success", value=edited)

    abandon = on_abandon if on_abandon is not None else lambda: close_model_client(client)
    return call_with_retries(
        attempt,
        job_label="Edit captions",
        media_name=media_path.name,
        should_cancel=should_cancel,
        on_abandon=abandon,
    )


def process_media(
    client,
    media_path: Path,
    system_prompts: dict[MediaKind, str],
    *,
    vision: bool = False,
    settings: ModelSettings,
    should_cancel: ShouldCancel | None = None,
    reference_caption: str | None = None,
    ideogram_prompts: dict[MediaKind, str] | None = None,
) -> tuple[str | None, str, str | None]:
    """An Ideogram caption is edited through its text fields, so its JSON stays as written."""
    prepared = _prepare_edit(
        media_path,
        vision=vision,
        settings=settings,
        reference_caption=reference_caption,
    )
    if not isinstance(prepared, _PreparedEdit):
        status, message = prepared
        return None, status, message

    outcome = _infer_edit(
        client,
        media_path,
        system_prompts,
        prepared,
        vision=vision,
        settings=settings,
        should_cancel=should_cancel,
        ideogram_prompts=ideogram_prompts,
    )
    return outcome.value, outcome.status, outcome.message


def _job_prompts(
    folder: Path, instruction: str, *, vision: bool, sysprompt_placement: SyspromptPlacement
) -> tuple[dict[MediaKind, str], dict[MediaKind, str]]:
    """The prompts for prose captions, then for Ideogram ones."""
    sysprompt = load_placed_sysprompt(folder, sysprompt_placement)
    prompts = (
        build_edit_system_prompts(
            instruction,
            vision=vision,
            sysprompt=sysprompt,
            sysprompt_placement=sysprompt_placement,
            ideogram=ideogram,
        )
        for ideogram in (False, True)
    )
    return next(prompts), next(prompts)


def _ideogram_outcome(
    caption: str,
    fields: dict[str, JsonString],
    model_caption: str,
    raw: str,
    *,
    vision: bool,
) -> ModelOutcome[str]:
    """The caption with the model's edited fields written in place."""
    edited = parse_prose_fields(clean_model_text(raw), fields)
    if edited is None:
        return ModelOutcome(
            status=REJECTED, message="The model did not return the caption's fields as text."
        )
    reason = edit_rejection_reason(
        model_caption, json.dumps(edited, ensure_ascii=False, indent=2), vision=vision
    )
    if reason is not None:
        return ModelOutcome(status=REJECTED, message=reason)
    values = {fields[label].path: value.strip() for label, value in edited.items()}
    return ModelOutcome(status="success", value=with_ideogram_prose(caption, values))


def _log_text(caption: str) -> str:
    """What the job log shows of a written caption: an Ideogram caption's description."""
    return ideogram_description(caption) if is_ideogram_caption(caption) else caption.strip()


def preview_caption_edits(
    folder: Path,
    *,
    instruction: str = "",
    thinking: Thinking = DEFAULT_THINKING,
    vision: bool = False,
    sysprompt_placement: SyspromptPlacement = "off",
    selected_paths: list[Path] | None = None,
    on_thinking: ThinkingObserver | None = None,
    app_settings: EffectiveSettings,
) -> EditCaptionsPreviewResponse:
    """Up to three readable captions, without writing sidecars."""
    validate_edit_captions_folder(folder, instruction=instruction)
    media_files = filter_media_list(list_edit_captions_media(folder), selected_paths)
    system_prompts, ideogram_prompts = _job_prompts(
        folder, instruction, vision=vision, sysprompt_placement=sysprompt_placement
    )
    samples: list[CaptionEditPreviewSample] = []

    with model_session(
        None,
        thinking=thinking,
        on_thinking=on_thinking,
        app_settings=app_settings,
    ) as (
        client,
        settings,
    ):
        # A shared caption is edited once.
        for target in caption_targets(media_files):
            media_path = target.primary
            original = load_reference_caption(media_path).text
            if original is None:
                continue
            edited, status, message = process_media(
                client,
                media_path,
                system_prompts,
                vision=vision,
                settings=settings,
                reference_caption=original,
                ideogram_prompts=ideogram_prompts,
            )
            samples.append(
                CaptionEditPreviewSample(
                    name=media_path.name,
                    before=original,
                    after=edited if status == "success" else None,
                    error=None
                    if status == "success"
                    else message or "Could not preview this caption.",
                )
            )
            if len(samples) >= CAPTION_EDIT_PREVIEW_LIMIT:
                break

    return EditCaptionsPreviewResponse(samples=samples)


def _initial_job_stats(total: int) -> dict[str, int]:
    return {
        "total": total,
        "success": 0,
        UNCHANGED: 0,
        REJECTED: 0,
        NO_CAPTION_STATUS: 0,
        "busy": 0,
        "read_error": 0,
        FRAME_ERROR: 0,
        "api_error": 0,
        "write_error": 0,
        CAPTION_CHANGED_STATUS: 0,
        "cancelled": 0,
    }


def run_edit_captions_job(
    folder: Path,
    *,
    instruction: str = "",
    backup: bool = True,
    model: str | None = None,
    thinking: Thinking = DEFAULT_THINKING,
    vision: bool = False,
    sysprompt_placement: SyspromptPlacement = "off",
    on_progress: ProgressCallback | None = None,
    should_cancel: ShouldCancel | None = None,
    selected_paths: list[Path] | None = None,
    journal: CaptionJournal | None = None,
    on_thinking: ThinkingObserver | None = None,
    changes: Changes,
    app_settings: EffectiveSettings,
) -> dict[str, object]:
    validate_edit_captions_folder(folder, instruction=instruction)

    system_prompts, ideogram_prompts = _job_prompts(
        folder, instruction, vision=vision, sysprompt_placement=sysprompt_placement
    )
    media_files = filter_media_list(list_edit_captions_media(folder), selected_paths)
    targets = caption_targets(media_files)
    stems = {stem_key_for_name(target.primary.name) for target in targets}
    folder_captions = read_folder_captions(folder, stems, normalized=True)

    def vision_item(target: CaptionTarget) -> VisionItem[CaptionTarget]:
        read = folder_captions.get(stem_key_for_name(target.primary.name), NO_CAPTION_FILE)
        ideogram_flag = (
            read.status == "text" and read.text is not None and is_ideogram_caption(read.text)
        )
        workload: VisionWorkload = media_kind_for(target.primary) if vision else "text"
        media_rank = 0 if workload != "video" else 1
        return VisionItem(
            item=target,
            media_path=target.primary,
            workload=workload,
            group_key=(media_rank, 1 if ideogram_flag else 0),
            shared_with=tuple(target.shared_with),
        )

    vision_items = [vision_item(target) for target in targets]

    backup_dir = ensure_backup_dir(folder) if backup else None

    def backup_before_write(caption_path: Path) -> None:
        assert backup_dir is not None
        try:
            back_up_caption(caption_path, backup_dir, changes=changes)
        except OSError as exc:
            # A failed backup would break the restore promise.
            raise OSError(f"Could not back up the caption: {exc}") from exc

    with model_session(
        model,
        thinking=thinking,
        on_thinking=on_thinking,
        app_settings=app_settings,
    ) as (
        client,
        settings,
    ):

        def prepare(target: CaptionTarget) -> _PreparedEdit | FileOutcome:
            prepared = _prepare_edit(target.primary, vision=vision, settings=settings)
            if isinstance(prepared, _PreparedEdit):
                return prepared
            status, message = prepared
            return FileOutcome.counted(status, message)

        def infer(
            target: CaptionTarget,
            prepared: _PreparedEdit,
            phase_settings: ModelSettings,
            acquire_slot: SlotAcquirer,
            cancel: ShouldCancel | None,
            abandon,
        ) -> tuple[str | None, FileOutcome | None]:
            outcome = _infer_edit(
                client,
                target.primary,
                system_prompts,
                prepared,
                vision=vision,
                settings=phase_settings,
                should_cancel=cancel,
                ideogram_prompts=ideogram_prompts,
                acquire_slot=acquire_slot,
                on_abandon=abandon,
            )
            if outcome.status == "cancelled":
                return None, FileOutcome.cancelled()
            if outcome.status != "success" or outcome.value is None:
                return None, FileOutcome.counted(outcome.status, outcome.message)
            if outcome.value.strip() == prepared.draft.strip():
                return None, FileOutcome.counted(
                    UNCHANGED, message="The edit did not change this caption"
                )
            return outcome.value, None

        def commit(target: CaptionTarget, prepared: _PreparedEdit, edited: str) -> FileOutcome:
            try:
                save_caption_undoably(
                    target.primary,
                    edited,
                    base_revision=prepared.reference.revision,
                    before_write=backup_before_write if backup_dir is not None else None,
                    journal=journal,
                    changes=changes,
                )
            except MediaBusyError as exc:
                return FileOutcome.counted("busy", exc)
            except CaptionConflictError as exc:
                return FileOutcome.counted(CAPTION_CHANGED_STATUS, f"{exc}; that edit was kept")
            except (OSError, ValueError) as exc:
                return FileOutcome.counted("write_error", exc)

            return FileOutcome.counted("success", description=_log_text(edited))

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


def edit_captions_failure_message(stats: dict[str, int], *, model: str | None = None) -> str | None:
    """``rejected`` and ``no_caption`` are warnings, not failures."""
    api_errors = count_stats(stats, "api_error")
    read_errors = count_stats(stats, "read_error")
    frame_errors = count_stats(stats, "frame_error")
    write_errors = count_stats(stats, "write_error", "busy")
    if api_errors + read_errors + frame_errors + write_errors == 0:
        return None

    parts = [
        plural_message(count, one, many)
        for count, one, many in (
            (
                api_errors,
                "1 caption failed its model request or returned no content",
                "{n} captions failed their model requests or returned no content",
            ),
            (read_errors, "1 caption could not be read", "{n} captions could not be read"),
            (
                frame_errors,
                "1 video could not yield keyframes",
                "{n} videos could not yield keyframes",
            ),
            (
                write_errors,
                "1 caption could not be backed up or written",
                "{n} captions could not be backed up or written",
            ),
        )
        if count
    ]
    summary = "; ".join(parts) + "."

    if api_errors and not read_errors and not frame_errors and not write_errors:
        return f"{summary} {model_server_hint('model', model=model)}"
    return summary


def _rejected_warning(count: int) -> str | None:
    if count == 0:
        return None
    if count == 1:
        return "1 caption came back in a form the job would not write, and was left unchanged."
    return f"{count} captions came back in a form the job would not write, and were left unchanged."


OUTCOME_RULES = OutcomeRules(
    warning_rules=(NO_CAPTION_WARNING, ("rejected", _rejected_warning)),
)

_NON_MEDIA_TYPES = frozenset({"audio", "model"})

_EDIT_OUTCOMES: tuple[PlanOutcome, ...] = (
    PlanOutcome(key="write", tone="run", label="Rewrite", active=True),
    PlanOutcome(key="keep", tone="dim", label="Skip, no caption"),
)


def _edit_captions_problem(
    ctx: PlanContext, scope: Scope, settings: EditCaptionsRunSettings
) -> str | None:
    if not settings.instruction.strip():
        return "Enter an instruction."
    return vision_plan_problem(ctx, scope)


def plan_edit_captions(
    ctx: PlanContext, scope: Scope, settings: EditCaptionsRunSettings
) -> OperationPlan:
    """Classify scoped captions for rewriting, counting shared stems once."""
    problem = _edit_captions_problem(ctx, scope, settings)
    items = ctx.folder_view.files(scope)
    stems = {
        stem_key_for_name(item.name) for item in items if item.media_type not in _NON_MEDIA_TYPES
    }
    captions = read_folder_captions(scope.folder, stems, normalized=True)

    def classify(item: FolderFile) -> str:
        read = captions.get(stem_key_for_name(item.name), NO_CAPTION_FILE)
        return "write" if read.status == "text" else "keep"

    return build_plan(items, _EDIT_OUTCOMES, classify, problem=problem, shared_stem=True)


def sample_edit_captions(
    ctx: RunContext, scope: Scope, settings: EditCaptionsRunSettings
) -> EditCaptionsPreviewResponse:
    return preview_caption_edits(
        scope.folder,
        instruction=settings.instruction,
        thinking=settings.thinking,
        vision=settings.vision,
        sysprompt_placement=settings.sysprompt_placement,
        selected_paths=scope.files,
        on_thinking=ctx.thinking_recorder,
        app_settings=ctx.settings,
    )


def _prepare_edit_captions(
    _ctx: RunContext, scope: Scope, settings: EditCaptionsRunSettings
) -> None:
    validate_edit_captions_folder(scope.folder, instruction=settings.instruction)


def _run_edit_captions(
    ctx: RunContext,
    scope: Scope,
    settings: EditCaptionsRunSettings,
    _prepared: object,
) -> RunResult:
    raw = run_edit_captions_job(
        scope.folder,
        instruction=settings.instruction,
        backup=settings.backup,
        thinking=settings.thinking,
        vision=settings.vision,
        sysprompt_placement=settings.sysprompt_placement,
        on_progress=ctx.on_progress,
        should_cancel=ctx.should_cancel,
        selected_paths=scope.files,
        journal=caption_undo_journal(ctx),
        on_thinking=ctx.thinking_recorder,
        changes=ctx.changes,
        app_settings=ctx.settings,
    )
    result = caption_result(raw)
    error = edit_captions_failure_message(result.stats, model=ctx.settings.vision_model)
    return replace(result, error=error) if error is not None else result


def _edit_instruction_files(settings: EditCaptionsRunSettings) -> frozenset[str]:
    return frozenset() if settings.sysprompt_placement == "off" else frozenset({SYSPROMPT_FILENAME})


EDIT_CAPTIONS_OPERATION: Operation[EditCaptionsRunSettings] = Operation(
    id="edit_captions",
    label="Edit captions",
    settings=EditCaptionsRunSettings,
    plan=plan_edit_captions,
    prepare=_prepare_edit_captions,
    run=_run_edit_captions,
    verdict=caption_verdict("edit_captions", edit_captions_failure_message, OUTCOME_RULES),
    sample=sample_edit_captions,
    sample_response=EditCaptionsPreviewResponse,
    sample_mode="manual",
    memory=caption_memory("edit_captions", EditCaptionsJobSettings),
    step_settings=EditCaptionsRunSettings,
    undo=undo_caption_writes,
    undo_kind="undo",
    needs="vision",
    slot="vision",
    instruction_files=_edit_instruction_files,
    outcome_rules=OUTCOME_RULES,
    thread_prefix="edit-captions",
)
