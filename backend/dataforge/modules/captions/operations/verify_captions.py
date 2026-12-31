from __future__ import annotations

import json
import re
import textwrap
from dataclasses import dataclass, replace
from pathlib import Path

from dataforge.assets.changes import Changes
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
from dataforge.engine.outcome import OutcomeRules
from dataforge.engine.runner import FileOutcome, ProgressCallback, ShouldCancel
from dataforge.engine.scope import filter_media_list, list_folder_media, require_folder
from dataforge.engine.wire import OperationPlan
from dataforge.modules.captions.batch import (
    caption_memory,
    caption_result,
    caption_verdict,
    vision_plan_problem,
)
from dataforge.modules.captions.constants import MAX_ISSUE_FIXES
from dataforge.modules.captions.files import (
    NO_CAPTION_FILE,
    NO_CAPTION_STATUS,
    load_reference_caption,
    normalize_issue_fixes,
    normalize_issue_text,
    read_folder_captions,
    save_issue_findings,
    stem_key_for_name,
)
from dataforge.modules.captions.ideogram import ideogram_outline, is_ideogram_caption
from dataforge.modules.captions.messages import model_server_hint
from dataforge.modules.captions.model_media import (
    MediaLoadError,
    PreparedVisionMedia,
    encode_first_attempt,
    keyframe_sentence,
    load_media_images,
    request_vision_text,
)
from dataforge.modules.captions.sysprompt import load_placed_sysprompt, place_sysprompt
from dataforge.modules.captions.vision_runner import (
    SlotAcquirer,
    VisionItem,
    always_acquired,
    run_vision_job,
)
from dataforge.modules.captions.wire import SyspromptPlacement, VerifyCaptionsJobSettings
from dataforge.platform.model_server.client import (
    CANCELLED,
    ModelOutcome,
    ModelSettings,
    call_with_retries,
    clean_model_text,
    close_model_client,
    strip_code_fences,
)
from dataforge.platform.model_server.served_model import ThinkingObserver, model_session
from dataforge.platform.model_server.settings import DEFAULT_THINKING
from dataforge.platform.settings import EffectiveSettings
from dataforge.platform.wire import Thinking


@dataclass(frozen=True)
class VerificationResult:
    fixes: tuple[str, ...]
    #: The caption revision the verdict judged, so a later edit shows it stale.
    caption_revision: str | None = None


def _extract_json_object(text: str) -> dict | None:
    decoder = json.JSONDecoder()
    start = 0
    while start < len(text):
        start = text.find("{", start)
        if start < 0:
            return None

        try:
            data, _end = decoder.raw_decode(text, start)
        except json.JSONDecodeError:
            start += 1
            continue

        if isinstance(data, dict):
            return data
        start += 1

    return None


def _response_preview(raw: str, *, limit: int = 160) -> str:
    compact = " ".join(raw.split())
    if len(compact) <= limit:
        return compact
    return f"{compact[: limit - 1]}…"


def _coerce_bool(value: object) -> bool | None:
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        normalized = value.strip().lower()
        if normalized in {"true", "yes"}:
            return True
        if normalized in {"false", "no"}:
            return False
    return None


def _has_substantive_issues(issues: str) -> bool:
    return issues.strip().lower() not in {"", "none", "n/a"}


_ENUMERATION_MARKER = re.compile(r"^\s*(?:[-*]|\d+[.)])\s+")
# "1." is indistinguishable from a sentence end.
_MARKER_ONLY = re.compile(r"^\s*(?:[-*]|\d+[.)])\s*$")
# Qwen continues one finding after a semicolon.
_SENTENCE_TERMINATORS = frozenset(".!?")
# "etc." often ends a sentence, so it splits.
_NON_TERMINAL_ABBREVIATION = re.compile(r"(?:^|[\s(\"'])(?:e\.g|i\.e|vs|cf)$", re.IGNORECASE)


