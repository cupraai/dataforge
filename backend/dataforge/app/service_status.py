"""Non-blocking cached reachability status for Vision and ComfyUI planning checks."""

from __future__ import annotations

import logging
import threading
from collections.abc import Callable
from contextvars import copy_context
from dataclasses import dataclass
from time import monotonic
from typing import Literal
from urllib.parse import urlsplit

from dataforge.engine.operation import ServiceState
from dataforge.engine.wire import ServiceNeed
from dataforge.platform.comfy.client import probe_available
from dataforge.platform.model_server.client import model_client
from dataforge.platform.model_server.served_model import read_served_model
from dataforge.platform.settings import EffectiveSettings, url_origin, validate_url

logger = logging.getLogger(__name__)

DEFAULT_READY_TTL_SECONDS = 15.0
DEFAULT_OFFLINE_TTL_SECONDS = 5.0

type ServiceProbeFn = Callable[[EffectiveSettings], bool]


def _default_vision_probe(effective: EffectiveSettings) -> bool:
    with model_client(effective) as client:
        return read_served_model(client, effective.vision_model).reachable


def _default_comfy_probe(effective: EffectiveSettings) -> bool:
    return probe_available(effective)


def same_endpoint(candidate: str, configured: str) -> bool:
    """True when ``candidate`` and ``configured`` point at the same URL origin and base path."""
    if not candidate.strip() or not configured.strip():
        return False
    try:
        normalized_candidate = validate_url(candidate)
        normalized_configured = validate_url(configured)
    except ValueError:
        return False
    if url_origin(normalized_candidate) != url_origin(normalized_configured):
        return False
    return urlsplit(normalized_candidate).path.rstrip("/") == urlsplit(
        normalized_configured
    ).path.rstrip("/")


def _config_key(service: ServiceNeed, effective: EffectiveSettings) -> tuple[str, ...] | None:
    if service == "vision":
        base = effective.vision_base_url.strip()
        if not base:
            return None
        return (base, effective.vision_model.strip(), effective.vision_api_key)
    base = effective.comfy_base_url.strip()
    if not base:
        return None
    return (base,)


@dataclass(frozen=True)
class _CacheEntry:
    config_key: tuple[str, ...]
    state: Literal["ready", "offline"]
    checked_at: float


