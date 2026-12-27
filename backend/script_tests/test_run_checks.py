from __future__ import annotations

import functools
import importlib.util
import io
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
import warnings
from pathlib import Path
from types import ModuleType
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
SCRIPTS = ROOT / "scripts"
RUN_CHECKS_PATH = SCRIPTS / "run_checks.py"
NPM = str(Path("nodejs") / "npm.CMD")

VITEST_SUMMARY = (
    "\x1b[2m Test Files \x1b[22m \x1b[1m\x1b[32m233 passed\x1b[39m\x1b[22m\x1b[90m (233)\x1b[39m\n"
    "\x1b[2m      Tests \x1b[22m \x1b[1m\x1b[32m2646 passed\x1b[39m\x1b[22m\x1b[90m (2646)\x1b[39m\n"
    "\x1b[2m   Start at \x1b[22m 01:10:52\n"
)


@functools.cache
def _load_run_checks() -> ModuleType:
    sys.path.insert(0, str(SCRIPTS))
    try:
        spec = importlib.util.spec_from_file_location("dataforge_run_checks", RUN_CHECKS_PATH)
        if spec is None or spec.loader is None:
            raise RuntimeError(f"Cannot load {RUN_CHECKS_PATH}")
        module = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = module
        spec.loader.exec_module(module)
        return module
    finally:
        sys.path.remove(str(SCRIPTS))


class TerminalStream(io.TextIOWrapper):
    def __init__(self, *, tty: bool, encoding: str = "utf-8") -> None:
        super().__init__(io.BytesIO(), encoding=encoding)
        self._tty = tty

    def isatty(self) -> bool:
        return self._tty


class RunChecksTestCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.run_checks = _load_run_checks()

    def _console(self, stream: io.StringIO, *, color: bool = False, live: bool = False):
        return self.run_checks.Console(
            stream,
            color=color,
            live=live,
            glyphs=self.run_checks.PLAIN_GLYPHS,
            label_width=12,
        )


class DurationTests(RunChecksTestCase):
    def test_formats_seconds_and_minutes(self) -> None:
        for seconds, expected in (
            (0.04, "0.0s"),
            (41.26, "41.3s"),
            (61, "1m 01s"),
            (59.96, "1m 00s"),
            (98.4, "1m 38s"),
        ):
            with self.subTest(seconds=seconds):
                self.assertEqual(self.run_checks._format_duration(seconds), expected)


class CommandDisplayTests(RunChecksTestCase):
    def test_shortens_commands_and_names_non_root_folders(self) -> None:
        cases = (
            (
                self.run_checks.Step(
                    "Backend lint",
                    [
                        str(ROOT / "backend" / ".venv" / "Scripts" / "python.exe"),
                        str(SCRIPTS / "run_lint.py"),
                    ],
                ),
                "python scripts/run_lint.py",
                "",
            ),
            (
                self.run_checks.Step("Frontend oxlint", [NPM, "run", "lint"], ROOT / "frontend"),
                "npm run lint",
                "frontend/",
            ),
        )
        for step, command, location in cases:
            with self.subTest(label=step.label):
                self.assertEqual(step.shown_command, command)
                self.assertEqual(step.shown_location, location)


class ChildEnvironmentTests(RunChecksTestCase):
    def test_child_environment_sets_color_progress_and_defaults(self) -> None:
        progress_env = self.run_checks.PROGRESS_ENV
        cases = (
            (
                "color on",
                {"NO_COLOR": "1", "KEEP": "x"},
                True,
                False,
                {"FORCE_COLOR": "1", "KEEP": "x"},
                ("NO_COLOR", progress_env),
            ),
            (
                "color off",
                {"FORCE_COLOR": "1", progress_env: "1"},
                False,
                False,
                {"NO_COLOR": "1"},
                ("FORCE_COLOR", progress_env),
            ),
            (
                "progress on",
                {},
                False,
                True,
                {progress_env: "1", "NO_COLOR": "1"},
                ("FORCE_COLOR",),
            ),
        )
        for name, base, color, progress, present, absent in cases:
            with self.subTest(name=name):
                environ = self.run_checks._child_environment(base, color=color, progress=progress)
                self.assertEqual(environ["NPM_CONFIG_LOGLEVEL"], "silent")
                self.assertEqual(environ["PYTHONIOENCODING"], "utf-8")
                for key, value in present.items():
                    self.assertEqual(environ[key], value)
                for key in absent:
                    self.assertNotIn(key, environ)


