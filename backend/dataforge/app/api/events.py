"""One stream: job progress and AI-Toolkit state."""

import json

from fastapi import APIRouter, Query
from fastapi.responses import StreamingResponse

from dataforge.app.context import ContextDep
from dataforge.platform.wire import HeartbeatEvent

router = APIRouter()

HEARTBEAT_SECONDS = 20.0


@router.get("/events")
async def stream_events(
    context: ContextDep,
    tab: str = Query("", description="Caller's tab id, so folder events can be addressed to it."),
) -> StreamingResponse:
    hub = context.events
    heartbeat = f"data: {HeartbeatEvent().model_dump_json()}\n\n"

    async def generate():
        with hub.subscribe(tab) as subscriber:
            yield ": connected\n\n"

            while True:
                event = await subscriber.next_event(HEARTBEAT_SECONDS)
                if subscriber.closed:
                    # The server is stopping; the browser reconnects to the next one.
                    return
                if event is None:
                    # Comments never reach `onmessage`.
                    yield heartbeat
                    continue
                yield f"data: {json.dumps(event)}\n\n"

    return StreamingResponse(
        generate(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-store",
            "X-Accel-Buffering": "no",
        },
    )