def _ends_sentence(text: str, index: int) -> bool:
    """Ellipses, decimals and "e.g." do not end a sentence."""
    if text[index] == "." and index > 0 and text[index - 1] == ".":
        return False
    if text[index] == "." and _NON_TERMINAL_ABBREVIATION.search(text, 0, index):
        return False

    next_char = text[index + 1 : index + 2]
    return not next_char or next_char.isspace()


def split_fix_sentences(text: str) -> list[str]:
    """Double-quoted spans are atomic."""
    sentences: list[str] = []
    start = 0
    in_quote = False
    for index, char in enumerate(text):
        if char == '"':
            in_quote = not in_quote
        elif char in _SENTENCE_TERMINATORS and not in_quote and _ends_sentence(text, index):
            sentences.append(text[start : index + 1])
            start = index + 1

    sentences.append(text[start:])
    cleaned = (
        _ENUMERATION_MARKER.sub("", sentence).strip()
        for sentence in sentences
        if not _MARKER_ONLY.match(sentence)
    )
    return [sentence for sentence in cleaned if sentence]


def _parse_verification_payload(data: dict) -> VerificationResult | None:
    """The verdict gates the issue prose so the model does not flag everything."""
    correct = _coerce_bool(data.get("correct"))
    issues = data.get("issues")
    if correct is None or not isinstance(issues, str):
        return None
    if correct or not _has_substantive_issues(issues):
        return VerificationResult(fixes=())

    return VerificationResult(
        fixes=tuple(normalize_issue_fixes(split_fix_sentences(normalize_issue_text(issues))))
    )


def parse_verification_response(raw_text: str) -> VerificationResult | None:
    text = strip_code_fences(clean_model_text(raw_text))
    data: dict | None = None
    try:
        parsed = json.loads(text)
        if isinstance(parsed, dict):
            data = parsed
    except json.JSONDecodeError:
        data = _extract_json_object(text)

    if data is None:
        return None

    return _parse_verification_payload(data)


@dataclass(frozen=True)
class MediaKindWording:
    framing: str
    subject: str
    visible_ref: str
    contradict_ref: str


# Pose errors the model misses regardless of frame count.
_POSITIONING_ATTENTION = textwrap.dedent(
    """
    Pay special attention to hand and leg positioning, as these are often incorrect
    in captions even when the rest of the description is reasonable.
    """
).strip()

MEDIA_KIND_WORDING: dict[MediaKind, MediaKindWording] = {
    "image": MediaKindWording(
        framing=textwrap.dedent(
            """
            Compare the provided image to the proposed caption and judge whether the caption
            accurately describes what is visible. Flag only objective contradictions between
            the caption text and the image.
            """
        ).strip(),
        subject="image",
        visible_ref="what is visible",
        contradict_ref="the image",
    ),
    "video": MediaKindWording(
        framing=textwrap.dedent(
            """
            You are given keyframes extracted evenly across the video timeline, presented in
            chronological order. Treat them as a single continuous video. Compare them to the
            proposed caption and judge whether the caption accurately describes what is visible
            across the sequence. Flag only objective contradictions between the caption text
            and the video.
            """
        ).strip(),
        subject="video",
        visible_ref="what is visible across the keyframes",
        contradict_ref="the video",
    ),
}