class DetectTests(RunChecksTestCase):
    def _detect(self, stream: TerminalStream, environ: dict[str, str]):
        return self.run_checks.Console.detect(stream, environ, label_width=10)

    def test_detects_color_and_live_mode(self) -> None:
        cases = (
            ("terminal", True, {"TERM": "xterm"}, True, True),
            ("pipe", False, {}, False, False),
            ("no_color", True, {"NO_COLOR": "1"}, False, True),
            ("force_color_pipe", False, {"FORCE_COLOR": "1"}, True, False),
            ("dumb_term", True, {"TERM": "dumb"}, False, False),
        )
        for name, tty, env, color, live in cases:
            with self.subTest(name=name):
                console = self._detect(TerminalStream(tty=tty), env)
                self.assertEqual((console.color, console.live), (color, live))

    def test_selects_glyphs_from_stream_encoding(self) -> None:
        cases = (
            ("utf-8", self.run_checks.FANCY_GLYPHS),
            ("cp1252", self.run_checks.PLAIN_GLYPHS),
        )
        for encoding, expected in cases:
            with self.subTest(encoding=encoding):
                console = self._detect(TerminalStream(tty=False, encoding=encoding), {})
                self.assertEqual(console._glyphs, expected)


class ConsoleTests(RunChecksTestCase):
    def test_finished_formats_status_detail_warnings_and_color(self) -> None:
        cases = (
            (
                "passing_detail",
                {"passed": True, "seconds": 1.25, "detail": "3 tests"},
                "  + Lint            1.2s  3 tests\n",
            ),
            (
                "detail_and_warning",
                {"passed": True, "seconds": 1.25, "detail": "3 tests", "warnings": 1},
                "  + Lint            1.2s  3 tests, 1 warning\n",
            ),
            (
                "warnings_only",
                {"passed": True, "seconds": 0.5, "warnings": 2},
                "  + Lint            0.5s  2 warnings\n",
            ),
            (
                "failing",
                {"passed": False, "seconds": 0.5},
                "  x Lint            0.5s\n",
            ),
        )
        for name, kwargs, expected in cases:
            with self.subTest(name=name):
                stream = io.StringIO()
                self._console(stream).finished("Lint", **kwargs)
                self.assertEqual(stream.getvalue(), expected)

        colored = io.StringIO()
        self._console(colored, color=True).finished("Lint", passed=True, seconds=0.1, warnings=1)
        shown = colored.getvalue()
        self.assertIn("\x1b[32m+\x1b[0m", shown)
        self.assertIn("\x1b[2m  0.1s\x1b[0m", shown)
        self.assertIn("\x1b[33m1 warning\x1b[0m", shown)

    def test_piped_console_ignores_running_and_progress(self) -> None:
        stream = io.StringIO()
        console = self._console(stream)
        console.running("Lint")
        console.progress("Lint", 0.5)
        self.assertEqual(stream.getvalue(), "")

    def test_live_console_repaints_running_and_bar_lines(self) -> None:
        stream = io.StringIO()
        console = self._console(stream, live=True)
        console.running("Lint")
        console.finished("Lint", passed=True, seconds=0.1)
        running_line = "  > Lint..."
        self.assertEqual(
            stream.getvalue(),
            f"\r{running_line}\r{' ' * len(running_line)}\r  + Lint            0.1s\n",
        )

        bar_stream = io.StringIO()
        bar_console = self._console(bar_stream, live=True)
        bar_console.running("Lint")
        bar_console.progress("Lint", 0.5)
        half = "#" * 10 + "-" * 10
        self.assertEqual(bar_stream.getvalue().split("\r")[-1], f"  > Lint          {half}   50%")
        drawn = bar_stream.getvalue()
        bar_width = len(drawn.split("\r")[-1])
        bar_console.running("Lint")
        self.assertEqual(
            bar_stream.getvalue()[len(drawn) :],
            "\r" + running_line + " " * (bar_width - len(running_line)),
        )
        bar_console.progress("Lint", 1.0)
        bar_console.finished("Lint", passed=True, seconds=0.1)
        bar_line = "  > Lint          " + "#" * 20 + "  100%"
        self.assertIn(f"\r{' ' * len(bar_line)}\r  + Lint            0.1s\n", bar_stream.getvalue())
        self.assertTrue(bar_stream.getvalue().endswith("  + Lint            0.1s\n"))

    def test_progress_clamping_dedup_and_color(self) -> None:
        stream = io.StringIO()
        console = self._console(stream, live=True)
        console.progress("Lint", 0.501)
        drawn = stream.getvalue()
        console.progress("Lint", 0.509)
        self.assertEqual(stream.getvalue(), drawn)

        console.progress("Lint", 1.7)
        self.assertIn("#" * 20 + "  100%", stream.getvalue())
        console.running("Lint")
        console.progress("Lint", -0.2)
        self.assertIn("-" * 20 + "    0%", stream.getvalue())

        colored = io.StringIO()
        self._console(colored, color=True, live=True).progress("Lint", 0.25)
        self.assertIn("\x1b[32m" + "#" * 5 + "\x1b[0m", colored.getvalue())

    def test_failure_output_formatting_and_encoding(self) -> None:
        cases = (
            (
                "with_output",
                self.run_checks.Step("Frontend oxlint", [NPM, "run", "lint"], ROOT / "frontend"),
                self.run_checks.Outcome(returncode=2, output="\nsrc/a.ts:1 broken\n\n", seconds=1),
                "\n  $ npm run lint  (frontend/, exit 2)\n\nsrc/a.ts:1 broken\n",
            ),
            (
                "empty_output",
                self.run_checks.Step("Lint", ["python", "lint.py"]),
                self.run_checks.Outcome(returncode=1, output="", seconds=1),
                "\n  $ python lint.py  (exit 1)\n\n",
            ),
        )
        for name, step, outcome, expected in cases:
            with self.subTest(name=name):
                stream = io.StringIO()
                self._console(stream).failure(step, outcome)
                self.assertEqual(stream.getvalue(), expected)

        cp1252 = TerminalStream(tty=False, encoding="cp1252")
        step = self.run_checks.Step("Lint", ["python", "lint.py"])
        outcome = self.run_checks.Outcome(returncode=1, output="error\n└── a.py:1", seconds=1)
        self._console(cp1252).failure(step, outcome)
        shown = cp1252.buffer.getvalue().decode("cp1252").replace(os.linesep, "\n")
        self.assertEqual(shown, "\n  $ python lint.py  (exit 1)\n\nerror\n??? a.py:1\n")


