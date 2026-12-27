from __future__ import annotations

from testing_fixtures import isolate_test_database

isolate_test_database()

import io
import sys
import threading
import time
import unittest
from unittest.mock import Mock, patch

from dataforge.platform.ffmpeg.run import (
    FfmpegCancelled,
    _read_bounded,
    _read_progress,
    parse_progress_seconds,
    run_ffmpeg,
    stream_ffmpeg,
)


def _script(body: str) -> list[str]:
    return [sys.executable, "-c", body]


SLEEP_FOREVER = _script("import time; time.sleep(30)")


class ParseProgressSecondsTests(unittest.TestCase):
    def test_reads_microseconds(self) -> None:
        self.assertEqual(parse_progress_seconds("out_time_us=1500000"), 1.5)

    def test_reads_the_misnamed_millisecond_key_as_microseconds(self) -> None:
        """ffmpeg's ``out_time_ms`` has always carried microseconds."""
        self.assertEqual(parse_progress_seconds("out_time_ms=250000\n"), 0.25)

    def test_ignores_other_keys(self) -> None:
        self.assertIsNone(parse_progress_seconds("frame=12"))
        self.assertIsNone(parse_progress_seconds("progress=end"))

    def test_ignores_a_position_ffmpeg_cannot_report_yet(self) -> None:
        self.assertIsNone(parse_progress_seconds("out_time_us=N/A"))

    def test_ignores_a_line_that_is_not_a_pair(self) -> None:
        self.assertIsNone(parse_progress_seconds("out_time_us"))

    def test_floors_a_negative_position_at_zero(self) -> None:
        self.assertEqual(parse_progress_seconds("out_time_us=-40000"), 0.0)


class RunFfmpegTests(unittest.TestCase):
    def test_returns_on_a_clean_exit(self) -> None:
        run_ffmpeg(_script("pass"))

    def test_raises_with_the_stderr_on_a_failing_exit(self) -> None:
        command = _script("import sys; sys.stderr.write('Invalid argument'); sys.exit(1)")

        with self.assertRaises(RuntimeError) as caught:
            run_ffmpeg(command)

        self.assertIn("Invalid argument", str(caught.exception))

    def test_reports_a_bare_failure_when_stderr_is_empty(self) -> None:
        with self.assertRaises(RuntimeError) as caught:
            run_ffmpeg(_script("import sys; sys.exit(3)"))

        self.assertEqual(str(caught.exception), "ffmpeg failed")

    def test_drains_a_stderr_larger_than_the_pipe_buffer(self) -> None:
        """A chatty ffmpeg would deadlock on a full buffer if nobody read it."""
        command = _script("import sys; sys.stderr.write('x' * 200000); sys.exit(1)")

        with self.assertRaises(RuntimeError) as caught:
            run_ffmpeg(command)

        self.assertEqual(len(str(caught.exception)), 200000)

    def test_wraps_a_process_that_cannot_be_started(self) -> None:
        with self.assertRaises(RuntimeError) as caught:
            run_ffmpeg(["definitely-not-an-executable-2f8a1c"])

        self.assertIn("Failed to run ffmpeg", str(caught.exception))

    def test_terminates_the_process_when_the_caller_cancels(self) -> None:
        with self.assertRaises(FfmpegCancelled):
            run_ffmpeg(SLEEP_FOREVER, should_cancel=lambda: True)

    def test_does_not_cancel_a_process_that_finishes_first(self) -> None:
        should_cancel = Mock(return_value=True)
        with patch("dataforge.platform.ffmpeg.run.subprocess.Popen") as popen:
            process = popen.return_value
            process.wait.return_value = 0
            process.returncode = 0
            process.stderr.read.return_value = b""
            run_ffmpeg(["ffmpeg"], should_cancel=should_cancel)

        should_cancel.assert_not_called()

    def test_kills_a_process_that_outlives_its_deadline(self) -> None:
        with self.assertRaises(RuntimeError) as caught:
            run_ffmpeg(SLEEP_FOREVER, timeout=0.0)

        self.assertEqual(str(caught.exception), "ffmpeg timed out")

    def test_kills_a_process_that_ignores_terminate(self) -> None:
        with patch("dataforge.platform.ffmpeg.run.FFMPEG_TERMINATE_SECONDS", 0.05):
            with self.assertRaises(FfmpegCancelled):
                run_ffmpeg(SLEEP_FOREVER, should_cancel=lambda: True)

    def test_reports_progress_positions_from_stdout(self) -> None:
        command = _script(
            "print('frame=1'); print('out_time_us=500000'); "
            "print('out_time_us=N/A'); print('out_time_us=1000000'); print('progress=end')"
        )
        seen: list[float] = []

        run_ffmpeg(command, on_progress=seen.append)

        self.assertEqual(seen, [0.5, 1.0])

    def test_leaves_stdout_unread_without_a_progress_callback(self) -> None:
        run_ffmpeg(_script("print('out_time_us=1')"))


