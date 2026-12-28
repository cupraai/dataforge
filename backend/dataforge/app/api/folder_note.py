from fastapi import APIRouter, HTTPException, Query

from dataforge.app.api.resolve import resolve_folder
from dataforge.app.context import ContextDep
from dataforge.assets.constants import NOTE_FILENAME
from dataforge.modules.captions.note import save_folder_note
from dataforge.modules.captions.wire import FolderNoteResponse, FolderNoteUpdate

router = APIRouter()


@router.put("/folder-note", response_model=FolderNoteResponse)
def update_folder_note(
    context: ContextDep,
    path: str = Query(..., description="Absolute path to the folder the note belongs to"),
    body: FolderNoteUpdate = ...,
) -> FolderNoteResponse:
    folder = resolve_folder(path)
    try:
        text = save_folder_note(folder, body.text, changes=context.changes)
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"Failed to save {NOTE_FILENAME}") from exc
    return FolderNoteResponse(text=text)