class DetailTests(RunChecksTestCase):
    def test_parses_test_counts_across_runners(self) -> None:
        cases = (
            (
                "unittest_plural",
                self.run_checks.BACKEND_TEST_COUNT,
                "-----\nRan 2071 tests in 54.894s\n\nOK\n",
                "2071 tests",
            ),
            (
                "unittest_singular",
                self.run_checks.BACKEND_TEST_COUNT,
                "Ran 1 test in 0.001s\n\nOK\n",
                "1 test",
            ),
            ("vitest_ansi", self.run_checks.FRONTEND_TEST_COUNT, VITEST_SUMMARY, "2646 tests"),
            (
                "vitest_skips_files",
                self.run_checks.FRONTEND_TEST_COUNT,
                " Test Files  3 passed (3)\n      Tests  10 passed | 2 skipped (12)\n",
                "12 tests",
            ),
            (
                "playwright_ansi",
                self.run_checks.E2E_TEST_COUNT,
                "  \x1b[32m31 passed\x1b[39m\x1b[2m (1.4m)\x1b[22m\n",
                "31 tests",
            ),
            ("unrecognised", self.run_checks.FRONTEND_TEST_COUNT, "all good\n", ""),
            ("no_counter", None, "Ran 5 tests in 1s", ""),
        )
        for name, pattern, output, expected in cases:
            with self.subTest(name=name):
                step = self.run_checks.Step("Tests", ["python"], test_count=pattern)
                self.assertEqual(self.run_checks._detail(step, output), expected)