class StreamTests(unittest.TestCase):
    def test_hands_over_whole_chunks_and_drops_a_short_tail(self) -> None:
        chunks: list[bytes] = []

        stream_ffmpeg(_script("import sys; sys.stdout.buffer.write(b'abcdefg')"), 3, chunks.append)

        self.assertEqual(chunks, [b"abc", b"def"])

    def test_a_cancel_stops_the_process(self) -> None:
        endless = _script(
            "import sys\nwhile True:\n    sys.stdout.buffer.write(b'x' * 64); sys.stdout.flush()"
        )
        seen: list[bytes] = []

        with self.assertRaises(FfmpegCancelled):
            stream_ffmpeg(endless, 64, seen.append, should_cancel=lambda: len(seen) >= 3)

        self.assertEqual(len(seen), 3)

    def test_a_failure_raises_with_the_log(self) -> None:
        failing = _script("import sys; sys.stderr.write('bad input'); sys.exit(1)")

        with self.assertRaisesRegex(RuntimeError, "bad input"):
            stream_ffmpeg(failing, 4, lambda _chunk: None)

    def test_read_progress_keeps_draining_if_callback_raises(self) -> None:
        lines = [b"out_time_us=1000000\n", b"out_time_us=2000000\n"]
        calls = 0

        def flaky(_seconds: float) -> None:
            nonlocal calls
            calls += 1
            raise RuntimeError("boom")

        with self.assertLogs("dataforge.platform.ffmpeg.run", level="WARNING"):
            _read_progress(iter(lines), flaky)  # type: ignore[arg-type]
        self.assertEqual(calls, 2)

    def test_stream_ffmpeg_cancels_and_times_out_stalled_subprocess_and_bounds_stderr(self) -> None:
        cancel_flag = threading.Event()
        threading.Timer(0.08, cancel_flag.set).start()
        started = time.monotonic()
        with patch("dataforge.platform.ffmpeg.run.FFMPEG_POLL_SECONDS", 0.02):
            with self.assertRaises(FfmpegCancelled):
                stream_ffmpeg(SLEEP_FOREVER, 16, lambda _c: None, should_cancel=cancel_flag.is_set)
        self.assertLess(time.monotonic() - started, 3.0)

        started = time.monotonic()
        with patch("dataforge.platform.ffmpeg.run.FFMPEG_POLL_SECONDS", 0.02):
            with self.assertRaisesRegex(RuntimeError, "timed out"):
                stream_ffmpeg(SLEEP_FOREVER, 16, lambda _c: None, timeout=0.1)
        self.assertLess(time.monotonic() - started, 3.0)

        payload = b"a" * 5000 + b"b" * 200_000
        pipe = io.BytesIO(payload)
        kept = _read_bounded(pipe, limit=4096)
        self.assertEqual(len(kept), 4096)
        self.assertEqual(kept, b"a" * 4096)
        self.assertEqual(pipe.read(), b"")


if __name__ == "__main__":
    unittest.main()
