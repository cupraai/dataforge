from pathlib import Path

from fastapi import APIRouter, HTTPException, Query

from dataforge.app.api.resolve import resolve_folder
from dataforge.app.context import ContextDep
from dataforge.assets.constants import CAPTION_RULES_FILENAME, SYSPROMPT_FILENAME
from dataforge.engine.manager import JobManager
from dataforge.engine.model import Job
from dataforge.engine.operation import Catalog
from dataforge.modules.captions.instructions import (
    describe_instruction_file,
    instruction_file_reaches,
)
from dataforge.modules.captions.rules import (
    STARTER_CAPTION_RULES,
    parse_caption_rules,
    save_caption_rules,
)
from dataforge.modules.captions.sysprompt import save_sysprompt, validate_sysprompt
from dataforge.modules.captions.wire import (
    FolderInstructionsResponse,
    InstructionFileResponse,
    InstructionFileUpdate,
)

router = APIRouter()

FOLDER_QUERY = Query(..., description="Absolute path to the folder the instructions apply to")


def _locking_job(engine: JobManager, folder: Path, filename: str) -> Job | None:
    """A running job that reads the file; edits wait for it so the folder matches the run."""
    for job in engine.active_jobs():
        # A queued job reads the file when it starts.
        if (
            job.status == "running"
            and filename in job.instruction_files
            and instruction_file_reaches(folder, Path(job.folder), filename)
        ):
            return job
    return None


def _refuse_while_locked(engine: JobManager, catalog: Catalog, folder: Path, filename: str) -> None:
    job = _locking_job(engine, folder, filename)
    if job is not None:
        op = catalog.maybe_get(job.job_type)
        label = op.label if op is not None else job.job_type
        raise HTTPException(
            status_code=409,
            detail=f"{label} is using this {filename}. Edit it once the job finishes.",
        )


def _describe(engine: JobManager, folder: Path, filename: str) -> InstructionFileResponse:
    return describe_instruction_file(
        folder,
        filename,
        None if (job := _locking_job(engine, folder, filename)) is None else job.id,
        validate=parse_caption_rules if filename == CAPTION_RULES_FILENAME else validate_sysprompt,
    )


@router.get("/folder-instructions", response_model=FolderInstructionsResponse)
def read_folder_instructions(
    context: ContextDep, path: str = FOLDER_QUERY
) -> FolderInstructionsResponse:
    folder = resolve_folder(path)
    return FolderInstructionsResponse(
        sysprompt=_describe(context.engine, folder, SYSPROMPT_FILENAME),
        caption_rules=_describe(context.engine, folder, CAPTION_RULES_FILENAME),
        caption_rules_template=STARTER_CAPTION_RULES,
    )


@router.put("/sysprompt", response_model=InstructionFileResponse)
def update_sysprompt(
    context: ContextDep,
    path: str = FOLDER_QUERY,
    body: InstructionFileUpdate = ...,
) -> InstructionFileResponse:
    folder = resolve_folder(path)
    _refuse_while_locked(context.engine, context.catalog, folder, SYSPROMPT_FILENAME)

    try:
        save_sysprompt(folder, body.text, changes=context.changes)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"Failed to save {SYSPROMPT_FILENAME}") from exc

    return _describe(context.engine, folder, SYSPROMPT_FILENAME)


@router.put("/caption-rules", response_model=InstructionFileResponse)
def update_caption_rules(
    context: ContextDep,
    path: str = FOLDER_QUERY,
    body: InstructionFileUpdate = ...,
) -> InstructionFileResponse:
    folder = resolve_folder(path)
    _refuse_while_locked(context.engine, context.catalog, folder, CAPTION_RULES_FILENAME)

    try:
        save_caption_rules(folder, body.text, changes=context.changes)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except OSError as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to save {CAPTION_RULES_FILENAME}"
        ) from exc

    return _describe(context.engine, folder, CAPTION_RULES_FILENAME)
