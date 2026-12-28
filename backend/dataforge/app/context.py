"""Application service graph, startup/shutdown lifecycle, and FastAPI dependency."""

from __future__ import annotations

import asyncio
import threading
from collections.abc import Callable, Coroutine
from contextlib import suppress
from pathlib import Path
from typing import TYPE_CHECKING, Annotated, Any

from fastapi import Depends, Request

from dataforge.app.service_status import ServiceStatusCache
from dataforge.assets.changes import Changes, set_default_changes
from dataforge.assets.claims import ClaimRegistry
from dataforge.assets.companions import (
    CompanionRegistry,
    register_default_companions_factory,
    set_default_companions,
)
from dataforge.assets.facets import (
    FacetRegistry,
    register_default_facets_factory,
    set_default_facets,
)
from dataforge.assets.media_cache import MediaCache, set_default_media_cache
from dataforge.assets.thumbnails import ThumbnailService, set_default_thumbnails
from dataforge.engine.catalog_slot import (
    register_default_catalog_factory,
    set_default_catalog,
)
from dataforge.library.colors import MediaColorStore, set_default_colors
from dataforge.library.favorites import FavoritesStore, set_default_favorites
from dataforge.library.snapshots import (
    SnapshotService,
    register_default_snapshots_factory,
    set_default_snapshots,
)
from dataforge.library.watch import FolderWatchService, set_default_watch
from dataforge.modules.editing.color.auto import warm_auto_adjust_worker
from dataforge.modules.system.service import SystemMonitor
from dataforge.modules.training.feed import TrainingService
from dataforge.platform.comfy.execution import ComfyGate, set_default_comfy_gate
from dataforge.platform.compute import (
    ComputeExecutor,
    ComputePool,
    InlineComputePool,
    default_compute_pool,
)
from dataforge.platform.context import current_context, fallback_service, set_current_context
from dataforge.platform.data_dir import data_dir
from dataforge.platform.db import Database, current_db
from dataforge.platform.events import EventHub
from dataforge.platform.files.trash import TrashService, set_default_trash
from dataforge.platform.logging_config import LOG_DIR_NAME, configure_logging, write_logs_to
from dataforge.platform.revisions import RevisionCounter, set_default_revisions
from dataforge.platform.settings import SettingsStore, current_settings_store

if TYPE_CHECKING:
    from dataforge.engine.manager import JobManager
    from dataforge.engine.operation import Catalog

_default_lock = threading.Lock()
_default_context: AppContext | None = None


def register_all_tables(db: Database) -> None:
    """Register every package's SQLite table hook on ``db`` in canonical order."""
    from dataforge.assets import changes as file_changes
    from dataforge.assets import stars as media_stars
    from dataforge.engine import notifications_store
    from dataforge.engine import store as jobs_store
    from dataforge.library import colors as media_colors
    from dataforge.modules.timeline import grades as timeline_grades
    from dataforge.modules.timeline import index as timeline_index
    from dataforge.modules.timeline import versions as timeline_versions

    file_changes.register_tables(db)
    jobs_store.register_tables(db)
    media_colors.register_tables(db)
    media_stars.register_tables(db)
    notifications_store.register_tables(db)
    timeline_versions.register_tables(db)
    timeline_grades.register_tables(db)
    timeline_index.register_tables(db)


def _record_recovery_warning(message: str) -> None:
    from dataforge.engine.notifications import record_notification

    record_notification(message, "warning", source="job")


def _default_catalog_factory() -> Catalog:
    from dataforge.app.catalog import get_default_catalog

    return get_default_catalog()


def _default_companions_factory() -> CompanionRegistry:
    from dataforge.app.companions import get_default_companions

    return get_default_companions()


def _default_facets_factory() -> FacetRegistry:
    from dataforge.app.facets import get_default_facets

    return get_default_facets()


def _default_snapshots_factory() -> SnapshotService:
    from dataforge.app.companions import get_default_companions
    from dataforge.app.facets import get_default_facets

    return SnapshotService(facets=get_default_facets(), companions=get_default_companions())