def build_verification_system_prompt(
    instruction: str = "",
    *,
    media_kind: MediaKind = "image",
    sysprompt: str | None = None,
    sysprompt_placement: SyspromptPlacement = "off",
) -> str:
    wording = MEDIA_KIND_WORDING[media_kind]
    subject = wording.subject
    visible_ref = wording.visible_ref
    contradict_ref = wording.contradict_ref

    sections = [
        textwrap.dedent(
            """
            # Role
            You are a caption fact-checker for LoRA training data.
            """
        ).strip(),
        f"# Objective\n{wording.framing}\n\n{_POSITIONING_ATTENTION}",
    ]

    instruction = instruction.strip()
    instruction_section = f"# Instruction\n{instruction}" if instruction else None
    sections.extend(place_sysprompt(instruction_section, sysprompt, sysprompt_placement))

    sections.append(
        textwrap.dedent(
            f"""
            # Rules
            - Set "correct" to true when the caption matches the {subject}, including when it omits
              optional details that do **not** contradict {visible_ref}.
            - Set "correct" to false only for clear factual contradictions (wrong subject, wrong
              clothing, wrong pose, wrong setting, invented details, incorrect hand/leg positioning).
            - When you are unsure, set "correct" to true.
            - Do **not** flag caption style, formatting, or harmless omissions.

            # Output Format
            Respond exclusively with a valid JSON object (no markdown fences):
            ```json
            {{
                "correct": true or false,
                "issues": "Up to {MAX_ISSUE_FIXES} sentences, most important first. Each sentence quotes the caption's own wrong wording verbatim inside straight double quotes before stating what it should say instead; when the caption leaves something out and there is no wrong wording to quote, write that sentence with no quotation marks at all. Or 'None'."
            }}
            ```

            ## Important Output Rule
            Each issue is a single sentence, and each distinct contradiction is a separate full
            sentence. **Never** separate issues with a semicolon; do **not** use semicolons in "issues".
            Everything about one contradiction stays inside its sentence, with the quoted caption
            phrase followed by what it should say instead. The comma separating them goes after the
            closing quote, as in `"wrong wording",`, **never** inside it as in `"wrong wording,"`.
            Quoted wording is copied character-for-character from the proposed caption, **never**
            paraphrased and **never** invented; when {contradict_ref} shows something the caption
            leaves out entirely, that sentence carries no quotes.
            """
        ).strip()
    )

    return "\n\n".join(sections)


def build_verification_system_prompts(
    instruction: str = "",
    *,
    sysprompt: str | None = None,
    sysprompt_placement: SyspromptPlacement = "off",
) -> dict[MediaKind, str]:
    return {
        kind: build_verification_system_prompt(
            instruction,
            media_kind=kind,
            sysprompt=sysprompt,
            sysprompt_placement=sysprompt_placement,
        )
        for kind in MEDIA_KIND_WORDING
    }


def build_verification_user_text(
    ref_caption: str,
    media_kind: MediaKind = "image",
    frame_count: int = 1,
    seconds: float | None = None,
) -> str:
    if media_kind == "video":
        return textwrap.dedent(
            f"""
            Proposed caption to verify:
            {ref_caption.strip()}

            {keyframe_sentence(frame_count, seconds)}
            Compare this caption against the video keyframes. Output only the JSON object.
            """
        ).strip()

    return textwrap.dedent(
        f"""
        Proposed caption to verify:
        {ref_caption.strip()}

        Compare this caption against the image. Output only the JSON object.
        """
    ).strip()


def verification_caption(caption: str) -> str:
    """What the model checks: an Ideogram caption's prose by field, not its JSON."""
    if not is_ideogram_caption(caption):
        return caption
    return f"An Ideogram JSON caption, as its labelled text fields:\n{ideogram_outline(caption)}"


def list_verify_captions_media(folder: Path) -> list[Path]:
    return list_folder_media(folder, MEDIA_EXTENSIONS, order="mtime")


def verify_caption(
    client,
    media_path: Path,
    system_prompt: str,
    ref_caption: str,
    *,
    frames: MediaFrames,
    settings: ModelSettings,
    attempt: int = 1,
    prepared_b64: list[str] | None = None,
    should_cancel: ShouldCancel | None = None,
) -> str | None:
    media_kind = media_kind_for(media_path)
    return request_vision_text(
        client,
        system_prompt,
        frames,
        build_verification_user_text(ref_caption, media_kind, len(frames.images), frames.seconds),
        media_kind=media_kind,
        settings=settings,
        attempt=attempt,
        prepared_b64=prepared_b64,
        should_cancel=should_cancel,
    )


