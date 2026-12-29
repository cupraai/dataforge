"""Throttled SSE event publishing and outcome notifications for jobs."""

from __future__ import annotations

from collections.abc import Mapping
from contextlib import suppress
from time import monotonic
from types import MappingProxyType

from dataforge.engine import outcome as job_outcome
from dataforge.engine.notifications import NotificationService
from dataforge.engine.outcome import OutcomeRulesMap
from dataforge.engine.wire import JobsRemovedEvent, run_progress_payload
from dataforge.platform.events import EventHub
from dataforge.platform.files.paths import path_leaf_name
from dataforge.platform.revisions import RevisionCounter

# Mid-run frames go out at most this often; a status change always goes out.
JOB_EVENT_MIN_INTERVAL_SECONDS = 0.25


_EMPTY_LABELS: Mapping[str, str] = MappingProxyType({})


class JobAnnouncer:
    """Tracks published job status frames, thins progress bursts, and records notifications."""

    def __init__(
        self,
        *,
        events: EventHub,
        revisions: RevisionCounter,
        notifications: NotificationService,
    ) -> None:
        self._events = events
        self._revisions = revisions
        self._notifications = notifications
        self.published: dict[str, tuple[float, str]] = {}

    def is_thinned(self, job_id: str, snapshot: dict[str, object]) -> bool:
        """A same-status frame goes out only after the minimum interval."""
        published = self.published.get(job_id)
        return (
            published is not None
            and published[1] == str(snapshot.get("status") or "")
            and monotonic() - published[0] < JOB_EVENT_MIN_INTERVAL_SECONDS
        )

    def publish_snapshot(
        self,
        job_id: str,
        snapshot: dict[str, object],
        *,
        rules: OutcomeRulesMap,
        labels: Mapping[str, str] = _EMPTY_LABELS,
        notify: bool = True,
        record_throttle: bool = True,
    ) -> None:
        status = str(snapshot.get("status") or "")
        published = self.published.get(job_id)
        previous_status = published[1] if published is not None else ""

        if record_throttle or published is None:
            self.published[job_id] = (monotonic(), status)
        response = job_outcome.job_response(snapshot, rules=rules)
        step_share = (
            min(1.0, max(0.0, response.step / response.steps))
            if response.status == "running" and response.step is not None and response.steps
            else 0.0
        )
        progress = (
            min(1.0, max(0.0, (response.processed + step_share) / response.total))
            if response.total > 0
            else None
        )
        self._events.publish(
            run_progress_payload(
                kind="job",
                id=response.id,
                operation=response.job_type,
                revision=response.revision,
                status=response.status,
                folder=response.folder,
                progress=progress,
                error=response.error,
                job=response.model_dump(),
            )
        )

        if notify and previous_status and previous_status != status:
            self.notify_outcome(snapshot, rules=rules, labels=labels)

    def publish_removed(self, job_ids: list[str]) -> None:
        """Caller holds ``JobManager._lock``, so the revision orders against concurrent saves."""
        self._events.publish(
            JobsRemovedEvent(ids=job_ids, revision=self._revisions.next()).model_dump()
        )

    def notify_queue_cancelled(
        self,
        folder: str,
        finished_id: str,
        count: int,
        reason: str,
        workflow_run: dict[str, object] | None,
    ) -> None:
        jobs = "1 queued job" if count == 1 else f"{count} queued jobs"
        detail = reason.removeprefix("Not run: ").rstrip(".")
        place = f'"{path_leaf_name(folder)}"'
        if workflow_run is not None:
            place = f'{place} (workflow "{workflow_run.get("name")}")'
        message = f"{jobs} in {place} cancelled: {detail}."
        with suppress(Exception):
            self._notifications.record(message, "warning", source="job", job_id=finished_id)

    def notify_outcome(
        self,
        snapshot: dict[str, object],
        *,
        rules: OutcomeRulesMap,
        labels: Mapping[str, str] = _EMPTY_LABELS,
    ) -> None:
        outcome = job_outcome.completion_notification(snapshot, rules=rules, labels=labels)
        if outcome is None:
            return

        variant, message = outcome
        # A finished job must not fail because its notification could not be stored.
        with suppress(Exception):
            self._notifications.record(
                message, variant, source="job", job_id=str(snapshot.get("id") or "")
            )

    def forget(self, job_id: str) -> bool:
        return self.published.pop(job_id, None) is not None

    def clear(self) -> None:
        self.published.clear()
