"""Polls so a cancel lands mid-encode; drains pipes so ffmpeg cannot block."""

from __future__ import annotations

import logging
import subprocess
import threading
from collections.abc import Callable
from pathlib import Path
from time import monotonic
from typing import IO

logger = logging.getLogger(__name__)

ShouldCancel = Callable[[], bool]
#: Position reached in the output, in seconds.
ProgressCallback = Callable[[float], None]

FFMPEG_POLL_SECONDS = 0.2
FFMPEG_TIMEOUT_SECONDS = 3600
FFMPEG_TERMINATE_SECONDS = 2.0
FFMPEG_READER_JOIN_SECONDS = 5.0
#: Errors only on stderr, and no reads from stdin.
FFMPEG_QUIET_ARGS = ("-nostdin", "-hide_banner", "-nostats", "-loglevel", "error")

#: Both spellings carry microseconds; `out_time_ms` is a misnomer.
_PROGRESS_TIME_KEYS = ("out_time_us", "out_time_ms")
#: Bounds stderr kept in memory while continuing to drain the pipe to EOF.
_MAX_STDERR_BYTES = 16 * 1024 * 1024


class FfmpegCancelled(Exception):
    """Cancelled while ffmpeg was running."""


def _read_bounded(pipe: IO[bytes] | None, limit: int = _MAX_STDERR_BYTES) -> bytes:
    if pipe is None:
        return b""
    chunks: list[bytes] = []
    kept = 0
    while block := pipe.read(65536):
        if kept < limit:
            take = block[: limit - kept]
            chunks.append(take)
            kept += len(take)
    return b"".join(chunks)


def _terminate_ffmpeg(process: subprocess.Popen[bytes]) -> None:
    process.terminate()
    try:
        process.wait(timeout=FFMPEG_TERMINATE_SECONDS)
    except subprocess.TimeoutExpired:
        process.kill()


def parse_progress_seconds(line: str) -> float | None:
    """ffmpeg emits `N/A` before the first frame."""
    key, separator, value = line.strip().partition("=")
    if not separator or key not in _PROGRESS_TIME_KEYS:
        return None

    try:
        microseconds = int(value)
    except ValueError:
        return None

    return max(0.0, microseconds / 1_000_000)


def _read_progress(pipe: IO[bytes], on_progress: ProgressCallback) -> None:
    for raw in pipe:
        seconds = parse_progress_seconds(raw.decode("utf-8", errors="replace"))
        if seconds is not None:
            try:
                on_progress(seconds)
            except Exception:
                # Keep draining stdout so ffmpeg never blocks on a full pipe.
                logger.warning("ffmpeg progress callback failed", exc_info=True)


def run_ffmpeg(
    command: list[str],
    *,
    should_cancel: ShouldCancel | None = None,
    on_progress: ProgressCallback | None = None,
    timeout: float = FFMPEG_TIMEOUT_SECONDS,
    cwd: Path | None = None,
) -> str:
    """``on_progress`` requires ``-progress pipe:1``."""
    try:
        process = subprocess.Popen(
            command,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE if on_progress else subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            cwd=cwd,
        )
    except OSError as exc:
        raise RuntimeError(f"Failed to run ffmpeg: {exc}") from exc

    stderr_pipe = process.stderr
    stdout_pipe = process.stdout
    stderr_output: list[bytes] = []

    with process:
        # Drained on threads, or a chatty ffmpeg blocks on a full buffer.
        readers = [
            threading.Thread(target=lambda: stderr_output.append(_read_bounded(stderr_pipe)))
        ]
        if on_progress and stdout_pipe:
            readers.append(threading.Thread(target=_read_progress, args=(stdout_pipe, on_progress)))
        for reader in readers:
            reader.start()

        deadline = monotonic() + timeout
        try:
            while True:
                try:
                    process.wait(timeout=FFMPEG_POLL_SECONDS)
                    break
                except subprocess.TimeoutExpired:
                    pass

                if should_cancel and should_cancel():
                    _terminate_ffmpeg(process)
                    raise FfmpegCancelled
                if monotonic() > deadline:
                    _terminate_ffmpeg(process)
                    raise RuntimeError("ffmpeg timed out")
        finally:
            for reader in readers:
                reader.join(timeout=FFMPEG_READER_JOIN_SECONDS)

    log = b"".join(stderr_output).decode("utf-8", errors="replace").strip()
    if process.returncode != 0:
        raise RuntimeError(log or "ffmpeg failed")
    return log


def stream_ffmpeg(
    command: list[str],
    chunk_size: int,
    on_chunk: Callable[[bytes], None],
    *,
    should_cancel: ShouldCancel | None = None,
    timeout: float = FFMPEG_TIMEOUT_SECONDS,
) -> str:
    """Hand stdout to ``on_chunk`` in exact ``chunk_size`` pieces; a short tail is dropped."""
    try:
        process = subprocess.Popen(
            command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE
        )
    except OSError as exc:
        raise RuntimeError(f"Failed to run ffmpeg: {exc}") from exc

    stderr_pipe = process.stderr
    stdout_pipe = process.stdout
    assert stdout_pipe is not None
    stderr_output: list[bytes] = []
    done = threading.Event()
    stop_reason: list[str] = []
    deadline = monotonic() + timeout

    def watch() -> None:
        while not done.wait(FFMPEG_POLL_SECONDS):
            if process.poll() is not None:
                return
            if should_cancel and should_cancel():
                stop_reason.append("cancelled")
                _terminate_ffmpeg(process)
                return
            if monotonic() > deadline:
                stop_reason.append("timeout")
                _terminate_ffmpeg(process)
                return

    with process:
        reader = threading.Thread(target=lambda: stderr_output.append(_read_bounded(stderr_pipe)))
        watchdog = threading.Thread(target=watch, daemon=True)
        reader.start()
        watchdog.start()
        try:
            while chunk := stdout_pipe.read(chunk_size):
                if stop_reason:
                    break
                if should_cancel and should_cancel():
                    stop_reason.append("cancelled")
                    _terminate_ffmpeg(process)
                    raise FfmpegCancelled
                if len(chunk) == chunk_size:
                    on_chunk(chunk)
            if stop_reason:
                if stop_reason[0] == "cancelled":
                    raise FfmpegCancelled
                raise RuntimeError("ffmpeg timed out")
            process.wait()
        except BaseException:
            if process.poll() is None:
                _terminate_ffmpeg(process)
            raise
        finally:
            done.set()
            watchdog.join(timeout=FFMPEG_READER_JOIN_SECONDS)
            reader.join(timeout=FFMPEG_READER_JOIN_SECONDS)

    log = b"".join(stderr_output).decode("utf-8", errors="replace").strip()
    if process.returncode != 0:
        raise RuntimeError(log or "ffmpeg failed")
    return log
