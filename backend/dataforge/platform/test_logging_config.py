from __future__ import annotations

import faulthandler
import logging
import os
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

from dataforge.platform import logging_config
from dataforge.platform.logging_config import (
    CRASH_FILE_NAME,
    LOG_FILE_NAME,
    configure_logging,
    resolve_log_level,
    write_logs_to,
)


class LoggingConfigTests(unittest.TestCase):
    def setUp(self) -> None:
        root = logging.getLogger()
        self._saved_handlers = list(root.handlers)
        self._saved_level = root.level
        self._saved_configured = logging_config._CONFIGURED
        root.handlers.clear()
        logging_config._CONFIGURED = False

    def tearDown(self) -> None:
        root = logging.getLogger()
        root.handlers.clear()
        root.handlers.extend(self._saved_handlers)
        root.setLevel(self._saved_level)
        logging_config._CONFIGURED = self._saved_configured

    def test_resolve_log_level_accepts_name_and_int(self) -> None:
        self.assertEqual(resolve_log_level("debug"), logging.DEBUG)
        self.assertEqual(resolve_log_level(logging.WARNING), logging.WARNING)

    def test_level_defaults_to_warning(self) -> None:
        with patch.dict(os.environ, {}, clear=True):
            self.assertEqual(resolve_log_level(), logging.WARNING)
        with patch.dict(os.environ, {"DATAFORGE_LOG_LEVEL": "info"}):
            self.assertEqual(resolve_log_level(), logging.INFO)

    def test_unknown_level_names_use_the_default(self) -> None:
        self.assertEqual(resolve_log_level("loud"), logging.WARNING)
        self.assertEqual(resolve_log_level("BASIC_FORMAT"), logging.WARNING)

    def test_uvicorn_loggers_keep_the_server_level(self) -> None:
        # The app's lifespan calls this after uvicorn set its levels; it used to force INFO.
        access = logging.getLogger("uvicorn.access")
        saved = access.level
        access.setLevel(logging.WARNING)
        try:
            configure_logging(level="DEBUG")
            self.assertEqual(access.level, logging.WARNING)
        finally:
            access.setLevel(saved)

    def test_configure_logging_is_idempotent(self) -> None:
        configure_logging(level="INFO")
        first_handlers = list(logging.getLogger().handlers)

        configure_logging(level="DEBUG")

        self.assertEqual(logging.getLogger().handlers, first_handlers)
        self.assertEqual(logging.getLogger().level, logging.DEBUG)


class LogFileTests(unittest.TestCase):
    """The console dies with its window; the files are what is left to read afterwards."""

    def setUp(self) -> None:
        self._saved_handlers = {
            name: list(logging.getLogger(name).handlers) for name in (None, "uvicorn")
        }
        self._saved_excepthook = threading.excepthook
        self._saved_faulthandler = faulthandler.is_enabled()
        self._saved_crash_file = logging_config._crash_file
        logging_config._crash_file = None
        self._tmp = tempfile.TemporaryDirectory()
        self.folder = Path(self._tmp.name) / "logs"

    def tearDown(self) -> None:
        for name, saved in self._saved_handlers.items():
            logger = logging.getLogger(name)
            for handler in [handler for handler in logger.handlers if handler not in saved]:
                handler.close()
                logger.removeHandler(handler)
        threading.excepthook = self._saved_excepthook
        faulthandler.disable()
        if self._saved_faulthandler:
            faulthandler.enable()
        if logging_config._crash_file is not None:
            logging_config._crash_file.close()
        logging_config._crash_file = self._saved_crash_file
        self._tmp.cleanup()

    def _logged(self) -> str:
        for handler in logging.getLogger().handlers:
            handler.flush()
        return (self.folder / LOG_FILE_NAME).read_text(encoding="utf-8")

    def test_what_the_console_logs_also_lands_in_the_data_folder(self) -> None:
        write_logs_to(self.folder)

        logging.getLogger("dataforge.engine.manager").error("Could not repair the folder")
        logging.getLogger("uvicorn.error").error("Exception in ASGI application")

        logged = self._logged()
        self.assertIn("Could not repair the folder", logged)
        self.assertIn("Exception in ASGI application", logged)

    def test_a_native_crash_is_dumped_under_a_line_naming_the_process(self) -> None:
        write_logs_to(self.folder)

        self.assertTrue(faulthandler.is_enabled())
        crash_log = (self.folder / CRASH_FILE_NAME).read_text(encoding="utf-8")
        self.assertIn(f"backend started, process {os.getpid()}", crash_log)

    def test_an_uncaught_exception_in_a_thread_is_logged(self) -> None:
        write_logs_to(self.folder)

        def fail() -> None:
            raise RuntimeError("worker broke")

        thread = threading.Thread(target=fail, name="auto-adjust-1234")
        thread.start()
        thread.join()

        logged = self._logged()
        self.assertIn("auto-adjust-1234", logged)
        self.assertIn("RuntimeError: worker broke", logged)

    def test_a_second_call_adds_nothing(self) -> None:
        write_logs_to(self.folder)
        handlers = list(logging.getLogger().handlers)

        write_logs_to(self.folder)

        self.assertEqual(logging.getLogger().handlers, handlers)


if __name__ == "__main__":
    unittest.main()
