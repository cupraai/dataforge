"""Application service graph, startup/shutdown lifecycle, and FastAPI dependency."""

from __future__ import annotations

import asyncio
from collections.abc import Callable, Coroutine
from contextlib import suppress
from pathlib import Path
from typing import TYPE_CHECKING, Annotated, Any

from fastapi import Depends, Request

from dataforge.app.service_status import ServiceStatusCache
from dataforge.assets.changes import Changes
from dataforge.assets.claims import ClaimRegistry
from dataforge.assets.companions import CompanionRegistry
from dataforge.assets.facets import FacetRegistry
from dataforge.assets.media_cache import MediaCache
from dataforge.assets.thumbnails import ThumbnailService
from dataforge.engine.notifications import NotificationService
from dataforge.engine.retention import run_history_retention
from dataforge.library.colors import MediaColorStore
from dataforge.library.favorites import FavoritesStore
from dataforge.library.snapshots import SnapshotService
from dataforge.library.watch import FolderWatchService
from dataforge.modules.editing.color.auto import warm_auto_adjust_worker
from dataforge.modules.generation.preset_watch import run_comfy_preset_feed
from dataforge.modules.system.service import SystemMonitor
from dataforge.modules.training.feed import TrainingService
from dataforge.platform.compute import ComputeExecutor, default_compute_pool
from dataforge.platform.data_dir import data_dir
from dataforge.platform.db import Database
from dataforge.platform.events import EventHub
from dataforge.platform.files.trash import TrashService
from dataforge.platform.logging_config import LOG_DIR_NAME, configure_logging, write_logs_to
from dataforge.platform.revisions import RevisionCounter
from dataforge.platform.settings import SettingsStore

if TYPE_CHECKING:
    from dataforge.engine.manager import JobManager
    from dataforge.engine.operation import Catalog


def register_all_tables(db: Database) -> None:
    """Register every package's SQLite table hook on ``db`` in canonical order."""
    from dataforge.assets import changes as file_changes
    from dataforge.assets import stars as media_stars
    from dataforge.engine import notifications_store
    from dataforge.engine import store as jobs_store
    from dataforge.library import colors as media_colors
    from dataforge.modules.studio import failures as studio_failures
    from dataforge.modules.studio.project import STUDIO_PROJECT_INDEX
    from dataforge.modules.timeline import grades as timeline_grades
    from dataforge.modules.timeline import versions as timeline_versions
    from dataforge.modules.timeline.project import DRAFT_INDEX

    file_changes.register_tables(db)
    jobs_store.register_tables(db)
    media_colors.register_tables(db)
    media_stars.register_tables(db)
    notifications_store.register_tables(db)
    timeline_versions.register_tables(db)
    timeline_grades.register_tables(db)
    DRAFT_INDEX.register_tables(db)
    STUDIO_PROJECT_INDEX.register_tables(db)
    studio_failures.register_tables(db)


type FeedStarter = Callable[[], Coroutine[Any, Any, None]]


