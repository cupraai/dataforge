"""Cached Vision and ComfyUI status for planning checks, REST reads, and live SSE pushes."""

from __future__ import annotations

import asyncio
import logging
import threading
from collections.abc import Callable, Generator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager, suppress
from contextvars import copy_context
from dataclasses import dataclass, replace
from functools import partial
from time import monotonic
from typing import Literal
from urllib.parse import urlsplit

from dataforge.app.wire import ComfyServiceStatus, ServiceStatusEvent
from dataforge.engine.operation import ServiceState
from dataforge.engine.wire import ServiceNeed
from dataforge.modules.system.wire import VisionLlmInfoResponse
from dataforge.platform.comfy.client import probe_available
from dataforge.platform.comfy.settings import get_comfy_base_url
from dataforge.platform.events import EventHub
from dataforge.platform.model_server.client import model_client
from dataforge.platform.model_server.served_model import ServedModel, read_served_model
from dataforge.platform.model_server.settings import get_openai_base_url, get_openai_model
from dataforge.platform.revisions import RevisionCounter
from dataforge.platform.settings import EffectiveSettings, SettingsStore, url_origin, validate_url
from dataforge.platform.wire import Thinking

logger = logging.getLogger(__name__)

DEFAULT_READY_TTL_SECONDS = 15.0
DEFAULT_OFFLINE_TTL_SECONDS = 5.0
DEFAULT_POLL_INTERVAL_SECONDS = 4.0
DEFAULT_READY_POLL_INTERVAL_SECONDS = 8.0
DEFAULT_RETRY_INTERVAL_SECONDS = 1.5
DEFAULT_IDLE_INTERVAL_SECONDS = 1.0
DEFAULT_READ_FRESHNESS_SECONDS = DEFAULT_POLL_INTERVAL_SECONDS
DEFAULT_OFFLINE_FAILURE_THRESHOLD = 2
DEFAULT_TIMEOUT_FAILURE_THRESHOLD = 3
DEFAULT_TEMPLATE_TTL_SECONDS = 60.0

type VisionProbeFn = Callable[[EffectiveSettings], ServedModel]
type ComfyProbeFn = Callable[[EffectiveSettings], bool]
type ServiceBusyFn = Callable[[ServiceNeed], bool]
type CachedTemplate = tuple[str, tuple[Thinking, ...] | None]


def _default_vision_probe(
    effective: EffectiveSettings,
    *,
    cached_template: CachedTemplate | None = None,
) -> ServedModel:
    with model_client(effective) as client:
        configured = get_openai_model(effective)
        if cached_template is None:
            return read_served_model(client, configured)
        return read_served_model(client, configured, cached_template=cached_template)


def _default_comfy_probe(effective: EffectiveSettings) -> bool:
    return probe_available(effective)


def vision_info_from_served(
    effective: EffectiveSettings, served: ServedModel
) -> VisionLlmInfoResponse:
    return VisionLlmInfoResponse(
        model=get_openai_model(effective),
        base_url=get_openai_base_url(effective),
        served_model=served.model,
        thinking_choices=None if served.thinking is None else list(served.thinking),
        detail=served.problem,
        reachable=served.reachable,
        loaded=served.loaded,
    )


def _offline_vision_info(
    effective: EffectiveSettings, detail: str = "The server did not answer"
) -> VisionLlmInfoResponse:
    return VisionLlmInfoResponse(
        model=get_openai_model(effective),
        base_url=get_openai_base_url(effective),
        served_model=None,
        thinking_choices=None,
        detail=detail,
        reachable=False,
        loaded=False,
    )


def _unconfigured_vision_info(effective: EffectiveSettings) -> VisionLlmInfoResponse:
    return VisionLlmInfoResponse(
        model=get_openai_model(effective),
        base_url="",
        served_model=None,
        thinking_choices=None,
        detail="Vision server is not configured",
        reachable=False,
        loaded=False,
    )


def _comfy_status(effective: EffectiveSettings, *, available: bool) -> ComfyServiceStatus:
    return ComfyServiceStatus(available=available, base_url=get_comfy_base_url(effective))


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


async def _wait_or_sleep(wake: asyncio.Event, seconds: float) -> None:
    with suppress(TimeoutError):
        await asyncio.wait_for(wake.wait(), timeout=seconds)