class ServiceStatusCache:
    """Per-``AppContext`` TTL cache that refreshes Vision and ComfyUI reachability off-thread.

    ``status()`` never blocks on network I/O: uncached configured services start one background
    probe and return ``"checking"`` immediately; expired entries return the last known status
    while refreshing in the background.
    """

    def __init__(
        self,
        *,
        vision_probe: ServiceProbeFn | None = None,
        comfy_probe: ServiceProbeFn | None = None,
        clock: Callable[[], float] = monotonic,
        ready_ttl_seconds: float = DEFAULT_READY_TTL_SECONDS,
        offline_ttl_seconds: float = DEFAULT_OFFLINE_TTL_SECONDS,
    ) -> None:
        self._vision_probe = vision_probe
        self._comfy_probe = comfy_probe
        self._clock = clock
        self._ready_ttl = ready_ttl_seconds
        self._offline_ttl = offline_ttl_seconds
        self._lock = threading.Lock()
        self._entries: dict[ServiceNeed, _CacheEntry] = {}
        self._in_flight: dict[ServiceNeed, tuple[str, ...]] = {}
        self._done_events: dict[ServiceNeed, threading.Event] = {}
        self._generation: dict[ServiceNeed, int] = {}

    def _probe_fn(self, service: ServiceNeed) -> ServiceProbeFn:
        if service == "vision":
            return self._vision_probe if self._vision_probe is not None else _default_vision_probe
        return self._comfy_probe if self._comfy_probe is not None else _default_comfy_probe

    def status(self, service: ServiceNeed, effective: EffectiveSettings) -> ServiceState:
        """Return cached service reachability immediately without blocking on HTTP probes."""
        config_key = _config_key(service, effective)
        if config_key is None:
            return "unconfigured"

        with self._lock:
            entry = self._entries.get(service)
            if entry is not None and entry.config_key == config_key:
                ttl = self._ready_ttl if entry.state == "ready" else self._offline_ttl
                if self._clock() - entry.checked_at < ttl:
                    return entry.state
                self._start_probe_unlocked(service, config_key, effective)
                return entry.state

            self._entries.pop(service, None)
            self._start_probe_unlocked(service, config_key, effective)
            return "checking"

    def _start_probe_unlocked(
        self,
        service: ServiceNeed,
        config_key: tuple[str, ...],
        effective: EffectiveSettings,
    ) -> None:
        if self._in_flight.get(service) == config_key:
            return
        generation = self._generation.get(service, 0) + 1
        self._generation[service] = generation
        self._in_flight[service] = config_key
        done = threading.Event()
        self._done_events[service] = done
        probe_fn = self._probe_fn(service)
        caller_ctx = copy_context()
        thread = threading.Thread(
            target=caller_ctx.run,
            args=(self._run_probe, service, config_key, generation, effective, probe_fn, done),
            name=f"service-status-{service}",
            daemon=True,
        )
        thread.start()

    def _run_probe(
        self,
        service: ServiceNeed,
        config_key: tuple[str, ...],
        generation: int,
        effective: EffectiveSettings,
        probe_fn: ServiceProbeFn,
        done: threading.Event,
    ) -> None:
        try:
            try:
                reachable = bool(probe_fn(effective))
            except Exception:
                logger.debug("Background %s reachability probe failed", service, exc_info=True)
                reachable = False

            state: Literal["ready", "offline"] = "ready" if reachable else "offline"
            with self._lock:
                if self._generation.get(service) == generation:
                    self._entries[service] = _CacheEntry(
                        config_key=config_key,
                        state=state,
                        checked_at=self._clock(),
                    )
                    self._in_flight.pop(service, None)
        finally:
            done.set()

    def record(
        self,
        service: ServiceNeed,
        effective: EffectiveSettings,
        *,
        reachable: bool,
    ) -> ServiceState:
        """Store an explicit probe result immediately and supersede any older background probe."""
        config_key = _config_key(service, effective)
        with self._lock:
            self._generation[service] = self._generation.get(service, 0) + 1
            self._in_flight.pop(service, None)
            if config_key is None:
                self._entries.pop(service, None)
                return "unconfigured"
            state: Literal["ready", "offline"] = "ready" if reachable else "offline"
            self._entries[service] = _CacheEntry(
                config_key=config_key,
                state=state,
                checked_at=self._clock(),
            )
            return state

    def invalidate(self, service: ServiceNeed | None = None) -> None:
        """Drop cached state and discard any in-flight probes for ``service`` (or all services)."""
        targets: tuple[ServiceNeed, ...] = ("vision", "comfy") if service is None else (service,)
        with self._lock:
            for target in targets:
                self._generation[target] = self._generation.get(target, 0) + 1
                self._entries.pop(target, None)
                self._in_flight.pop(target, None)

    def refresh(self, service: ServiceNeed, effective: EffectiveSettings) -> ServiceState:
        """Probe ``service`` synchronously and cache the result."""
        config_key = _config_key(service, effective)
        if config_key is None:
            self.invalidate(service)
            return "unconfigured"
        try:
            reachable = bool(self._probe_fn(service)(effective))
        except Exception:
            logger.debug("Synchronous %s reachability probe failed", service, exc_info=True)
            reachable = False
        return self.record(service, effective, reachable=reachable)

    def wait(self, service: ServiceNeed | None = None, *, timeout: float = 2.0) -> bool:
        """Wait for any currently running background probe(s) to finish."""
        targets: tuple[ServiceNeed, ...] = ("vision", "comfy") if service is None else (service,)
        with self._lock:
            events = [
                self._done_events[target] for target in targets if target in self._done_events
            ]
        deadline = monotonic() + timeout
        for event in events:
            remaining = max(0.0, deadline - monotonic())
            if not event.wait(timeout=remaining):
                return False
        return True
