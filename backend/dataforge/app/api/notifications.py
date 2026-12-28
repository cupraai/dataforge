from fastapi import APIRouter

from dataforge.app.context import ContextDep
from dataforge.engine.wire import (
    NotificationCreateRequest,
    NotificationRecord,
    NotificationsResponse,
)

router = APIRouter()


@router.get("/notifications", response_model=NotificationsResponse)
def read_notifications(context: ContextDep) -> NotificationsResponse:
    return NotificationsResponse(notifications=context.notifications.list_all())


@router.post("/notifications", response_model=NotificationRecord)
def create_notification(body: NotificationCreateRequest, context: ContextDep) -> NotificationRecord:
    return context.notifications.record(body.message, body.variant, source="client")


@router.post("/notifications/read", response_model=NotificationsResponse)
def mark_notifications_read(context: ContextDep) -> NotificationsResponse:
    context.notifications.mark_all_read()
    return NotificationsResponse(notifications=context.notifications.list_all())


@router.delete("/notifications", response_model=NotificationsResponse)
def clear_notifications(context: ContextDep) -> NotificationsResponse:
    context.notifications.clear()
    return NotificationsResponse()