def initialize_database(
    db: Database | None = None,
    settings: SettingsStore | None = None,
) -> None:
    """Register tables, bind lazy factories, initialize schema, and load settings."""
    register_default_companions_factory(_default_companions_factory)
    register_default_facets_factory(_default_facets_factory)
    register_default_snapshots_factory(_default_snapshots_factory)
    register_default_catalog_factory(_default_catalog_factory)
    target_db = db if db is not None else current_db()
    target_settings = settings if settings is not None else current_settings_store()
    register_all_tables(target_db)
    target_db.init_db()
    target_settings.load()


type FeedStarter = Callable[[], Coroutine[Any, Any, None]]


class AppFeeds:
    """Background feeds and maintenance tasks managed by the app lifespan."""

    def __init__(
        self,
        *,
        prune_cache: Callable[[], object] | None = None,
        external_jobs: FeedStarter | None = None,
        folder_watch: FeedStarter | None = None,
        preset_watch: FeedStarter | None = None,
        retention: FeedStarter | None = None,
    ) -> None:
        self._prune_cache = prune_cache
        self._external_jobs = external_jobs
        self._folder_watch = folder_watch
        self._preset_watch = preset_watch
        self._retention = retention
        self._tasks: tuple[asyncio.Task[object], ...] = ()

    @property
    def running(self) -> bool:
        return bool(self._tasks)

    def start(self) -> None:
        if self._tasks:
            return

        prune_cache = self._prune_cache
        if prune_cache is None:
            from dataforge.assets.media_cache import prune_thumbnail_cache

            prune_cache = prune_thumbnail_cache
        external_jobs = self._external_jobs
        if external_jobs is None:
            raise RuntimeError("AppFeeds requires an external_jobs starter from AppContext")
        folder_watch = self._folder_watch
        if folder_watch is None:
            from dataforge.library.watch import run_folder_watch_feed

            folder_watch = run_folder_watch_feed
        preset_watch = self._preset_watch
        if preset_watch is None:
            from dataforge.modules.generation.preset_watch import run_comfy_preset_feed

            preset_watch = run_comfy_preset_feed
        retention = self._retention
        if retention is None:
            from dataforge.engine.retention import run_history_retention

            retention = run_history_retention

        prune = asyncio.create_task(asyncio.to_thread(prune_cache))
        external_task = asyncio.create_task(external_jobs())
        folder_task = asyncio.create_task(folder_watch())
        preset_task = asyncio.create_task(preset_watch())
        retention_task = asyncio.create_task(retention())
        # Bounded: cancel does not interrupt the prune thread.
        self._tasks = (external_task, folder_task, preset_task, retention_task, prune)

    async def stop(self, *, timeout: float = 1.0) -> None:
        tasks = self._tasks
        self._tasks = ()
        if not tasks:
            return
        for task in tasks:
            task.cancel()
        with suppress(TimeoutError):
            await asyncio.wait_for(
                asyncio.gather(*tasks, return_exceptions=True),
                timeout=timeout,
            )


class AppContext:
    """Application services constructed once at startup and injected into routes."""

    def __init__(
        self,
        *,
        db: Database,
        events: EventHub,
        settings: SettingsStore,
        claims: ClaimRegistry,
        companions: CompanionRegistry,
        facets: FacetRegistry,
        snapshots: SnapshotService,
        changes: Changes,
        catalog: Catalog,
        engine: JobManager,
        feeds: AppFeeds,
        compute: ComputeExecutor,
        service_status: ServiceStatusCache,
        system: SystemMonitor,
        training: TrainingService,
        revisions: RevisionCounter,
        comfy_gate: ComfyGate,
        trash: TrashService,
        media_cache: MediaCache,
        thumbnails: ThumbnailService,
        colors: MediaColorStore,
        favorites: FavoritesStore,
        watch: FolderWatchService,
    ) -> None:
        self.db = db
        self.events = events
        self.settings = settings
        self.claims = claims
        self.companions = companions
        self.facets = facets
        self.snapshots = snapshots
        self.changes = changes
        self.catalog = catalog
        self.engine = engine
        self.feeds = feeds
        self.compute = compute
        self.service_status = service_status
        self.system = system
        self.training = training
        self.revisions = revisions
        self.comfy_gate = comfy_gate
        self.trash = trash
        self.media_cache = media_cache
        self.thumbnails = thumbnails
        self.colors = colors
        self.favorites = favorites
        self.watch = watch

    def init_storage(self) -> None:
        """Create database tables and load persisted settings into memory."""
        initialize_database(self.db, self.settings)

    async def startup(self) -> None:
        configure_logging()
        write_logs_to(data_dir() / LOG_DIR_NAME)
        set_current_context(self)
        self.init_storage()
        self.compute.warm()
        self.engine.initialize()
        self.feeds.start()
        # Non-blocking per-volume recovery starts after the app is up.
        self.changes.recover()

    async def shutdown(self) -> None:
        await self.feeds.stop()
        await asyncio.to_thread(self.compute.shutdown)


