from __future__ import annotations

from pathlib import Path

from dataforge.assets.constants import MEDIA_EXTENSIONS
from dataforge.engine.messages import count_stats, plural_message
from dataforge.engine.outcome import NO_WARNING_OUTCOME_RULES
from dataforge.engine.runner import FileOutcome, ProgressCallback, ShouldCancel
from dataforge.engine.scope import filter_media_list, list_folder_media, require_folder
from dataforge.modules.captions.batch import run_caption_job
from dataforge.modules.captions.files import (
    CAPTION_CHANGED_STATUS,
    CAPTION_READ_ERROR,
    CaptionConflictError,
    CaptionTarget,
    load_reference_caption,
    save_caption_undoably,
)
from dataforge.modules.captions.ideogram import (
    JSON_ERROR,
    IdeogramCaptionError,
    ideogram_description,
    is_ideogram_caption,
    with_ideogram_description,
)
from dataforge.modules.captions.wire import CaptionFormat


def list_set_captions_media(folder: Path) -> list[Path]:
    return list_folder_media(folder, MEDIA_EXTENSIONS, order="name")


def validate_set_captions_folder(folder: Path) -> None:
    require_folder(folder)

    if not list_set_captions_media(folder):
        raise ValueError("No supported images or videos found in folder")


def run_set_captions_job(
    folder: Path,
    *,
    caption: str,
    overwrite: bool = False,
    caption_format: CaptionFormat = "text",
    on_progress: ProgressCallback | None = None,
    should_cancel: ShouldCancel | None = None,
    selected_paths: list[Path] | None = None,
) -> dict[str, object]:
    validate_set_captions_folder(folder)

    media_files = filter_media_list(list_set_captions_media(folder), selected_paths)
    text = (caption or "").strip()

    def process(target: CaptionTarget) -> FileOutcome:
        reference = load_reference_caption(target.primary)
        current = reference.text
        # An Ideogram caption keeps its JSON, unless the text set is a JSON caption itself.
        ideogram = caption_format == "ideogram" or (
            not text.startswith("{") and is_ideogram_caption(current)
        )
        if ideogram:
            # A JSON caption counts as captioned only once its description is filled in.
            try:
                current = ideogram_description(current) or None
            except IdeogramCaptionError as exc:
                return FileOutcome.counted(JSON_ERROR, exc)
        if not overwrite:
            # Unreadable is not absent: it may be another encoding.
            if reference.status == CAPTION_READ_ERROR:
                return FileOutcome.counted(CAPTION_READ_ERROR, "Existing caption could not be read")
            if current is not None:
                return FileOutcome.counted("skipped", "Existing caption present")

        if not text and current is None and reference.status != CAPTION_READ_ERROR:
            return FileOutcome.counted("skipped", "No caption to clear")

        try:
            save_caption_undoably(
                target.primary,
                with_ideogram_description(reference.text, text) if ideogram else text,
                base_revision=reference.revision,
                new_extension=".json" if ideogram else ".txt",
            )
        except CaptionConflictError as exc:
            return FileOutcome.counted(CAPTION_CHANGED_STATUS, exc)
        except Exception as exc:
            return FileOutcome.counted("write_error", exc)

        return FileOutcome(
            status="success",
            stats={"success": 1},
            fields={"description": text or None},
        )

    return run_caption_job(
        folder,
        media_files,
        stats={
            "total": len(media_files),
            "success": 0,
            "skipped": 0,
            CAPTION_READ_ERROR: 0,
            "write_error": 0,
            JSON_ERROR: 0,
            CAPTION_CHANGED_STATUS: 0,
            "cancelled": 0,
        },
        process=process,
        on_progress=on_progress,
        should_cancel=should_cancel,
        processed_stat_keys=(
            "success",
            "skipped",
            CAPTION_READ_ERROR,
            "write_error",
            JSON_ERROR,
            CAPTION_CHANGED_STATUS,
        ),
    )


def set_captions_error_message(stats: dict[str, int]) -> str | None:
    write_errors = count_stats(stats, "write_error")
    if write_errors:
        return plural_message(
            write_errors,
            "Failed to write caption for 1 file.",
            "Failed to write caption for {n} files.",
        )
    read_errors = count_stats(stats, "read_error")
    if read_errors:
        return plural_message(
            read_errors,
            "Left 1 caption unchanged because it could not be read.",
            "Left {n} captions unchanged because they could not be read.",
        )
    return None


OUTCOME_RULES = NO_WARNING_OUTCOME_RULES
