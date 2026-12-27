"""Tests for the spawned compute pool, inline test mode, crash recovery, and auto-adjust pilot."""

from __future__ import annotations

import concurrent.futures
import os
import platform as stdlib_platform
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from typing import Any

from dataforge.modules.editing.color.auto import (
    NothingToAnalyseError,
    image_analysis_pixels,
    suggest_adjust,
    suggest_image_adjust,
    suggest_video_adjust,
    video_analysis_pixels,
    warm_auto_adjust_worker,
)
from dataforge.modules.editing.wire import EditCropRect, MaskRegion
from dataforge.platform.compute import (
    COMPUTE_MODE_ENV,
    ComputePool,
    ComputePoolClosedError,
    ComputeWorkerError,
    InlineComputePool,
    default_compute_pool,
    get_compute_pool,
    in_compute_worker,
    set_compute_pool,
    use_compute_pool,
)
from dataforge.platform.errors import DomainError
from dataforge.platform.ffmpeg.binary import ffmpeg_path
from dataforge.platform.imaging.io import ImageReadError

REPO_ROOT = Path(__file__).resolve().parents[3]
SAMPLE_MEDIA = REPO_ROOT / "sample_media"


def _pid_is_alive(pid: int) -> bool:
    """True while OS process ``pid`` is still running (safe on Windows and POSIX)."""
    if sys.platform == "win32":
        import ctypes

        process_query_limited = 0x1000
        still_active = 259
        kernel32 = ctypes.windll.kernel32
        handle = kernel32.OpenProcess(process_query_limited, False, pid)
        if not handle:
            return False
        try:
            exit_code = ctypes.c_ulong(0)
            if not kernel32.GetExitCodeProcess(handle, ctypes.byref(exit_code)):
                return False
            return exit_code.value == still_active
        finally:
            kernel32.CloseHandle(handle)
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def _worker_info() -> dict[str, Any]:
    """Top-level helper run inside a spawned worker to inspect its environment."""
    return {
        "pid": os.getpid(),
        "in_worker": in_compute_worker(),
        "system": stdlib_platform.system(),
        "sys_path": list(sys.path),
        "nested_pool_type": type(get_compute_pool()).__name__,
    }


def _add_numbers(left: int, right: int, *, bonus: int = 0) -> int:
    return left + right + bonus


def _raise_value_error(message: str) -> None:
    raise ValueError(message)


class _UnpicklableError(Exception):
    def __init__(self, first: str, second: int) -> None:
        super().__init__(f"{first}:{second}")
        self.first = first
        self.second = second


def _raise_unpicklable() -> None:
    raise _UnpicklableError("boom", 7)


def _return_unpicklable() -> object:
    return lambda value: value


def _crash_worker(code: int = 1, wait_marker: str | None = None) -> None:
    if wait_marker is not None:
        marker = Path(wait_marker)
        deadline = time.monotonic() + 10.0
        while not marker.exists() and time.monotonic() < deadline:
            time.sleep(0.02)
    os._exit(code)


def _sleep_and_mark(seconds: float, started_marker: str | None = None) -> int:
    if started_marker is not None:
        Path(started_marker).write_text(str(os.getpid()), encoding="utf-8")
    time.sleep(seconds)
    return os.getpid()


def _try_open_db() -> None:
    from dataforge.platform.db import get_connection

    with get_connection():
        pass


def _try_claim_file(path: Path) -> None:
    from dataforge.assets.claims import claim

    with claim([path], "render"):
        pass


def _try_publish_event() -> None:
    from dataforge.platform.events import publish

    publish({"type": "should_fail"})