@dataclass(frozen=True)
class _PreparedVerify:
    media_kind: MediaKind
    model_caption: str
    caption_revision: str | None
    media: PreparedVisionMedia


def _prepare_verify(
    media_path: Path,
    *,
    settings: ModelSettings,
) -> _PreparedVerify | tuple[str, str | None]:
    # Per file: a shared caption is checked against each file.
    ref_caption, status, revision = load_reference_caption(media_path)
    if status != "ok" or ref_caption is None:
        return status, None

    media_kind = media_kind_for(media_path)
    frames = load_media_images(media_path, settings=settings.app_settings)
    if isinstance(frames, MediaLoadError):
        return frames.status, frames.message

    images_b64 = encode_first_attempt(frames, media_kind=media_kind, settings=settings.app_settings)
    if not images_b64:
        return "read_error", "Could not encode media for the model"

    return _PreparedVerify(
        media_kind=media_kind,
        model_caption=verification_caption(ref_caption),
        caption_revision=revision,
        media=PreparedVisionMedia(frames=frames, images_b64=images_b64),
    )


def _infer_verify(
    client,
    media_path: Path,
    system_prompts: dict[MediaKind, str],
    prepared: _PreparedVerify,
    *,
    settings: ModelSettings,
    should_cancel: ShouldCancel | None = None,
    acquire_slot: SlotAcquirer = always_acquired,
    on_abandon=None,
) -> ModelOutcome[VerificationResult]:
    system_prompt = system_prompts[prepared.media_kind]
    frames = prepared.media.frames
    prepared_b64 = prepared.media.images_b64

    def attempt(number: int) -> ModelOutcome[VerificationResult]:
        with acquire_slot() as acquired:
            if not acquired:
                return ModelOutcome(status=CANCELLED)
            raw_caption = verify_caption(
                client,
                media_path,
                system_prompt,
                prepared.model_caption,
                frames=frames,
                settings=settings,
                attempt=number,
                prepared_b64=prepared_b64,
                should_cancel=should_cancel,
            )
        if raw_caption is None:
            return ModelOutcome(
                status="api_error",
                message="Model request failed or returned no content.",
            )

        verification = parse_verification_response(raw_caption)
        if verification is None:
            return ModelOutcome(
                status="parse_error",
                message=f"Model response was not valid JSON: {_response_preview(raw_caption)}",
            )

        return ModelOutcome(status="success", value=verification)

    abandon = on_abandon if on_abandon is not None else lambda: close_model_client(client)
    outcome = call_with_retries(
        attempt,
        job_label="Verify captions",
        media_name=media_path.name,
        should_cancel=should_cancel,
        on_abandon=abandon,
    )
    if outcome.value is not None:
        outcome = replace(
            outcome,
            value=replace(outcome.value, caption_revision=prepared.caption_revision),
        )
    return outcome


def process_media(
    client,
    media_path: Path,
    system_prompts: dict[MediaKind, str],
    *,
    settings: ModelSettings,
    should_cancel: ShouldCancel | None = None,
) -> tuple[VerificationResult | None, str, str | None]:
    prepared = _prepare_verify(media_path, settings=settings)
    if not isinstance(prepared, _PreparedVerify):
        status, message = prepared
        return None, status, message

    outcome = _infer_verify(
        client,
        media_path,
        system_prompts,
        prepared,
        settings=settings,
        should_cancel=should_cancel,
    )
    return outcome.value, outcome.status, outcome.message


def validate_verify_captions_folder(folder: Path) -> None:
    require_folder(folder)

    if not list_verify_captions_media(folder):
        raise ValueError("No supported images or videos found in folder")


def _initial_job_stats(total: int) -> dict[str, int]:
    return {
        "total": total,
        "success": 0,
        "issues_found": 0,
        NO_CAPTION_STATUS: 0,
        "read_error": 0,
        "api_error": 0,
        "parse_error": 0,
        "frame_error": 0,
        "write_error": 0,
        "cancelled": 0,
    }


