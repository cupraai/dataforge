from fastapi import APIRouter

from dataforge.app.api import (
    captions,
    duplicates,
    events,
    external_jobs,
    files,
    folder_contents,
    folder_instructions,
    folder_note,
    folders,
    health,
    jobs,
    media,
    notifications,
    preferences,
    quality,
    settings,
    sidecars,
    stars,
    system,
    video_projects,
    workflows,
)
from dataforge.app.api import operations as automation

router = APIRouter(prefix="/api")

for module in (
    automation,
    health,
    system,
    folders,
    folder_contents,
    folder_instructions,
    folder_note,
    media,
    captions,
    duplicates,
    quality,
    sidecars,
    stars,
    files,
    notifications,
    preferences,
    settings,
    jobs,
    external_jobs,
    events,
    video_projects,
    workflows,
):
    router.include_router(module.router)
