"""Without a finite graceful-shutdown timeout, uvicorn reload waits forever for the SSE stream."""

from __future__ import annotations

import importlib.util
import io
import logging
import multiprocessing
import sys
import tempfile
import time
import unittest
from pathlib import Path
from types import ModuleType
from unittest.mock import Mock, patch

import uvicorn

ROOT = Path(__file__).resolve().parent.parent
DEV_SERVER_PATH = ROOT / "scripts" / "dev_server.py"


def _load_dev_server() -> ModuleType:
    spec = importlib.util.spec_from_file_location("dataforge_dev_server", DEV_SERVER_PATH)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Cannot load {DEV_SERVER_PATH}")
    module = importlib.util.module_from_spec(spec)
    # Running the script puts scripts/ on sys.path for `py_version`; loading by path does not.
    scripts_dir = str(DEV_SERVER_PATH.parent)
    added = scripts_dir not in sys.path
    if added:
        sys.path.insert(0, scripts_dir)
    try:
        spec.loader.exec_module(module)
    finally:
        if added:
            sys.path.remove(scripts_dir)
    return module


class DevServerReloadSettingsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.dev_server = _load_dev_server()

    def test_graceful_shutdown_timeout_is_finite(self) -> None:
        timeout = self.dev_server.GRACEFUL_SHUTDOWN_SECONDS
        self.assertIsInstance(timeout, int)
        self.assertGreater(timeout, 0)
        self.assertLessEqual(timeout, 10)

    def test_reload_kwargs_include_graceful_shutdown_timeout(self) -> None:
        kwargs = self.dev_server.build_uvicorn_kwargs(
            host="127.0.0.1",
            port=8080,
            reload=True,
            log_level=logging.WARNING,
        )
        self.assertEqual(
            kwargs["timeout_graceful_shutdown"],
            self.dev_server.GRACEFUL_SHUTDOWN_SECONDS,
        )
        self.assertTrue(kwargs["reload"])
        self.assertIn("reload_excludes", kwargs)
        self.assertEqual(kwargs["reload_delay"], self.dev_server.RELOAD_DELAY)

    def test_no_reload_still_caps_graceful_shutdown(self) -> None:
        kwargs = self.dev_server.build_uvicorn_kwargs(
            host="127.0.0.1",
            port=8080,
            reload=False,
            log_level=logging.WARNING,
        )
        self.assertFalse(kwargs["reload"])
        self.assertEqual(
            kwargs["timeout_graceful_shutdown"],
            self.dev_server.GRACEFUL_SHUTDOWN_SECONDS,
        )
        self.assertNotIn("reload_excludes", kwargs)
        self.assertNotIn("reload_delay", kwargs)

    def test_uvicorn_logs_at_the_configured_level(self) -> None:
        for level in (logging.WARNING, logging.DEBUG):
            with self.subTest(level=level):
                kwargs = self.dev_server.build_uvicorn_kwargs(
                    host="127.0.0.1",
                    port=8080,
                    reload=True,
                    log_level=level,
                )
                self.assertEqual(kwargs["log_level"], level)


class StuckWorker:
    """A worker that never exits on its own, like one hung in the GPU driver."""

    pid = 4321

    def __init__(self, *, dies_when_killed: bool) -> None:
        self.dies_when_killed = dies_when_killed
        self.killed = False

    def join(self, timeout: float | None = None) -> None:
        pass

    def is_alive(self) -> bool:
        return not (self.killed and self.dies_when_killed)

    def kill(self) -> None:
        self.killed = True

    def terminate(self) -> None:
        pass


class BoundedWorkerExitTests(unittest.TestCase):
    """uvicorn's reloader waits forever for its worker; one stuck exiting must not hold the port."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.dev_server = _load_dev_server()

    def setUp(self) -> None:
        for name in ("WORKER_EXIT_SECONDS", "WORKER_KILL_SECONDS"):
            patcher = patch.object(self.dev_server, name, 0)
            patcher.start()
            self.addCleanup(patcher.stop)

    def test_a_worker_stuck_exiting_is_killed(self) -> None:
        worker = StuckWorker(dies_when_killed=True)

        with self.assertLogs("uvicorn.error", logging.WARNING):
            self.assertTrue(self.dev_server.wait_for_worker_exit(worker))

        self.assertTrue(worker.killed)

    def test_a_worker_that_survives_a_kill_is_left_behind(self) -> None:
        worker = StuckWorker(dies_when_killed=False)

        with self.assertLogs("uvicorn.error", logging.WARNING) as logs:
            self.assertFalse(self.dev_server.wait_for_worker_exit(worker))

        self.assertIn("leaving it behind", logs.output[-1])

    def test_a_real_worker_is_killed_once_its_time_is_up(self) -> None:
        process = multiprocessing.get_context("spawn").Process(target=time.sleep, args=(60,))
        process.start()
        self.addCleanup(process.join, 5)
        self.addCleanup(process.kill)
        started = time.monotonic()

        # A kill takes a moment to land.
        with (
            patch.object(self.dev_server, "WORKER_KILL_SECONDS", 5),
            self.assertLogs("uvicorn.error", logging.WARNING),
        ):
            self.assertTrue(self.dev_server.wait_for_worker_exit(process))

        self.assertFalse(process.is_alive())
        self.assertLess(time.monotonic() - started, 5)

    def test_a_reload_starts_a_new_worker_past_one_that_will_not_exit(self) -> None:
        with tempfile.TemporaryDirectory() as reload_dir:
            config = uvicorn.Config(
                "main:app", reload=True, reload_dirs=[reload_dir], log_config=None
            )
            reloader = self.dev_server.BoundedReload(config, target=lambda **_: None, sockets=[])
        reloader.process = StuckWorker(dies_when_killed=False)
        fresh = Mock()

        with (
            patch.object(self.dev_server.os, "kill"),
            patch.object(self.dev_server, "get_subprocess", return_value=fresh),
            patch("sys.stdout", new_callable=io.StringIO),
            self.assertLogs("uvicorn.error", logging.WARNING),
        ):
            reloader.restart()

        self.assertIs(reloader.process, fresh)
        fresh.start.assert_called_once_with()
