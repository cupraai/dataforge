"""Records a notification and pushes it to every open tab."""

from __future__ import annotations

from dataforge.engine import notifications_store
from dataforge.engine.wire import (
    NotificationEvent,
    NotificationRecord,
    NotificationSource,
    NotificationVariant,
)
from dataforge.platform.db import Database
from dataforge.platform.events import EventHub


class NotificationService:
    """Persists notifications to ``db`` and broadcasts them over ``events``."""

    def __init__(self, *, db: Database, events: EventHub) -> None:
        self._db = db
        self._events = events

    def record(
        self,
        message: str,
        variant: NotificationVariant,
        *,
        source: NotificationSource,
        job_id: str | None = None,
    ) -> NotificationRecord:
        trimmed = message.strip()
        if not trimmed:
            raise ValueError("A notification needs a message")

        stored = notifications_store.insert_notification(
            self._db, message=trimmed, variant=variant, source=source, job_id=job_id
        )
        record = NotificationRecord.model_validate(stored)
        self._events.publish(NotificationEvent(notification=record).model_dump())
        return record

    def list_all(self) -> list[NotificationRecord]:
        return [
            NotificationRecord.model_validate(row)
            for row in notifications_store.list_notifications(self._db)
        ]

    def mark_all_read(self) -> None:
        notifications_store.mark_all_read(self._db)

    def prune(self, days: int) -> int:
        return notifications_store.prune_notifications(self._db, days)

    def clear(self) -> int:
        return notifications_store.delete_all_notifications(self._db)
