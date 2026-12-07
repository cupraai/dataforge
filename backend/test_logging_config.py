from __future__ import annotations

import logging
import os
import unittest
from unittest.mock import patch

import logging_config
from logging_config import configure_logging, resolve_log_level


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


if __name__ == "__main__":
    unittest.main()