class InlineComputePoolTests(unittest.TestCase):
    def test_inline_pool_runs_in_process_with_no_workers(self) -> None:
        pool = InlineComputePool()
        pool.warm(2, wait=True)
        self.assertEqual(pool.worker_pids(), ())
        self.assertEqual(pool.run(_add_numbers, 2, 3, bonus=4), 9)
        self.assertEqual(pool.run(os.getpid), os.getpid())
        pool.shutdown()

    def test_default_pool_in_test_runner_is_inline_and_overrides_work(self) -> None:
        self.assertIsInstance(default_compute_pool(), InlineComputePool)
        self.assertIsInstance(get_compute_pool(), InlineComputePool)

        custom_a = InlineComputePool()
        custom_b = InlineComputePool()
        set_compute_pool(custom_a)
        try:
            self.assertIs(get_compute_pool(), custom_a)
            with use_compute_pool(custom_b):
                self.assertIs(get_compute_pool(), custom_b)
            self.assertIs(get_compute_pool(), custom_a)
        finally:
            set_compute_pool(None)

    def test_set_compute_pool_overrides_installed_context_and_scoped_wins(self) -> None:
        from types import SimpleNamespace

        from dataforge.platform.context import use_context

        ctx_pool = InlineComputePool()
        custom_a = InlineComputePool()
        custom_b = InlineComputePool()
        with use_context(SimpleNamespace(compute=ctx_pool)):
            self.assertIs(get_compute_pool(), ctx_pool)
            set_compute_pool(custom_a)
            try:
                self.assertIs(get_compute_pool(), custom_a)
                with use_compute_pool(custom_b):
                    self.assertIs(get_compute_pool(), custom_b)
                self.assertIs(get_compute_pool(), custom_a)
            finally:
                set_compute_pool(None)
            self.assertIs(get_compute_pool(), ctx_pool)

    def test_inline_env_override_selects_inline_pool(self) -> None:
        previous = os.environ.get(COMPUTE_MODE_ENV)
        os.environ[COMPUTE_MODE_ENV] = "inline"
        try:
            self.assertIsInstance(default_compute_pool(), InlineComputePool)
        finally:
            if previous is None:
                os.environ.pop(COMPUTE_MODE_ENV, None)
            else:
                os.environ[COMPUTE_MODE_ENV] = previous


