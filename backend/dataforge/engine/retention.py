"""Drops finished jobs and notifications past the configured number of days."""

from __future__ import annotations

import asyncio
import logging

from dataforge.engine.manager import job_manager
from dataforge.engine.notifications_store import prune_notifications
from dataforge.platform.settings import effective_settings

logger = logging.getLogger(__name__)

RETENTION_INTERVAL_SECONDS = 3600.0


def prune_history() -> None:
    """``0`` days keeps everything."""
    settings = effective_settings()
    jobs = job_manager.prune_finished(settings.job_history_days) if settings.job_history_days else 0
    notifications = (
        prune_notifications(settings.notification_history_days)
        if settings.notification_history_days
        else 0
    )
    if jobs or notifications:
        logger.info("Pruned %d old jobs and %d old notifications", jobs, notifications)


async def run_history_retention() -> None:
    while True:
        try:
            await asyncio.to_thread(prune_history)
        except Exception:
            logger.warning("History retention prune failed", exc_info=True)
        await asyncio.sleep(RETENTION_INTERVAL_SECONDS)
