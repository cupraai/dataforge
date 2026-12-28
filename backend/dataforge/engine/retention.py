"""Drops finished jobs and notifications past the configured number of days."""

from __future__ import annotations

import asyncio
import logging

from dataforge.engine.manager import JobManager
from dataforge.engine.notifications import NotificationService
from dataforge.platform.settings import SettingsStore

logger = logging.getLogger(__name__)

RETENTION_INTERVAL_SECONDS = 3600.0


def prune_history(
    engine: JobManager,
    notifications: NotificationService,
    settings_store: SettingsStore,
) -> None:
    """``0`` days keeps everything."""
    settings = settings_store.effective()
    jobs = engine.prune_finished(settings.job_history_days) if settings.job_history_days else 0
    pruned = (
        notifications.prune(settings.notification_history_days)
        if settings.notification_history_days
        else 0
    )
    if jobs or pruned:
        logger.info("Pruned %d old jobs and %d old notifications", jobs, pruned)


async def run_history_retention(
    engine: JobManager,
    notifications: NotificationService,
    settings_store: SettingsStore,
) -> None:
    while True:
        try:
            await asyncio.to_thread(prune_history, engine, notifications, settings_store)
        except Exception:
            logger.warning("History retention prune failed", exc_info=True)
        await asyncio.sleep(RETENTION_INTERVAL_SECONDS)