class SpawnedComputePoolTests(unittest.TestCase):
    def test_spawned_worker_isolation_sys_path_and_service_guards(self) -> None:
        dataforge_pkg = str(Path(__file__).resolve().parents[1])
        with ComputePool(max_workers=1) as pool:
            info = pool.run(_worker_info)
            self.assertNotEqual(info["pid"], os.getpid())
            self.assertTrue(info["in_worker"])
            self.assertEqual(info["system"], stdlib_platform.system())
            self.assertEqual(info["nested_pool_type"], "InlineComputePool")
            resolved_paths = {str(Path(entry).resolve()) for entry in info["sys_path"] if entry}
            self.assertNotIn(dataforge_pkg, resolved_paths)
            self.assertEqual(pool.worker_pids(), (info["pid"],))

            # Workers must never open SQLite, acquire claims, or publish events.
            with self.assertRaisesRegex(RuntimeError, "db"):
                pool.run(_try_open_db)
            with self.assertRaisesRegex(RuntimeError, "claims"):
                pool.run(_try_claim_file, SAMPLE_MEDIA / "forest_path.jpg")
            with self.assertRaisesRegex(RuntimeError, "events"):
                pool.run(_try_publish_event)

            # Normal errors and unpicklable payloads keep the same worker alive and healthy.
            with self.assertRaisesRegex(ValueError, "bad input"):
                pool.run(_raise_value_error, "bad input")
            with self.assertRaisesRegex(RuntimeError, "_UnpicklableError: boom:7"):
                pool.run(_raise_unpicklable)
            with self.assertRaisesRegex(RuntimeError, "PicklingError"):
                pool.run(_return_unpicklable)

            self.assertEqual(pool.run(_worker_info)["pid"], info["pid"])

    def test_worker_crash_fails_only_its_task_and_pool_restarts(self) -> None:
        with tempfile.TemporaryDirectory() as tmp, ComputePool(max_workers=2) as pool:
            pool.warm(2, wait=True)
            pids_before = set(pool.worker_pids())
            self.assertEqual(len(pids_before), 2)

            started_marker = str(Path(tmp) / "healthy.started")
            with concurrent.futures.ThreadPoolExecutor(max_workers=2) as caller_pool:
                healthy_future = caller_pool.submit(_pool_sleep, pool, 0.35, started_marker)
                crash_future = caller_pool.submit(_pool_crash, pool, 1, started_marker)

                # Only the crashing task fails, with a clear DomainError/RuntimeError.
                with self.assertRaises(ComputeWorkerError) as raised:
                    crash_future.result(timeout=15)
                self.assertIsInstance(raised.exception, DomainError)
                self.assertIsInstance(raised.exception, RuntimeError)
                self.assertIn("exit code 1", str(raised.exception))

                # The concurrent healthy task finishes cleanly on the other worker.
                healthy_pid = healthy_future.result(timeout=15)
                self.assertIn(healthy_pid, pids_before)

            # Single-worker crash also transparently restarts a fresh worker on next call.
            with ComputePool(max_workers=1) as single:
                first_pid = single.run(_worker_info)["pid"]
                with self.assertRaises(ComputeWorkerError):
                    single.run(_crash_worker, 1)
                second_pid = single.run(_worker_info)["pid"]
                self.assertNotEqual(first_pid, second_pid)
                self.assertEqual(single.run(_add_numbers, 10, 5), 15)

    def test_shutdown_leaves_zero_surviving_worker_pids_even_when_busy(self) -> None:
        pool = ComputePool(max_workers=2)
        pool.warm(2, wait=True)
        idle_pids = pool.worker_pids()
        self.assertEqual(len(idle_pids), 2)
        for pid in idle_pids:
            self.assertTrue(_pid_is_alive(pid), f"expected worker {pid} to be alive")

        pool.shutdown()
        self.assertEqual(pool.worker_pids(), ())
        for pid in idle_pids:
            self.assertFalse(_pid_is_alive(pid), f"worker {pid} survived shutdown")
        with self.assertRaises(ComputePoolClosedError):
            pool.run(_add_numbers, 1, 2)

        # Shutdown while one worker is busy in a long call stops it promptly with zero orphans.
        with tempfile.TemporaryDirectory() as tmp:
            busy_pool = ComputePool(max_workers=1)
            marker = Path(tmp) / "busy.started"
            errors: list[BaseException] = []

            def run_busy() -> None:
                try:
                    busy_pool.run(_sleep_and_mark, 30.0, str(marker))
                except BaseException as exc:
                    errors.append(exc)

            caller = threading.Thread(target=run_busy)
            caller.start()
            deadline = time.monotonic() + 10.0
            while not marker.exists() and time.monotonic() < deadline:
                time.sleep(0.02)
            self.assertTrue(marker.exists(), "busy worker did not start in time")
            busy_pid = int(marker.read_text(encoding="utf-8"))
            self.assertTrue(_pid_is_alive(busy_pid))

            t0 = time.monotonic()
            busy_pool.shutdown(timeout=5.0)
            elapsed = time.monotonic() - t0
            caller.join(timeout=5.0)

            self.assertLess(elapsed, 5.0)
            self.assertFalse(caller.is_alive())
            self.assertFalse(_pid_is_alive(busy_pid), f"busy worker {busy_pid} survived shutdown")
            self.assertEqual(busy_pool.worker_pids(), ())
            self.assertTrue(
                any(isinstance(exc, ComputePoolClosedError) for exc in errors),
                f"expected ComputePoolClosedError, got {errors!r}",
            )

    def test_process_exit_atexit_leaves_zero_orphan_workers(self) -> None:
        backend_dir = REPO_ROOT / "backend"
        script = (
            "from dataforge.platform.compute import ComputePool; "
            "p = ComputePool(max_workers=1); "
            "p.warm(1, wait=True); "
            "print(p.worker_pids()[0], flush=True)"
        )
        completed = subprocess.run(
            [sys.executable, "-c", script],
            cwd=backend_dir,
            capture_output=True,
            text=True,
            check=True,
            timeout=30,
        )
        worker_pid = int(completed.stdout.strip().splitlines()[-1])
        deadline = time.monotonic() + 5.0
        while _pid_is_alive(worker_pid) and time.monotonic() < deadline:
            time.sleep(0.05)
        self.assertFalse(_pid_is_alive(worker_pid), f"worker {worker_pid} outlived parent process")


