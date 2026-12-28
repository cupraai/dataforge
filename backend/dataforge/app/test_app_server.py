"""uvicorn tells an app it is stopping only after every response ends, and SSE never ends alone."""

from __future__ import annotations

import asyncio
import logging
import pickle
import socket
import time
import unittest

import uvicorn
from fastapi import FastAPI

from dataforge.app.api.events import router
from dataforge.app.app_server import AppServer
from dataforge.app.context import create_context

GRACEFUL_SECONDS = 5


def _events_app(context) -> FastAPI:
    app = FastAPI()
    app.state.context = context
    app.include_router(router, prefix="/api")
    return app


class AppServerShutdownTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.context = create_context()
        self.addCleanup(self.context.events.clear_subscribers_for_tests)

    async def test_shutdown_ends_an_open_stream_instead_of_cancelling_it(self) -> None:
        config = uvicorn.Config(
            _events_app(self.context),
            lifespan="off",
            log_config=None,
            timeout_graceful_shutdown=GRACEFUL_SECONDS,
        )
        server = AppServer(config)
        sock = socket.socket()
        self.addCleanup(sock.close)
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]

        serving = asyncio.create_task(server.serve(sockets=[sock]))
        while not server.started:
            await asyncio.sleep(0.01)

        # Raw HTTP: tests refuse real httpx requests.
        reader, writer = await asyncio.open_connection("127.0.0.1", port)
        self.addCleanup(writer.close)
        writer.write(b"GET /api/events HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
        await writer.drain()
        await asyncio.wait_for(reader.readuntil(b": connected"), 5)

        with self.assertNoLogs("uvicorn.error", logging.ERROR):
            started = time.monotonic()
            server.should_exit = True
            await asyncio.wait_for(serving, GRACEFUL_SECONDS * 2)
            elapsed = time.monotonic() - started

        rest = await asyncio.wait_for(reader.read(), 5)
        # The chunked terminator: the stream ended, it was not cut.
        self.assertTrue(rest.endswith(b"0\r\n\r\n"))
        self.assertLess(elapsed, GRACEFUL_SECONDS / 2)

    def test_the_reloader_can_hand_the_server_to_its_worker(self) -> None:
        server = AppServer(uvicorn.Config("main:app", log_config=None))
        run = pickle.loads(pickle.dumps(server.run))
        self.assertIsInstance(run.__self__, AppServer)


if __name__ == "__main__":
    unittest.main()
