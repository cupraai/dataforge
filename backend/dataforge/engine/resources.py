"""Shared FIFO resource slots across folders (CPU compute, ComfyUI, vision)."""

from __future__ import annotations

import os
import threading
from collections import deque
from collections.abc import Generator
from contextlib import AbstractContextManager, contextmanager

from dataforge.engine.operation import Resource

# Each such job keeps several cores busy; more at once only slow each other and the app.
COMPUTE_JOB_SLOTS = max(2, (os.cpu_count() or 1) // 8)
# How often a job waiting for a slot checks whether it was cancelled.
COMPUTE_SLOT_POLL_SECONDS = 0.2


class ComputeSlots:
    """First come, first served across folders; a cancelled waiter gives up its turn."""

    def __init__(self, slots: int) -> None:
        self.slots = slots
        self._running = 0
        self._waiting: deque[object] = deque()
        self._changed = threading.Condition()

    @contextmanager
    def held(self, cancel_event: threading.Event) -> Generator[None]:
        """Holds a slot; once cancelled it holds none, and the job notices the cancel itself."""
        if not self._acquire(cancel_event):
            yield
            return
        try:
            yield
        finally:
            with self._changed:
                self._running -= 1
                self._changed.notify_all()

    def _acquire(self, cancel_event: threading.Event) -> bool:
        turn = object()
        with self._changed:
            self._waiting.append(turn)
            try:
                while self._waiting[0] is not turn or self._running >= self.slots:
                    if cancel_event.is_set():
                        return False
                    self._changed.wait(COMPUTE_SLOT_POLL_SECONDS)
                self._running += 1
                return True
            finally:
                self._waiting.remove(turn)
                self._changed.notify_all()


class ResourcePool:
    """Coordinates ``cpu``, ``comfy``, and ``vision`` execution slots."""

    def __init__(self, *, cpu_slots: int = COMPUTE_JOB_SLOTS) -> None:
        self.compute_slots = ComputeSlots(cpu_slots)
        # ComfyUI slot is held per prompt so direct fills can slip between job files.
        self.comfy_slots = ComputeSlots(1)
        self.vision_slots = ComputeSlots(1)

    def acquire(
        self, resource: Resource, cancel_event: threading.Event
    ) -> AbstractContextManager[None]:
        if resource == "cpu":
            return self.compute_slots.held(cancel_event)
        if resource == "comfy":
            return self.comfy_slots.held(cancel_event)
        return self.vision_slots.held(cancel_event)
