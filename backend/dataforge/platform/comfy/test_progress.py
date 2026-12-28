from __future__ import annotations

import json
import threading
import unittest
from unittest.mock import patch

from websockets.sync.client import connect
from websockets.sync.server import ServerConnection, serve

from dataforge.platform.comfy.progress import step_progress
from testing_fixtures import get_test_context


class StepProgressTests(unittest.TestCase):
    def test_steps_are_reported_until_the_block_ends(self) -> None:
        paths: list[str] = []

        def comfy(connection: ServerConnection) -> None:
            request = connection.request
            paths.append(request.path if request else "")
            connection.send(json.dumps({"type": "status", "data": {"exec_info": {}}}))
            connection.send(b"a preview image")
            for step in (1, 2):
                connection.send(
                    json.dumps({"type": "progress", "data": {"value": step, "max": 20}})
                )
            connection.recv()

        steps: list[tuple[int, int]] = []
        both = threading.Event()

        def on_step(step: int, total: int) -> None:
            steps.append((step, total))
            if len(steps) == 2:
                both.set()

        with serve(comfy, "127.0.0.1", 0) as server:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            port = server.socket.getsockname()[1]
            settings = get_test_context().settings.effective()
            with (
                patch("dataforge.platform.comfy.progress.connect", connect),
                patch(
                    "dataforge.platform.comfy.progress.get_comfy_base_url",
                    return_value=f"http://127.0.0.1:{port}",
                ),
                step_progress("tab one", on_step, settings=settings),
            ):
                self.assertTrue(both.wait(5))
            server.shutdown()

        self.assertEqual(steps, [(1, 20), (2, 20)])
        self.assertEqual(paths, ["/ws?clientId=tab%20one"])

    def test_the_block_runs_without_a_connection(self) -> None:
        ran = False
        settings = get_test_context().settings.effective()
        with step_progress("tab", lambda *_step: self.fail("no steps"), settings=settings):
            ran = True
        self.assertTrue(ran)


if __name__ == "__main__":
    unittest.main()