class ExecuteTests(RunChecksTestCase):
    def _step(self, code: str):
        return self.run_checks.Step("Sample", [sys.executable, "-c", code])

    def _run(self, code: str) -> tuple[bool, str]:
        stream = io.StringIO()
        environ = self.run_checks._child_environment({}, color=False, progress=False)
        passed = self.run_checks._execute(self._console(stream), self._step(code), environ)
        return passed, stream.getvalue()

    def test_passing_step_hides_output_and_reports_warnings(self) -> None:
        passed, shown = self._run("print('chatter'); import sys; print('noise', file=sys.stderr)")
        self.assertTrue(passed)
        self.assertNotIn("chatter", shown)
        self.assertNotIn("noise", shown)
        self.assertEqual(len(shown.splitlines()), 1)

        passed, shown = self._run(
            "import json; print('DeprecationWarning: old');"
            " print('@warning ' + json.dumps('DeprecationWarning: old (a.py:3)'));"
            " print('@warnings 1')"
        )
        self.assertTrue(passed)
        lines = shown.splitlines()
        self.assertIn("1 warning", lines[0])
        self.assertEqual(lines[1], "      DeprecationWarning: old (a.py:3)")
        self.assertEqual(len(lines), 2)

    def test_failing_step_shows_streams_utf8_and_omits_warning_count(self) -> None:
        passed, shown = self._run(
            "import sys; print('first caf\\u00e9 \\u2713'); sys.stdout.flush();"
            " print('second', file=sys.stderr); print('@warnings 2'); sys.exit(3)"
        )
        self.assertFalse(passed)
        self.assertIn("exit 3", shown)
        self.assertIn("caf\u00e9 \u2713", shown)
        self.assertLess(shown.index("first"), shown.index("second"))
        self.assertNotIn("2 warnings", shown.splitlines()[0])


class CaptureTests(RunChecksTestCase):
    def _capture(self, code: str, fractions: list[float] | None = None):
        step = self.run_checks.Step("Sample", [sys.executable, "-c", code])
        environ = self.run_checks._child_environment({}, color=False, progress=False)
        callback = fractions.append if fractions is not None else None
        return self.run_checks._capture(step, environ, callback)

    def test_capture_strips_markers_and_preserves_exit_code(self) -> None:
        fractions: list[float] = []
        outcome = self._capture(
            "import json;"
            " print('@progress 1/4'); print('kept'); print('@progress 3/4');"
            " print('@progress 0/0');"
            " print('@warnings 3');"
            " print('@warning ' + json.dumps('two' + chr(10) + 'lines'))",
            fractions,
        )
        self.assertEqual(fractions, [0.25, 0.75])
        self.assertEqual(outcome.output, "kept\n")
        self.assertEqual(outcome.warnings, 3)
        self.assertEqual(outcome.warning_details, ("two\nlines",))

        unterminated = self._capture("print('ab', end=''); print('@progress 1/2'); print('cd')")
        self.assertEqual(unterminated.output, "abcd\n")
        self.assertEqual(unterminated.warnings, 0)

        self.assertEqual(self._capture("raise SystemExit(7)").returncode, 7)

    def test_progress_arrives_while_the_child_is_still_running(self) -> None:
        code = (
            "import sys, time; print('@progress 1/2'); sys.stdout.flush(); "
            "time.sleep(0.6); print('@progress 2/2')"
        )
        step = self.run_checks.Step("Sample", [sys.executable, "-c", code])
        environ = self.run_checks._child_environment({}, color=False, progress=False)
        first_report: list[float] = []
        self.run_checks._capture(
            step,
            environ,
            lambda _: first_report.append(time.monotonic()) if not first_report else None,
        )
        self.assertGreater(time.monotonic() - first_report[0], 0.3)