def run_verify_captions_job(
    folder: Path,
    *,
    model: str | None = None,
    thinking: Thinking = DEFAULT_THINKING,
    instruction: str = "",
    sysprompt_placement: SyspromptPlacement = "off",
    on_progress: ProgressCallback | None = None,
    should_cancel: ShouldCancel | None = None,
    selected_paths: list[Path] | None = None,
    on_thinking: ThinkingObserver | None = None,
    changes: Changes,
    app_settings: EffectiveSettings,
) -> dict[str, object]:
    validate_verify_captions_folder(folder)

    system_prompts = build_verification_system_prompts(
        instruction,
        sysprompt=load_placed_sysprompt(folder, sysprompt_placement),
        sysprompt_placement=sysprompt_placement,
    )
    media_files = filter_media_list(list_verify_captions_media(folder), selected_paths)
    vision_items = [
        VisionItem(
            item=media_path,
            media_path=media_path,
            workload=(kind := media_kind_for(media_path)),
            group_key=(0 if kind == "image" else 1,),
        )
        for media_path in media_files
    ]

    with model_session(
        model,
        thinking=thinking,
        on_thinking=on_thinking,
        app_settings=app_settings,
    ) as (
        client,
        settings,
    ):

        def prepare(media_path: Path) -> _PreparedVerify | FileOutcome:
            prepared = _prepare_verify(media_path, settings=settings)
            if isinstance(prepared, _PreparedVerify):
                return prepared
            status, message = prepared
            return FileOutcome.counted(status, message)

        def infer(
            media_path: Path,
            prepared: _PreparedVerify,
            phase_settings: ModelSettings,
            acquire_slot: SlotAcquirer,
            cancel: ShouldCancel | None,
            abandon,
        ) -> tuple[VerificationResult | None, FileOutcome | None]:
            outcome = _infer_verify(
                client,
                media_path,
                system_prompts,
                prepared,
                settings=phase_settings,
                should_cancel=cancel,
                acquire_slot=acquire_slot,
                on_abandon=abandon,
            )
            if outcome.status == "cancelled":
                return None, FileOutcome.cancelled()
            if outcome.status != "success" or outcome.value is None:
                return None, FileOutcome.counted(outcome.status, outcome.message)
            return outcome.value, None

        def commit(
            media_path: Path,
            _prepared: _PreparedVerify,
            verification: VerificationResult,
        ) -> FileOutcome:
            try:
                save_issue_findings(
                    media_path,
                    "fixes",
                    list(verification.fixes),
                    revision=verification.caption_revision,
                    changes=changes,
                )
            except OSError as exc:
                return FileOutcome.counted("write_error", exc)

            if not verification.fixes:
                return FileOutcome.counted("success")

            return FileOutcome(
                status="success",
                stats={"issues_found": 1, "success": 1},
                fields={"description": "; ".join(verification.fixes)},
            )

        # A sub-stat of success; it must not inflate ``processed``.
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
        )


def verify_captions_failure_message(
    stats: dict[str, int], *, model: str | None = None
) -> str | None:
    api_errors = count_stats(stats, "api_error")
    parse_errors = count_stats(stats, "parse_error")
    read_errors = count_stats(stats, "read_error")
    frame_errors = count_stats(stats, "frame_error")
    if api_errors + parse_errors + read_errors + frame_errors == 0:
        return None

    parts = [
        plural_message(count, one, many)
        for count, one, many in (
            (
                parse_errors,
                "1 file had a model response that was not valid JSON",
                "{n} files had model responses that were not valid JSON",
            ),
            (
                api_errors,
                "1 file failed its model request or returned no content",
                "{n} files failed their model requests or returned no content",
            ),
            (read_errors, "1 file could not be read", "{n} files could not be read"),
            (
                frame_errors,
                "1 video could not yield keyframes",
                "{n} videos could not yield keyframes",
            ),
        )
        if count
    ]
    summary = "; ".join(parts) + "."

    if parse_errors and not api_errors and not frame_errors:
        return (
            f"{summary} The model server may be running, but the vision model did not follow "
            "the required JSON output format."
        )
    if api_errors and not parse_errors and not frame_errors:
        return f"{summary} {model_server_hint('vision model', model=model)}"
    if frame_errors and not api_errors and not parse_errors:
        return f"{summary} The files may be corrupt or unreadable by the frame extractor."
    return (
        f"{summary} Check that the vision model is loaded and returns the JSON format from "
        "the system prompt."
    )