@dataclass(frozen=True)
class _VisionEntry:
    config_key: tuple[str, ...]
    state: Literal["ready", "offline"]
    info: VisionLlmInfoResponse | None
    checked_at: float
    needs_refresh: bool = False
    consecutive_failures: int = 0
    template_checked_at: float = 0.0


@dataclass(frozen=True)
class _ComfyEntry:
    config_key: tuple[str, ...]
    state: Literal["ready", "offline"]
    status: ComfyServiceStatus
    checked_at: float
    needs_refresh: bool = False
    consecutive_failures: int = 0


class ServiceStatusCache:
    """Per-``AppContext`` cache and SSE feed for Vision and ComfyUI status.

    ``status()`` never blocks on network I/O: uncached configured services start one background
    probe and return ``"checking"`` immediately; expired entries return the last known status
    while refreshing in the background. ``read_vision()`` and ``read_comfy()`` share the same
    single-flight cache, and ``run_feed()`` keeps every open tab updated over SSE.
    """

    def __init__(
        self,
        *,
        settings: SettingsStore | None = None,
        events: EventHub | None = None,
        revisions: RevisionCounter | None = None,
        vision_probe: VisionProbeFn | None = None,
        comfy_probe: ComfyProbeFn | None = None,
        is_busy: ServiceBusyFn | None = None,
        clock: Callable[[], float] = monotonic,
        ready_ttl_seconds: float = DEFAULT_READY_TTL_SECONDS,
        offline_ttl_seconds: float = DEFAULT_OFFLINE_TTL_SECONDS,
        poll_interval_seconds: float = DEFAULT_POLL_INTERVAL_SECONDS,
        ready_poll_interval_seconds: float | None = None,
        retry_interval_seconds: float | None = None,
        idle_interval_seconds: float = DEFAULT_IDLE_INTERVAL_SECONDS,
        read_freshness_seconds: float = DEFAULT_READ_FRESHNESS_SECONDS,
        offline_failure_threshold: int = DEFAULT_OFFLINE_FAILURE_THRESHOLD,
        timeout_failure_threshold: int = DEFAULT_TIMEOUT_FAILURE_THRESHOLD,
        template_ttl_seconds: float = DEFAULT_TEMPLATE_TTL_SECONDS,
    ) -> None:
        self._settings = settings
        self._events = events
        self._revisions = revisions
        self._vision_probe = vision_probe
        self._comfy_probe = comfy_probe
        self._is_busy = is_busy
        self._clock = clock
        self._ready_ttl = ready_ttl_seconds
        self._offline_ttl = offline_ttl_seconds
        self._poll_interval = poll_interval_seconds
        self._ready_poll_interval = (
            ready_poll_interval_seconds
            if ready_poll_interval_seconds is not None
            else max(DEFAULT_READY_POLL_INTERVAL_SECONDS, poll_interval_seconds)
        )
        self._retry_interval = (
            retry_interval_seconds
            if retry_interval_seconds is not None
            else min(DEFAULT_RETRY_INTERVAL_SECONDS, poll_interval_seconds)
        )
        self._idle_interval = idle_interval_seconds
        self._read_freshness = read_freshness_seconds
        self._offline_failure_threshold = max(1, offline_failure_threshold)
        self._timeout_failure_threshold = max(1, timeout_failure_threshold)
        self._template_ttl = template_ttl_seconds
        self._lock = threading.Lock()
        self._vision_entry: _VisionEntry | None = None
        self._comfy_entry: _ComfyEntry | None = None
        self._in_flight: dict[ServiceNeed, tuple[tuple[str, ...], threading.Event]] = {}
        self._done_events: dict[ServiceNeed, threading.Event] = {}
        self._generation: dict[ServiceNeed, int] = {}
        self._active_counts: dict[ServiceNeed, int] = {}
        self._last_published: (
            tuple[VisionLlmInfoResponse | None, ComfyServiceStatus | None] | None
        ) = None
        self._feed_loop: asyncio.AbstractEventLoop | None = None
        self._feed_wakes: dict[ServiceNeed, asyncio.Event] = {}

    @contextmanager
    def track_activity(self, service: ServiceNeed) -> Generator[None]:
        """Mark ``service`` busy for synchronous work such as ``/sample`` previews."""
        with self._lock:
            self._active_counts[service] = self._active_counts.get(service, 0) + 1
        try:
            yield
        finally:
            with self._lock:
                remaining = self._active_counts.get(service, 0) - 1
                if remaining > 0:
                    self._active_counts[service] = remaining
                else:
                    self._active_counts.pop(service, None)

    def _is_service_busy(self, service: ServiceNeed) -> bool:
        with self._lock:
            if self._active_counts.get(service, 0) > 0:
                return True
        if self._is_busy is None:
            return False
        try:
            return bool(self._is_busy(service))
        except Exception:
            logger.debug("Service busy check failed for %s", service, exc_info=True)
            return False

    def _cached_template_unlocked(
        self, config_key: tuple[str, ...], *, force: bool
    ) -> CachedTemplate | None:
        if force:
            return None
        entry = self._vision_entry
        if (
            entry is None
            or entry.config_key != config_key
            or entry.state != "ready"
            or entry.info is None
            or not entry.info.reachable
            or not entry.info.loaded
            or entry.info.served_model is None
            or entry.template_checked_at <= 0.0
            or self._clock() - entry.template_checked_at >= self._template_ttl
        ):
            return None
        choices = (
            None if entry.info.thinking_choices is None else tuple(entry.info.thinking_choices)
        )
        return (entry.info.served_model, choices)

    def _run_vision_probe(
        self,
        effective: EffectiveSettings,
        *,
        cached_template: CachedTemplate | None = None,
    ) -> ServedModel:
        try:
            if self._vision_probe is not None:
                return self._vision_probe(effective)
            return _default_vision_probe(effective, cached_template=cached_template)
        except Exception as exc:
            logger.debug("Vision reachability probe failed", exc_info=True)
            text = str(exc).strip()
            detail = f"{type(exc).__name__}: {text}" if text else type(exc).__name__
            return ServedModel(
                problem="The server did not answer",
                reachable=False,
                loaded=False,
                error_detail=detail,
            )

    def _run_comfy_probe(self, effective: EffectiveSettings) -> bool:
        fn = self._comfy_probe if self._comfy_probe is not None else _default_comfy_probe
        try:
            return bool(fn(effective))
        except Exception:
            logger.debug("ComfyUI reachability probe failed", exc_info=True)
            return False

    def _publish_if_changed_unlocked(self) -> None:
        if self._events is None or self._revisions is None:
            return
        vision_info = self._vision_entry.info if self._vision_entry is not None else None
        comfy_status = self._comfy_entry.status if self._comfy_entry is not None else None
        if vision_info is None and comfy_status is None:
            return
        snapshot = (vision_info, comfy_status)
        if snapshot == self._last_published:
            return
        self._last_published = snapshot
        event = ServiceStatusEvent(
            revision=self._revisions.next(),
            vision=vision_info,
            comfy=comfy_status,
        ).model_dump()
        self._events.publish(event)

    def _wake_feed_unlocked(self, service: ServiceNeed | None = None) -> None:
        loop = self._feed_loop
        if loop is None:
            return
        targets: tuple[ServiceNeed, ...] = ("vision", "comfy") if service is None else (service,)
        for target in targets:
            wake = self._feed_wakes.get(target)
            if wake is not None:
                with suppress(RuntimeError):
                    loop.call_soon_threadsafe(wake.set)

    def wake_feed(self, service: ServiceNeed | None = None) -> None:
        """Interrupt the background feed sleep so a new setting or probe runs immediately."""
        with self._lock:
            self._wake_feed_unlocked(service)

    def status(self, service: ServiceNeed, effective: EffectiveSettings) -> ServiceState:
        """Return cached service reachability immediately without blocking on HTTP probes."""
        config_key = _config_key(service, effective)
        if config_key is None:
            return "unconfigured"

        with self._lock:
            entry = self._vision_entry if service == "vision" else self._comfy_entry
            if entry is not None and entry.config_key == config_key:
                if entry.state == "ready" and entry.consecutive_failures > 0:
                    ttl = self._retry_interval
                else:
                    ttl = self._ready_ttl if entry.state == "ready" else self._offline_ttl
                if not entry.needs_refresh and self._clock() - entry.checked_at < ttl:
                    return entry.state
                self._start_probe_unlocked(service, config_key, effective)
                return entry.state

            if service == "vision":
                self._vision_entry = None
            else:
                self._comfy_entry = None
            self._start_probe_unlocked(service, config_key, effective)
            return "checking"

    def _start_probe_unlocked(
        self,
        service: ServiceNeed,
        config_key: tuple[str, ...],
        effective: EffectiveSettings,
    ) -> None:
        in_flight = self._in_flight.get(service)
        if in_flight is not None and in_flight[0] == config_key:
            return
        generation = self._generation.get(service, 0) + 1
        self._generation[service] = generation
        done = threading.Event()
        self._in_flight[service] = (config_key, done)
        self._done_events[service] = done
        cached_template = (
            self._cached_template_unlocked(config_key, force=False) if service == "vision" else None
        )
        caller_ctx = copy_context()
        thread = threading.Thread(
            target=caller_ctx.run,
            args=(
                self._run_background_probe,
                service,
                config_key,
                generation,
                effective,
                cached_template,
                done,
            ),
            name=f"service-status-{service}",
            daemon=True,
        )
        thread.start()

    def _commit_vision_unlocked(
        self,
        config_key: tuple[str, ...],
        effective: EffectiveSettings,
        served: ServedModel,
        *,
        generation: int | None = None,
        used_cached_template: bool = False,
        busy: bool = False,
        force_offline: bool = False,
    ) -> VisionLlmInfoResponse:
        info = vision_info_from_served(effective, served)
        if generation is not None and self._generation.get("vision") != generation:
            return info
        if generation is not None:
            self._in_flight.pop("vision", None)

        now = self._clock()
        existing = self._vision_entry
        if served.reachable:
            preserved_template_at = (
                existing.template_checked_at
                if (
                    used_cached_template
                    and existing is not None
                    and existing.config_key == config_key
                    and existing.info is not None
                    and existing.info.served_model == served.model
                    and existing.template_checked_at > 0.0
                )
                else now
            )
            template_checked_at = preserved_template_at if served.loaded and served.model else 0.0
            self._vision_entry = _VisionEntry(
                config_key=config_key,
                state="ready",
                info=info,
                checked_at=now,
                needs_refresh=False,
                consecutive_failures=0,
                template_checked_at=template_checked_at,
            )
            self._publish_if_changed_unlocked()
            return info

        # Preserve a healthy entry across transient failures until confirmed offline.
        if (
            not force_offline
            and existing is not None
            and existing.config_key == config_key
            and existing.state == "ready"
            and existing.info is not None
        ):
            reason = served.error_detail or served.problem or "unreachable"
            if busy and served.timed_out:
                logger.debug(
                    "Vision server probe timed out while busy (%s); keeping ready status",
                    reason,
                )
                self._vision_entry = replace(existing, checked_at=now, needs_refresh=False)
                return existing.info

            failures = existing.consecutive_failures + 1
            threshold = (
                self._timeout_failure_threshold
                if served.timed_out
                else self._offline_failure_threshold
            )
            if failures < threshold:
                logger.info(
                    "Vision server probe failed (%s; %d/%d); keeping cached ready status",
                    reason,
                    failures,
                    threshold,
                )
                self._vision_entry = replace(
                    existing,
                    checked_at=now,
                    needs_refresh=False,
                    consecutive_failures=failures,
                )
                self._wake_feed_unlocked("vision")
                return existing.info

            logger.warning(
                "Vision server probe failed %d consecutive times (%s); marking offline",
                failures,
                reason,
            )
            self._vision_entry = _VisionEntry(
                config_key=config_key,
                state="offline",
                info=info,
                checked_at=now,
                needs_refresh=False,
                consecutive_failures=failures,
                template_checked_at=0.0,
            )
            self._publish_if_changed_unlocked()
            return info

        self._vision_entry = _VisionEntry(
            config_key=config_key,
            state="offline",
            info=info,
            checked_at=now,
            needs_refresh=False,
            consecutive_failures=1,
            template_checked_at=0.0,
        )
        self._publish_if_changed_unlocked()
        return info

    def _commit_comfy_unlocked(
        self,
        config_key: tuple[str, ...],
        effective: EffectiveSettings,
        available: bool,
        *,
        generation: int | None = None,
        busy: bool = False,
        force_offline: bool = False,
    ) -> ComfyServiceStatus:
        status = _comfy_status(effective, available=available)
        if generation is not None and self._generation.get("comfy") != generation:
            return status
        if generation is not None:
            self._in_flight.pop("comfy", None)

        now = self._clock()
        existing = self._comfy_entry
        if available:
            self._comfy_entry = _ComfyEntry(
                config_key=config_key,
                state="ready",
                status=status,
                checked_at=now,
                needs_refresh=False,
                consecutive_failures=0,
            )
            self._publish_if_changed_unlocked()
            return status

        if (
            not force_offline
            and existing is not None
            and existing.config_key == config_key
            and existing.state == "ready"
        ):
            if busy:
                self._comfy_entry = replace(existing, checked_at=now, needs_refresh=False)
                return existing.status
            failures = existing.consecutive_failures + 1
            if failures < self._offline_failure_threshold:
                logger.info(
                    "ComfyUI probe failed (%d/%d); keeping cached ready status",
                    failures,
                    self._offline_failure_threshold,
                )
                self._comfy_entry = replace(
                    existing,
                    checked_at=now,
                    needs_refresh=False,
                    consecutive_failures=failures,
                )
                self._wake_feed_unlocked("comfy")
                return existing.status
            logger.warning(
                "ComfyUI probe failed %d consecutive times; marking offline",
                failures,
            )
            self._comfy_entry = _ComfyEntry(
                config_key=config_key,
                state="offline",
                status=status,
                checked_at=now,
                needs_refresh=False,
                consecutive_failures=failures,
            )
            self._publish_if_changed_unlocked()
            return status

        self._comfy_entry = _ComfyEntry(
            config_key=config_key,
            state="offline",
            status=status,
            checked_at=now,
            needs_refresh=False,
            consecutive_failures=1,
        )
        self._publish_if_changed_unlocked()
        return status

    def _run_background_probe(
        self,
        service: ServiceNeed,
        config_key: tuple[str, ...],
        generation: int,
        effective: EffectiveSettings,
        cached_template: CachedTemplate | None,
        done: threading.Event,
    ) -> None:
        try:
            busy = self._is_service_busy(service)
            if service == "vision":
                served = self._run_vision_probe(effective, cached_template=cached_template)
                busy = busy or self._is_service_busy("vision")
                with self._lock:
                    self._commit_vision_unlocked(
                        config_key,
                        effective,
                        served,
                        generation=generation,
                        used_cached_template=cached_template is not None,
                        busy=busy,
                    )
            else:
                available = self._run_comfy_probe(effective)
                busy = busy or self._is_service_busy("comfy")
                with self._lock:
                    self._commit_comfy_unlocked(
                        config_key,
                        effective,
                        available,
                        generation=generation,
                        busy=busy,
                    )
        finally:
            done.set()

    def _probe_vision_sync(
        self,
        config_key: tuple[str, ...],
        effective: EffectiveSettings,
        *,
        force: bool = False,
    ) -> VisionLlmInfoResponse:
        with self._lock:
            in_flight = self._in_flight.get("vision")
            if in_flight is not None and in_flight[0] == config_key:
                wait_event = in_flight[1]
                claim_generation: int | None = None
                cached_template: CachedTemplate | None = None
            else:
                wait_event = None
                claim_generation = self._generation.get("vision", 0) + 1
                self._generation["vision"] = claim_generation
                done = threading.Event()
                self._in_flight["vision"] = (config_key, done)
                self._done_events["vision"] = done
                cached_template = self._cached_template_unlocked(config_key, force=force)

        if wait_event is not None:
            wait_event.wait()
            with self._lock:
                entry = self._vision_entry
                if entry is not None and entry.config_key == config_key and entry.info is not None:
                    return entry.info
            served = self._run_vision_probe(effective)
            return vision_info_from_served(effective, served)

        assert claim_generation is not None
        try:
            busy = self._is_service_busy("vision")
            served = self._run_vision_probe(effective, cached_template=cached_template)
            busy = busy or self._is_service_busy("vision")
            with self._lock:
                return self._commit_vision_unlocked(
                    config_key,
                    effective,
                    served,
                    generation=claim_generation,
                    used_cached_template=cached_template is not None,
                    busy=busy,
                )
        finally:
            done.set()

    def _probe_comfy_sync(
        self, config_key: tuple[str, ...], effective: EffectiveSettings
    ) -> ComfyServiceStatus:
        with self._lock:
            in_flight = self._in_flight.get("comfy")
            if in_flight is not None and in_flight[0] == config_key:
                wait_event = in_flight[1]
                claim_generation: int | None = None
            else:
                wait_event = None
                claim_generation = self._generation.get("comfy", 0) + 1
                self._generation["comfy"] = claim_generation
                done = threading.Event()
                self._in_flight["comfy"] = (config_key, done)
                self._done_events["comfy"] = done

        if wait_event is not None:
            wait_event.wait()
            with self._lock:
                entry = self._comfy_entry
                if entry is not None and entry.config_key == config_key:
                    return entry.status
            available = self._run_comfy_probe(effective)
            return _comfy_status(effective, available=available)

        assert claim_generation is not None
        try:
            busy = self._is_service_busy("comfy")
            available = self._run_comfy_probe(effective)
            busy = busy or self._is_service_busy("comfy")
            with self._lock:
                return self._commit_comfy_unlocked(
                    config_key,
                    effective,
                    available,
                    generation=claim_generation,
                    busy=busy,
                )
        finally:
            done.set()

    def read_vision(
        self, effective: EffectiveSettings, *, force: bool = False
    ) -> VisionLlmInfoResponse:
        """Return cached Vision info when fresh, else probe once (single-flight) and publish."""
        config_key = _config_key("vision", effective)
        if config_key is None:
            info = _unconfigured_vision_info(effective)
            with self._lock:
                self._vision_entry = None
            return info

        if not force:
            with self._lock:
                entry = self._vision_entry
                if (
                    entry is not None
                    and entry.config_key == config_key
                    and entry.info is not None
                    and not entry.needs_refresh
                    and self._clock() - entry.checked_at < self._read_freshness
                ):
                    return entry.info

        return self._probe_vision_sync(config_key, effective, force=force)

    def read_comfy(
        self, effective: EffectiveSettings, *, force: bool = False
    ) -> ComfyServiceStatus:
        """Return cached ComfyUI status when fresh, else probe once (single-flight) and publish."""
        config_key = _config_key("comfy", effective)
        if config_key is None:
            status = ComfyServiceStatus(available=False, base_url="")
            with self._lock:
                self._comfy_entry = None
            return status

        if not force:
            with self._lock:
                entry = self._comfy_entry
                if (
                    entry is not None
                    and entry.config_key == config_key
                    and not entry.needs_refresh
                    and self._clock() - entry.checked_at < self._read_freshness
                ):
                    return entry.status

        return self._probe_comfy_sync(config_key, effective)

    def record_vision(
        self, effective: EffectiveSettings, served: ServedModel
    ) -> VisionLlmInfoResponse:
        """Store an explicit Vision probe result immediately and push any status change."""
        config_key = _config_key("vision", effective)
        with self._lock:
            self._generation["vision"] = self._generation.get("vision", 0) + 1
            self._in_flight.pop("vision", None)
            if config_key is None:
                self._vision_entry = None
                return _unconfigured_vision_info(effective)
            return self._commit_vision_unlocked(config_key, effective, served, force_offline=True)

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
                if service == "vision":
                    self._vision_entry = None
                else:
                    self._comfy_entry = None
                return "unconfigured"
            state: Literal["ready", "offline"] = "ready" if reachable else "offline"
            if service == "vision":
                existing = self._vision_entry
                info: VisionLlmInfoResponse | None
                if not reachable:
                    info = _offline_vision_info(effective)
                elif (
                    existing is not None
                    and existing.config_key == config_key
                    and existing.info is not None
                    and existing.info.reachable
                ):
                    info = existing.info
                else:
                    info = None
                template_checked_at = (
                    existing.template_checked_at
                    if (
                        reachable
                        and existing is not None
                        and existing.config_key == config_key
                        and existing.info is not None
                        and existing.info.reachable
                    )
                    else 0.0
                )
                self._vision_entry = _VisionEntry(
                    config_key=config_key,
                    state=state,
                    info=info,
                    checked_at=self._clock(),
                    needs_refresh=False,
                    consecutive_failures=0 if reachable else 1,
                    template_checked_at=template_checked_at,
                )
                self._publish_if_changed_unlocked()
                return state

            self._commit_comfy_unlocked(config_key, effective, reachable, force_offline=True)
            return state

    def request_refresh(self, service: ServiceNeed) -> None:
        """Mark ``service`` stale for the next read or feed cycle and wake the feed immediately."""
        with self._lock:
            if service == "vision" and self._vision_entry is not None:
                self._vision_entry = replace(self._vision_entry, needs_refresh=True)
            elif service == "comfy" and self._comfy_entry is not None:
                self._comfy_entry = replace(self._comfy_entry, needs_refresh=True)
            self._wake_feed_unlocked(service)

    def invalidate(self, service: ServiceNeed | None = None) -> None:
        """Drop cached state and discard any in-flight probes for ``service`` (or all services)."""
        targets: tuple[ServiceNeed, ...] = ("vision", "comfy") if service is None else (service,)
        with self._lock:
            for target in targets:
                self._generation[target] = self._generation.get(target, 0) + 1
                if target == "vision":
                    self._vision_entry = None
                else:
                    self._comfy_entry = None
                self._in_flight.pop(target, None)
            self._wake_feed_unlocked(service)

    def refresh(self, service: ServiceNeed, effective: EffectiveSettings) -> ServiceState:
        """Probe ``service`` synchronously and cache the result."""
        config_key = _config_key(service, effective)
        if config_key is None:
            self.invalidate(service)
            return "unconfigured"
        if service == "vision":
            info = self._probe_vision_sync(config_key, effective, force=True)
            return "ready" if info.reachable else "offline"
        status = self._probe_comfy_sync(config_key, effective)
        return "ready" if status.available else "offline"

    def poll_service(
        self, service: ServiceNeed, effective: EffectiveSettings, *, min_age_seconds: float = 0.0
    ) -> None:
        """Probe one service for the background feed unless a fresh result was just recorded."""
        config_key = _config_key(service, effective)
        if config_key is None:
            with self._lock:
                if service == "vision":
                    self._vision_entry = None
                else:
                    self._comfy_entry = None
            return

        busy = self._is_service_busy(service)
        with self._lock:
            now = self._clock()
            if service == "vision":
                v_entry = self._vision_entry
                if v_entry is not None and v_entry.config_key == config_key:
                    if busy and v_entry.state == "ready" and not v_entry.needs_refresh:
                        return
                    if (
                        min_age_seconds > 0
                        and v_entry.consecutive_failures == 0
                        and not v_entry.needs_refresh
                        and v_entry.info is not None
                        and now - v_entry.checked_at < min_age_seconds
                    ):
                        return
            else:
                c_entry = self._comfy_entry
                if c_entry is not None and c_entry.config_key == config_key:
                    if busy and c_entry.state == "ready" and not c_entry.needs_refresh:
                        return
                    if (
                        min_age_seconds > 0
                        and c_entry.consecutive_failures == 0
                        and not c_entry.needs_refresh
                        and now - c_entry.checked_at < min_age_seconds
                    ):
                        return

        if service == "vision":
            self._probe_vision_sync(config_key, effective)
        else:
            self._probe_comfy_sync(config_key, effective)

    def _next_poll_delay(self, service: ServiceNeed) -> float:
        with self._lock:
            entry = self._vision_entry if service == "vision" else self._comfy_entry
            if entry is not None and entry.state == "ready":
                if entry.consecutive_failures > 0:
                    return self._retry_interval
                return self._ready_poll_interval
        return self._poll_interval

    async def _poll_loop(
        self,
        service: ServiceNeed,
        loop: asyncio.AbstractEventLoop,
        executor: ThreadPoolExecutor,
        wake: asyncio.Event,
    ) -> None:
        min_age = self._poll_interval * 0.5
        while True:
            wake.clear()
            if self._events is None or self._events.subscriber_count() == 0:
                await _wait_or_sleep(wake, self._idle_interval)
                continue

            assert self._settings is not None
            effective = self._settings.effective()
            try:
                await loop.run_in_executor(
                    executor,
                    partial(
                        self.poll_service,
                        service,
                        effective,
                        min_age_seconds=min_age,
                    ),
                )
            except Exception:
                logger.debug("%s status feed poll failed", service, exc_info=True)

            await _wait_or_sleep(wake, self._next_poll_delay(service))

    async def run_feed(self) -> None:
        """Poll Vision and ComfyUI independently while any tab is listening, pushing changes."""
        if self._settings is None or self._events is None:
            return
        loop = asyncio.get_running_loop()
        wakes: dict[ServiceNeed, asyncio.Event] = {
            "vision": asyncio.Event(),
            "comfy": asyncio.Event(),
        }
        with self._lock:
            self._feed_loop = loop
            self._feed_wakes = wakes

        executor = ThreadPoolExecutor(max_workers=2, thread_name_prefix="service-status")
        try:
            await asyncio.gather(
                self._poll_loop("vision", loop, executor, wakes["vision"]),
                self._poll_loop("comfy", loop, executor, wakes["comfy"]),
            )
        finally:
            with self._lock:
                if self._feed_wakes is wakes:
                    self._feed_loop = None
                    self._feed_wakes = {}
            executor.shutdown(wait=False)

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