class ProgressProtocolTests(RunChecksTestCase):
    def _load_run_tests(self) -> ModuleType:
        spec = importlib.util.spec_from_file_location(
            "dataforge_run_tests", SCRIPTS / "run_tests.py"
        )
        if spec is None or spec.loader is None:
            raise RuntimeError("Cannot load run_tests.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module

    def test_runners_and_reporters_agree_on_markers(self) -> None:
        run_tests = self._load_run_tests()
        self.assertEqual(run_tests.PROGRESS_ENV, self.run_checks.PROGRESS_ENV)
        self.assertIsNotNone(
            self.run_checks.PROGRESS_MARKER.fullmatch(f"{run_tests.PROGRESS_PREFIX}3/10\n")
        )
        self.assertIsNotNone(
            self.run_checks.WARNINGS_MARKER.fullmatch(f"{run_tests.WARNINGS_PREFIX}2\n")
        )
        detail = 'a "quoted" one'
        marker = self.run_checks.WARNING_MARKER.fullmatch(
            f"{run_tests.WARNING_PREFIX}{json.dumps(detail)}\n"
        )
        self.assertIsNotNone(marker)
        self.assertEqual(json.loads(marker[1]) if marker else None, detail)

        vitest = (ROOT / "frontend" / "vitest.progress.ts").read_text(encoding="utf-8")
        for needle in (
            f'PROGRESS_PREFIX = "{run_tests.PROGRESS_PREFIX}"',
            f'WARNINGS_PREFIX = "{run_tests.WARNINGS_PREFIX}"',
            f'WARNING_PREFIX = "{run_tests.WARNING_PREFIX}"',
            f"process.env.{self.run_checks.PROGRESS_ENV}",
        ):
            self.assertIn(needle, vitest)

        playwright = (ROOT / "frontend" / "playwright.progress.ts").read_text(encoding="utf-8")
        self.assertIn(f'PROGRESS_PREFIX = "{run_tests.PROGRESS_PREFIX}"', playwright)
        self.assertIn(f"process.env.{self.run_checks.PROGRESS_ENV}", playwright)

    def test_the_backend_runner_counts_shown_warnings_but_not_expected_ones(self) -> None:
        run_tests = self._load_run_tests()

        class Sample(unittest.TestCase):
            def test_unexpected(self) -> None:
                warnings.warn("unexpected", DeprecationWarning, stacklevel=1)

            def test_expected(self) -> None:
                with self.assertWarns(UserWarning):
                    warnings.warn("expected", UserWarning, stacklevel=1)

        suite = unittest.defaultTestLoader.loadTestsFromTestCase(Sample)
        # Keeps the sample's warning away from the counter of the run executing this test.
        with warnings.catch_warnings(), mock.patch.object(warnings, "showwarning"):
            warnings.simplefilter("default")
            counter = run_tests.WarningCounter()
            warnings.showwarning = counter.show
            runner = unittest.TextTestRunner(
                stream=io.StringIO(),
                verbosity=0,
                buffer=True,
                resultclass=run_tests.tracking_result(unittest.TextTestResult, counter),
            )
            result = runner.run(suite)
        self.assertTrue(result.wasSuccessful())
        self.assertEqual(counter.count, 1)
        [detail] = counter.details
        self.assertTrue(
            detail.startswith(
                "DeprecationWarning: unexpected (backend/script_tests/test_run_checks.py:"
            )
        )
        self.assertIn("Sample.test_unexpected)", detail)

    def test_a_test_that_made_a_real_request_fails(self) -> None:
        run_tests = self._load_run_tests()
        refused: list[str] = []

        class Sample(unittest.TestCase):
            def test_quiet(self) -> None:
                pass

            def test_reaches_a_server(self) -> None:
                refused.append("GET http://127.0.0.1:8888/v1/models")

        suite = unittest.defaultTestLoader.loadTestsFromTestCase(Sample)
        runner = unittest.TextTestRunner(
            stream=io.StringIO(),
            verbosity=0,
            buffer=True,
            resultclass=run_tests.request_checking_result(unittest.TextTestResult, refused),
        )
        result = runner.run(suite)

        [(test, report)] = result.failures
        self.assertTrue(test.id().endswith("Sample.test_reaches_a_server"))
        self.assertIn("GET http://127.0.0.1:8888/v1/models", report)
        self.assertEqual(refused, [])

    def _labels(self, **options: bool) -> list[str]:
        steps = self.run_checks._check_steps(
            "python", "npm", interpreter=Path("python"), scope="all", **options
        )
        return [step.label for step in steps]

    def test_check_steps_wire_reporters_and_e2e_gating(self) -> None:
        steps = self.run_checks._check_steps(
            None, "npm", interpreter=Path("python"), scope="all", e2e=True
        )
        frontend_tests = next(step for step in steps if step.label == "Frontend tests")
        reporter = next(arg for arg in frontend_tests.command if arg.startswith("--reporter=./"))
        self.assertTrue((ROOT / "frontend" / reporter.removeprefix("--reporter=./")).is_file())

        self.assertNotIn("Frontend E2E tests", self._labels())
        self.assertEqual(self._labels(e2e=True)[-1], "Frontend E2E tests")
        self.assertNotIn("Frontend E2E tests", self._labels(e2e=True, lint_only=True))
        backend_only = self.run_checks._check_steps(
            "python", None, interpreter=Path("python"), scope="backend", e2e=True
        )
        self.assertNotIn("Frontend E2E tests", [step.label for step in backend_only])

        [e2e] = [step for step in steps if step.label == "Frontend E2E tests"]
        manifest = json.loads((ROOT / "frontend" / "package.json").read_text(encoding="utf-8"))
        self.assertEqual(e2e.command[1], "run")
        self.assertIn(e2e.command[2], manifest["scripts"])
        reporters = next(arg for arg in e2e.command if arg.startswith("--reporter="))
        local = [name for name in reporters.removeprefix("--reporter=").split(",") if "/" in name]
        self.assertEqual(local, ["./playwright.progress.ts"])
        self.assertTrue((ROOT / "frontend" / "playwright.progress.ts").is_file())

    def test_backend_progress_result_counts_independently_per_run(self) -> None:
        run_tests = self._load_run_tests()

        class Sample(unittest.TestCase):
            def test_one(self) -> None:
                pass

            def test_two(self) -> None:
                self.fail("broken")

        outputs = []
        for _ in range(2):
            stream = io.StringIO()
            suite = unittest.defaultTestLoader.loadTestsFromTestCase(Sample)
            unittest.TextTestRunner(
                stream=stream, verbosity=0, buffer=True, resultclass=run_tests.progress_result(2)
            ).run(suite)
            outputs.append(stream.getvalue())
        for output in outputs:
            self.assertEqual(output.count("@progress 1/2\n@progress 2/2\n"), 1)


class CoverageTotalsTests(RunChecksTestCase):
    def test_percent_computes_ratio_and_empty_total_is_100(self) -> None:
        self.assertEqual(self.run_checks.CoverageTotals(covered=1, total=8).percent, 12.5)
        self.assertEqual(self.run_checks.CoverageTotals(covered=0, total=0).percent, 100.0)


class CoverageConsoleTests(RunChecksTestCase):
    def _totals(self, covered: int, total: int):
        return self.run_checks.CoverageTotals(covered=covered, total=total)

    def test_formats_coverage_lines_missing_data_and_color(self) -> None:
        cases = (
            (
                "both_sides",
                {"backend": self._totals(9_058, 10_000), "frontend": self._totals(27_474, 29_188)},
                "\n"
                "  Coverage  backend    90.6%  9,058 of 10,000 lines\n"
                "            frontend   94.1%  27,474 of 29,188 lines\n",
            ),
            (
                "single_side",
                {"frontend": self._totals(1, 2)},
                "\n  Coverage  frontend   50.0%  1 of 2 lines\n",
            ),
            (
                "missing",
                {"backend": None},
                "\n  Coverage  backend  no data\n",
            ),
        )
        for name, data, expected in cases:
            with self.subTest(name=name):
                stream = io.StringIO()
                self._console(stream).coverage(data)
                self.assertEqual(stream.getvalue(), expected)

        colored = io.StringIO()
        self._console(colored, color=True).coverage({"backend": self._totals(1, 2)})
        self.assertIn("\x1b[1m 50.0%\x1b[0m", colored.getvalue())
        self.assertIn("\x1b[2m1 of 2 lines\x1b[0m", colored.getvalue())


class CoverageReportTests(RunChecksTestCase):
    def _write(self, directory: Path, name: str, payload: object) -> None:
        path = directory / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(payload), encoding="utf-8")

    def test_collect_coverage_parses_reports_and_handles_missing_or_malformed(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            directory = Path(raw)
            self.assertEqual(
                self.run_checks._collect_coverage(directory, backend=True, frontend=True),
                {"backend": None, "frontend": None},
            )
            self._write(
                directory,
                self.run_checks.BACKEND_COVERAGE_FILE,
                {"totals": {"covered_lines": 90, "num_statements": 100}},
            )
            self._write(
                directory,
                self.run_checks.FRONTEND_COVERAGE_FILE,
                {"total": {"lines": {"total": 40, "covered": 30, "pct": 75}, "branches": {}}},
            )
            self.assertEqual(
                self.run_checks._collect_coverage(directory, backend=True, frontend=False),
                {"backend": self.run_checks.CoverageTotals(90, 100)},
            )
            self.assertEqual(
                self.run_checks._collect_coverage(directory, backend=False, frontend=True),
                {"frontend": self.run_checks.CoverageTotals(30, 40)},
            )
            path = directory / self.run_checks.BACKEND_COVERAGE_FILE
            for content in ("not json", "[]", '{"totals": {}}'):
                with self.subTest(content=content):
                    path.write_text(content, encoding="utf-8")
                    self.assertEqual(
                        self.run_checks._collect_coverage(directory, backend=True, frontend=False),
                        {"backend": None},
                    )

    def test_children_are_told_where_to_write_only_when_measuring(self) -> None:
        directory = Path("scratch")
        measuring = self.run_checks._child_environment(
            {}, color=False, progress=False, coverage_dir=directory
        )
        self.assertEqual(measuring[self.run_checks.COVERAGE_ENV], str(directory))
        inherited = {self.run_checks.COVERAGE_ENV: "elsewhere"}
        skipping = self.run_checks._child_environment(inherited, color=False, progress=False)
        self.assertNotIn(self.run_checks.COVERAGE_ENV, skipping)


class CoverageProtocolTests(RunChecksTestCase):
    def _run_tests_module(self) -> ModuleType:
        spec = importlib.util.spec_from_file_location(
            "dataforge_run_tests_coverage", SCRIPTS / "run_tests.py"
        )
        if spec is None or spec.loader is None:
            raise RuntimeError("Cannot load run_tests.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module

    def test_runners_agree_on_coverage_paths(self) -> None:
        run_tests = self._run_tests_module()
        self.assertEqual(run_tests.COVERAGE_ENV, self.run_checks.COVERAGE_ENV)
        self.assertEqual(run_tests.COVERAGE_FILE, self.run_checks.BACKEND_COVERAGE_FILE)

        source = (ROOT / "frontend" / "vite.config.ts").read_text(encoding="utf-8")
        folder, name = self.run_checks.FRONTEND_COVERAGE_FILE.split("/")
        self.assertIn(f"process.env.{self.run_checks.COVERAGE_ENV}", source)
        self.assertIn(f'path.join(coverageDir, "{folder}")', source)
        self.assertIn('reporter: ["json-summary"]', source)
        self.assertEqual(name, "coverage-summary.json")

    def test_the_backend_runner_produces_a_report_the_console_can_read(self) -> None:
        script = (
            "import os, sys; sys.path.insert(0, sys.argv[1]); import run_tests; "
            "os.chdir(sys.argv[2]); sys.path.insert(0, sys.argv[2]); "
            "collector = run_tests.start_coverage(); import dataforge.assets.constants; "
            "run_tests.write_coverage(collector)"
        )
        with tempfile.TemporaryDirectory() as raw:
            environ = {**os.environ, self.run_checks.COVERAGE_ENV: raw}
            subprocess.run(
                [sys.executable, "-c", script, str(SCRIPTS), str(ROOT / "backend")],
                env=environ,
                check=True,
                capture_output=True,
            )
            report = json.loads(
                (Path(raw) / self.run_checks.BACKEND_COVERAGE_FILE).read_text(encoding="utf-8")
            )
            totals = self.run_checks._backend_totals(report)
        self.assertGreater(totals.total, 0)
        self.assertGreater(totals.covered, 0)
        measured = [name.replace("\\", "/") for name in report["files"]]
        self.assertTrue(any(name.endswith("constants.py") for name in measured))
        self.assertFalse([name for name in measured if "/test_" in "/" + name])


class ChangedStatusTests(RunChecksTestCase):
    def test_changed_status_reports_only_new_or_modified_lines(self) -> None:
        before = [" M a.py", "?? b.py"]
        after = ["MM a.py", "?? b.py", " M c.py"]
        self.assertEqual(self.run_checks._changed_status(before, after), ["MM a.py", " M c.py"])
        self.assertEqual(self.run_checks._changed_status([" M a.py"], [" M a.py"]), [])


if __name__ == "__main__":
    unittest.main()