class AutoAdjustPilotParityTests(unittest.TestCase):
    """Real spawned ComputePool parity & warm-speed checks for the Auto-adjust pilot."""

    def test_image_and_video_auto_adjust_match_in_process_identically(self) -> None:
        forest = SAMPLE_MEDIA / "forest_path.jpg"
        night = SAMPLE_MEDIA / "city_night.jpg"
        crop = EditCropRect(x=0.1, y=0.1, width=0.8, height=0.8)
        masks = [MaskRegion(x=0.0, y=0.0, width=0.25, height=0.25, mode="blackout")]

        in_proc_forest = suggest_adjust(*image_analysis_pixels(forest, [], None))
        in_proc_night = suggest_adjust(*image_analysis_pixels(night, masks, crop))

        with ComputePool(max_workers=2, warmup=warm_auto_adjust_worker) as pool:
            pool.warm(1, wait=True)
            self.assertEqual(suggest_image_adjust(forest, [], None, pool=pool), in_proc_forest)
            self.assertEqual(suggest_image_adjust(night, masks, crop, pool=pool), in_proc_night)

            # Domain errors from Pillow/auto-adjust propagate faithfully across the worker boundary.
            with tempfile.TemporaryDirectory() as tmp:
                broken = Path(tmp) / "broken.png"
                broken.write_bytes(b"not an image")
                with self.assertRaises(ImageReadError):
                    suggest_image_adjust(broken, [], None, pool=pool)
                full_mask = [MaskRegion(x=0.0, y=0.0, width=1.0, height=1.0, mode="blackout")]
                with self.assertRaises(NothingToAnalyseError):
                    suggest_image_adjust(forest, full_mask, None, pool=pool)

            if ffmpeg_path() is not None:
                clip = SAMPLE_MEDIA / "beach_rays.mp4"
                in_proc_video = suggest_adjust(
                    *video_analysis_pixels(clip, [], crop, start=0.2, end=1.2, duration=2.0)
                )
                pooled_video = suggest_video_adjust(
                    clip, [], crop, start=0.2, end=1.2, duration=2.0, pool=pool
                )
                self.assertEqual(pooled_video, in_proc_video)

    def test_auto_adjust_job_with_real_pool_matches_inline_job(self) -> None:
        import shutil

        from testing_fixtures import TempMediaFolder, isolate_test_database

        isolate_test_database()

        from dataforge.modules.editing.image import read_image_edit_spec
        from dataforge.modules.editing.operations.auto_adjust import run_auto_adjust_job

        with (
            TempMediaFolder() as inline_root,
            TempMediaFolder() as pool_root,
            ComputePool(max_workers=1, warmup=warm_auto_adjust_worker) as pool,
        ):
            inline_file = inline_root / "forest_path.jpg"
            pool_file = pool_root / "forest_path.jpg"
            shutil.copy2(SAMPLE_MEDIA / "forest_path.jpg", inline_file)
            shutil.copy2(SAMPLE_MEDIA / "forest_path.jpg", pool_file)

            with use_compute_pool(InlineComputePool()):
                inline_result = run_auto_adjust_job(inline_root)
            pool.warm(1, wait=True)
            with use_compute_pool(pool):
                pool_result = run_auto_adjust_job(pool_root)

            self.assertEqual(pool_result["stats"], inline_result["stats"])
            self.assertEqual(read_image_edit_spec(pool_file), read_image_edit_spec(inline_file))

    def test_background_warm_and_shutdown_race_leaves_zero_workers(self) -> None:
        pool = ComputePool(max_workers=2)
        pool.warm(2, wait=False)
        time.sleep(0.05)
        pool.shutdown(timeout=5.0)
        self.assertEqual(pool.worker_pids(), ())

    def test_warm_single_file_latency_matches_in_process(self) -> None:
        forest = SAMPLE_MEDIA / "forest_path.jpg"
        inline = InlineComputePool()

        # Warm in-process once so OpenCV cascade init is out of both measurements.
        expected = suggest_image_adjust(forest, [], None, pool=inline)

        with ComputePool(max_workers=1, warmup=warm_auto_adjust_worker) as pool:
            pool.warm(1, wait=True)
            # One warm-up call so filesystem cache and worker memory pages are warm on both sides.
            self.assertEqual(suggest_image_adjust(forest, [], None, pool=pool), expected)

            inline_times: list[float] = []
            pool_times: list[float] = []
            for _ in range(3):
                t0 = time.perf_counter()
                suggest_image_adjust(forest, [], None, pool=inline)
                inline_times.append((time.perf_counter() - t0) * 1000.0)

                t1 = time.perf_counter()
                actual = suggest_image_adjust(forest, [], None, pool=pool)
                pool_times.append((time.perf_counter() - t1) * 1000.0)
                self.assertEqual(actual, expected)

            inline_median = sorted(inline_times)[1]
            pool_median = sorted(pool_times)[1]
            # Warm spawned worker avoids cold-start overhead; IPC should stay near parity.
            self.assertLessEqual(
                pool_median,
                inline_median * 1.5 + 25.0,
                f"warm pool {pool_median:.1f}ms vs in-process {inline_median:.1f}ms",
            )


def _pool_sleep(pool: ComputePool, seconds: float, marker: str) -> int:
    return pool.run(_sleep_and_mark, seconds, marker)


def _pool_crash(pool: ComputePool, code: int, marker: str) -> None:
    pool.run(_crash_worker, code, marker)


if __name__ == "__main__":
    unittest.main()