def create_context(
    *,
    db_path: Path | None = None,
    db: Database | None = None,
    events: EventHub | None = None,
    settings: SettingsStore | None = None,
    claims: ClaimRegistry | None = None,
    companions: CompanionRegistry | None = None,
    facets: FacetRegistry | None = None,
    snapshots: SnapshotService | None = None,
    changes: Changes | None = None,
    catalog: Catalog | None = None,
    engine: JobManager | None = None,
    feeds: AppFeeds | None = None,
    compute: ComputeExecutor | None = None,
    service_status: ServiceStatusCache | None = None,
    system: SystemMonitor | None = None,
    training: TrainingService | None = None,
    revisions: RevisionCounter | None = None,
    comfy_gate: ComfyGate | None = None,
    trash: TrashService | None = None,
    media_cache: MediaCache | None = None,
    thumbnails: ThumbnailService | None = None,
    colors: MediaColorStore | None = None,
    favorites: FavoritesStore | None = None,
    watch: FolderWatchService | None = None,
) -> AppContext:
    """Build an isolated ``AppContext`` with all package tables registered."""
    database = db if db is not None else Database(path=db_path)
    register_all_tables(database)
    event_hub = events if events is not None else EventHub()
    settings_store = settings if settings is not None else SettingsStore(db=database)
    claim_registry = claims if claims is not None else ClaimRegistry()
    if companions is None:
        from dataforge.app.companions import create_companions

        companion_registry = create_companions()
    else:
        companion_registry = companions
    if facets is None:
        from dataforge.app.facets import create_facets

        facet_registry = create_facets()
    else:
        facet_registry = facets
    revision_counter = revisions if revisions is not None else RevisionCounter()
    color_store = colors if colors is not None else MediaColorStore(db=database)
    snapshot_service = (
        snapshots
        if snapshots is not None
        else SnapshotService(
            facets=facet_registry,
            companions=companion_registry,
            colors=color_store,
            revisions=revision_counter,
        )
    )
    file_changes = (
        changes
        if changes is not None
        else Changes(
            db=database,
            claims=claim_registry,
            companions=companion_registry,
            on_warning=_record_recovery_warning,
        )
    )
    if catalog is None:
        from dataforge.app.catalog import create_catalog

        op_catalog: Catalog = create_catalog()
    else:
        op_catalog = catalog
    compute_pool = (
        compute if compute is not None else default_compute_pool(warmup=warm_auto_adjust_worker)
    )
    if engine is None:
        from dataforge.engine.manager import JobManager

        job_engine = JobManager(
            catalog=op_catalog,
            changes=file_changes,
            compute=compute_pool,
        )
    else:
        job_engine = engine
    training_service = training if training is not None else TrainingService()
    system_monitor = system if system is not None else SystemMonitor()
    gate = comfy_gate if comfy_gate is not None else ComfyGate()
    trash_service = trash if trash is not None else TrashService()
    cache_service = media_cache if media_cache is not None else MediaCache()
    thumbnail_service = (
        thumbnails if thumbnails is not None else ThumbnailService(media_cache=cache_service)
    )
    favorites_store = favorites if favorites is not None else FavoritesStore(db=database)
    watch_service = watch if watch is not None else FolderWatchService(snapshots=snapshot_service)
    app_feeds = (
        feeds
        if feeds is not None
        else AppFeeds(
            prune_cache=cache_service.prune,
            external_jobs=training_service.run_feed,
            folder_watch=watch_service.run_feed,
        )
    )
    status_cache = service_status if service_status is not None else ServiceStatusCache()
    return AppContext(
        db=database,
        events=event_hub,
        settings=settings_store,
        claims=claim_registry,
        companions=companion_registry,
        facets=facet_registry,
        snapshots=snapshot_service,
        changes=file_changes,
        catalog=op_catalog,
        engine=job_engine,
        feeds=app_feeds,
        compute=compute_pool,
        service_status=status_cache,
        system=system_monitor,
        training=training_service,
        revisions=revision_counter,
        comfy_gate=gate,
        trash=trash_service,
        media_cache=cache_service,
        thumbnails=thumbnail_service,
        colors=color_store,
        favorites=favorites_store,
        watch=watch_service,
    )