OUTCOME_RULES = OutcomeRules(
    failure_keys=("api_error", "parse_error", "read_error", "frame_error"),
)

_NON_MEDIA_TYPES = frozenset({"audio", "model"})

_VERIFY_OUTCOMES: tuple[PlanOutcome, ...] = (
    PlanOutcome(key="write", tone="run", label="Verify", active=True),
    PlanOutcome(key="keep", tone="dim", label="Skip, no caption"),
)


def plan_verify_captions(
    ctx: PlanContext, scope: Scope, _settings: VerifyCaptionsJobSettings
) -> OperationPlan:
    """Classify scoped files per file, since each media file is checked against its caption."""
    problem = vision_plan_problem(ctx, scope)
    items = ctx.folder_view.files(scope)
    stems = {
        stem_key_for_name(item.name) for item in items if item.media_type not in _NON_MEDIA_TYPES
    }
    captions = read_folder_captions(scope.folder, stems, normalized=True)

    def classify(item: FolderFile) -> str:
        read = captions.get(stem_key_for_name(item.name), NO_CAPTION_FILE)
        return "write" if read.status == "text" else "keep"

    return build_plan(items, _VERIFY_OUTCOMES, classify, problem=problem, shared_stem=False)


def _prepare_verify_captions(
    _ctx: RunContext, scope: Scope, _settings: VerifyCaptionsJobSettings
) -> None:
    validate_verify_captions_folder(scope.folder)


def _run_verify_captions(
    ctx: RunContext,
    scope: Scope,
    settings: VerifyCaptionsJobSettings,
    _prepared: object,
) -> RunResult:
    raw = run_verify_captions_job(
        scope.folder,
        thinking=settings.thinking,
        instruction=settings.instruction,
        sysprompt_placement=settings.sysprompt_placement,
        on_progress=ctx.on_progress,
        should_cancel=ctx.should_cancel,
        selected_paths=scope.files,
        on_thinking=ctx.thinking_recorder,
        changes=ctx.changes,
        app_settings=ctx.settings,
    )
    result = caption_result(raw)
    error = verify_captions_failure_message(result.stats, model=ctx.settings.vision_model)
    return replace(result, error=error) if error is not None else result


def _verify_instruction_files(settings: VerifyCaptionsJobSettings) -> frozenset[str]:
    return frozenset() if settings.sysprompt_placement == "off" else frozenset({SYSPROMPT_FILENAME})


VERIFY_CAPTIONS_OPERATION: Operation[VerifyCaptionsJobSettings] = Operation(
    id="verify_captions",
    label="Verify captions",
    settings=VerifyCaptionsJobSettings,
    plan=plan_verify_captions,
    prepare=_prepare_verify_captions,
    run=_run_verify_captions,
    verdict=caption_verdict("verify_captions", verify_captions_failure_message, OUTCOME_RULES),
    memory=caption_memory("verify_captions", VerifyCaptionsJobSettings),
    step_settings=VerifyCaptionsJobSettings,
    undo=None,
    undo_kind="none",
    needs="vision",
    slot="vision",
    instruction_files=_verify_instruction_files,
    outcome_rules=OUTCOME_RULES,
    thread_prefix="verify-captions",
)