class AppFeeds:
    """Background feeds and maintenance tasks managed by the app lifespan."""

    def __init__(
        self,
        *,
        prune_cache: Callable[[], object],
        external_jobs: FeedStarter,
        folder_watch: FeedStarter,
        preset_watch: FeedStarter,
        service_status: FeedStarter,
        retention: FeedStarter,
    ) -> None:
        self._prune_cache = prune_cache
        self._external_jobs = external_jobs
        self._folder_watch = folder_watch
        self._preset_watch = preset_watch
        self._service_status = service_status
        self._retention = retention
        self._tasks: tuple[asyncio.Task[object], ...] = ()

    @property
    def running(self) -> bool:
        return bool(self._tasks)

    def start(self) -> None:
        if self._tasks:
            return

        prune = asyncio.create_task(asyncio.to_thread(self._prune_cache))
        external_task = asyncio.create_task(self._external_jobs())
        folder_task = asyncio.create_task(self._folder_watch())
        preset_task = asyncio.create_task(self._preset_watch())
        service_task = asyncio.create_task(self._service_status())
        retention_task = asyncio.create_task(self._retention())
        # Bounded: cancel does not interrupt the prune thread.
        self._tasks = (
            external_task,
            folder_task,
            preset_task,
            service_task,
            retention_task,
            prune,
        )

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
        notifications: NotificationService,
        feeds: AppFeeds,
        compute: ComputeExecutor,
        service_status: ServiceStatusCache,
        system: SystemMonitor,
        training: TrainingService,
        revisions: RevisionCounter,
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
        self.notifications = notifications
        self.feeds = feeds
        self.compute = compute
        self.service_status = service_status
        self.system = system
        self.training = training
        self.revisions = revisions
        self.trash = trash
        self.media_cache = media_cache
        self.thumbnails = thumbnails
        self.colors = colors
        self.favorites = favorites
        self.watch = watch

    def init_storage(self) -> None:
        """Create database tables and load persisted settings into memory."""
        register_all_tables(self.db)
        self.db.init_db()
        self.settings.load()

    async def startup(self) -> None:
        configure_logging()
        write_logs_to(data_dir() / LOG_DIR_NAME)
        self.init_storage()
        self.compute.warm()
        self.engine.initialize()
        self.feeds.start()
        # Non-blocking per-volume recovery starts after the app is up.
        self.changes.recover()

    async def shutdown(self) -> None:
        await self.feeds.stop()
        await asyncio.to_thread(self.compute.shutdown)
        self.db.close_all_connections()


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
    notifications: NotificationService | None = None,
    feeds: AppFeeds | None = None,
    compute: ComputeExecutor | None = None,
    service_status: ServiceStatusCache | None = None,
    system: SystemMonitor | None = None,
    training: TrainingService | None = None,
    revisions: RevisionCounter | None = None,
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
    notification_service = (
        notifications
        if notifications is not None
        else NotificationService(db=database, events=event_hub)
    )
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

    def _warn_change(message: str) -> None:
        notification_service.record(message, "warning", source="job")

    trash_service = trash if trash is not None else TrashService()

    file_changes = (
        changes
        if changes is not None
        else Changes(
            db=database,
            claims=claim_registry,
            companions=companion_registry,
            trash=trash_service,
            on_warning=_warn_change,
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
    cache_service = media_cache if media_cache is not None else MediaCache(settings=settings_store)
    if engine is None:
        from dataforge.engine.manager import JobManager

        job_engine = JobManager(
            catalog=op_catalog,
            changes=file_changes,
            compute=compute_pool,
            db=database,
            events=event_hub,
            settings=settings_store,
            revisions=revision_counter,
            notifications=notification_service,
            claims=claim_registry,
            trash=trash_service,
            media_cache=cache_service,
        )
    else:
        job_engine = engine
    training_service = (
        training
        if training is not None
        else TrainingService(events=event_hub, revisions=revision_counter, settings=settings_store)
    )
    system_monitor = system if system is not None else SystemMonitor(settings=settings_store)
    thumbnail_service = (
        thumbnails if thumbnails is not None else ThumbnailService(media_cache=cache_service)
    )
    favorites_store = favorites if favorites is not None else FavoritesStore(db=database)
    watch_service = (
        watch
        if watch is not None
        else FolderWatchService(
            snapshots=snapshot_service,
            events=event_hub,
            busy_folders=job_engine.running_folders,
        )
    )

    def _service_busy(service: str) -> bool:
        return any(
            job.status == "running"
            and (op := op_catalog.maybe_get(job.job_type)) is not None
            and op.needs == service
            for job in job_engine.active_jobs()
        )

    status_cache = (
        service_status
        if service_status is not None
        else ServiceStatusCache(
            settings=settings_store,
            events=event_hub,
            revisions=revision_counter,
            is_busy=_service_busy,
        )
    )
    app_feeds = (
        feeds
        if feeds is not None
        else AppFeeds(
            prune_cache=cache_service.prune,
            external_jobs=training_service.run_feed,
            folder_watch=watch_service.run_feed,
            preset_watch=lambda: run_comfy_preset_feed(event_hub),
            service_status=status_cache.run_feed,
            retention=lambda: run_history_retention(
                job_engine, notification_service, settings_store
            ),
        )
    )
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
        notifications=notification_service,
        feeds=app_feeds,
        compute=compute_pool,
        service_status=status_cache,
        system=system_monitor,
        training=training_service,
        revisions=revision_counter,
        trash=trash_service,
        media_cache=cache_service,
        thumbnails=thumbnail_service,
        colors=color_store,
        favorites=favorites_store,
        watch=watch_service,
    )


def get_context(request: Request) -> AppContext:
    """FastAPI dependency returning the ``AppContext`` attached to ``app.state``."""
    context = getattr(request.app.state, "context", None)
    if not isinstance(context, AppContext):
        raise RuntimeError("FastAPI app.state.context is not configured with an AppContext")
    return context


type ContextDep = Annotated[AppContext, Depends(get_context)]
