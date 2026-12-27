from fastapi import APIRouter

from dataforge.app.wire import HealthResponse

router = APIRouter()


# Async, so it answers from the event loop even while every worker thread is busy.
@router.get("/health", response_model=HealthResponse)
async def health() -> HealthResponse:
    return HealthResponse()
