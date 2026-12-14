import asyncio
from pathlib import Path

from fastapi import APIRouter, HTTPException

import events
from constants import CAPTIONED_EXTENSIONS
from filesystem import normalize_user_path
from media_stars import set_star_times, starred_at_text, starred_us_from_text
from schemas import (
    StarFailure,
    StarredResponse,
    StarsEvent,
    StarState,
    StarUpdateRequest,
    StarUpdateResponse,
)
from starred_contents import build_starred_response

router = APIRouter()


@router.get("/stars/contents", response_model=StarredResponse)
async def read_starred_contents() -> StarredResponse:
    # Off the event loop: it scans every folder that holds a starred file.
    return await asyncio.to_thread(build_starred_response)


@router.post("/stars", response_model=StarUpdateResponse)
def update_stars(body: StarUpdateRequest) -> StarUpdateResponse:
    """Unstarring a file that is gone still drops its star."""
    times: dict[Path, int | None] = {}
    failed: list[StarFailure] = []
    for star in body.stars:
        try:
            starred_us = None if star.starred_at is None else starred_us_from_text(star.starred_at)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="Invalid starred_at time") from exc
        media = normalize_user_path(star.path)
        if media.suffix.lower() not in CAPTIONED_EXTENSIONS:
            failed.append(
                StarFailure(path=star.path, detail="Only images, videos and audio can be starred")
            )
        elif starred_us is not None and not media.is_file():
            failed.append(StarFailure(path=star.path, detail=f"{media.name} no longer exists"))
        else:
            times[media] = starred_us

    if times:
        set_star_times(times)
        events.publish(StarsEvent().model_dump())
    return StarUpdateResponse(
        stars=[
            StarState(path=str(media), starred_at=starred_at_text(starred_us))
            for media, starred_us in times.items()
        ],
        failed=failed,
    )