def get_default_context() -> AppContext:
    """Return the process-wide default ``AppContext``, constructing it once if needed."""
    global _default_context
    with _default_lock:
        if _default_context is None:
            from dataforge.app.catalog import get_default_catalog
            from dataforge.app.companions import get_default_companions
            from dataforge.app.facets import get_default_facets
            from dataforge.engine.manager import job_manager

            register_default_companions_factory(_default_companions_factory)
            companion_registry = get_default_companions()
            set_default_companions(companion_registry)

            register_default_facets_factory(_default_facets_factory)
            facet_registry = get_default_facets()
            set_default_facets(facet_registry)

            # Adopt services already touched before main.py imported (e.g. isolate_test_database).
            existing_db = fallback_service("db")
            existing_events = fallback_service("events")
            existing_settings = fallback_service("settings")
            existing_claims = fallback_service("claims")
            existing_compute = fallback_service("compute")
            database = existing_db if isinstance(existing_db, Database) else Database()
            event_hub = existing_events if isinstance(existing_events, EventHub) else EventHub()
            settings_store = (
                existing_settings
                if isinstance(existing_settings, SettingsStore)
                else SettingsStore(db=database)
            )
            claim_registry = (
                existing_claims if isinstance(existing_claims, ClaimRegistry) else ClaimRegistry()
            )
            compute_pool = (
                existing_compute
                if isinstance(existing_compute, (ComputePool, InlineComputePool))
                else default_compute_pool(warmup=warm_auto_adjust_worker)
            )
            revision_counter = RevisionCounter()
            color_store = MediaColorStore(db=database)
            register_default_snapshots_factory(_default_snapshots_factory)
            snapshot_service = SnapshotService(
                facets=facet_registry,
                companions=companion_registry,
                colors=color_store,
                revisions=revision_counter,
            )
            set_default_snapshots(snapshot_service)

            register_default_catalog_factory(_default_catalog_factory)
            op_catalog = get_default_catalog()
            set_default_catalog(op_catalog)
            job_manager.bind_catalog(op_catalog)

            file_changes = Changes(
                db=database,
                claims=claim_registry,
                companions=companion_registry,
                on_warning=_record_recovery_warning,
            )
            set_default_changes(file_changes)
            gate = ComfyGate()
            trash_service = TrashService()
            cache_service = MediaCache()
            thumbnail_service = ThumbnailService(media_cache=cache_service)
            favorites_store = FavoritesStore(db=database)
            watch_service = FolderWatchService(snapshots=snapshot_service)
            set_default_revisions(revision_counter)
            set_default_comfy_gate(gate)
            set_default_trash(trash_service)
            set_default_media_cache(cache_service)
            set_default_thumbnails(thumbnail_service)
            set_default_colors(color_store)
            set_default_favorites(favorites_store)
            set_default_watch(watch_service)
            job_manager.bind_services(changes=file_changes, compute=compute_pool)
            _default_context = create_context(
                db=database,
                events=event_hub,
                settings=settings_store,
                claims=claim_registry,
                companions=companion_registry,
                facets=facet_registry,
                snapshots=snapshot_service,
                changes=file_changes,
                catalog=op_catalog,
                engine=job_manager,
                compute=compute_pool,
                revisions=revision_counter,
                comfy_gate=gate,
                trash=trash_service,
                media_cache=cache_service,
                thumbnails=thumbnail_service,
                colors=color_store,
                favorites=favorites_store,
                watch=watch_service,
            )
            if current_context() is None:
                set_current_context(_default_context)
        return _default_context


def install_default_context() -> AppContext:
    """Create (if needed) and install the process-wide ``AppContext``."""
    context = get_default_context()
    set_current_context(context)
    return context


def get_context(request: Request) -> AppContext:
    """FastAPI dependency returning the ``AppContext`` attached to the app."""
    context = getattr(request.app.state, "context", None)
    if isinstance(context, AppContext):
        return context
    return get_default_context()


type ContextDep = Annotated[AppContext, Depends(get_context)]
