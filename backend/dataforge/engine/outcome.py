from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from types import MappingProxyType

from dataforge.assets.constants import CAPTION_SIDECAR_EXTENSIONS
from dataforge.engine.wire import JobResponse, NotificationVariant
from dataforge.platform.files.paths import path_leaf_name

TERMINAL_STATUSES: frozenset[str] = frozenset({"completed", "failed", "cancelled", "interrupted"})

_CAPTION_SIDECAR_LIST = "/".join(CAPTION_SIDECAR_EXTENSIONS)

type WarningRule = tuple[str, Callable[[int], str | None]]


def no_caption_warning(count: int) -> str | None:
    if count == 0:
        return None
    if count == 1:
        return f"1 file had no caption sidecar ({_CAPTION_SIDECAR_LIST}) and was skipped."
    return f"{count} files had no caption sidecar ({_CAPTION_SIDECAR_LIST}) and were skipped."


NO_CAPTION_WARNING: WarningRule = ("no_caption", no_caption_warning)


@dataclass(frozen=True)
class OutcomeRules:
    """Per-job rules deciding failure promotion and warning text for a completed job."""

    failure_keys: tuple[str, ...] = ("api_error",)
    warning_rules: tuple[WarningRule, ...] = (NO_CAPTION_WARNING,)


DEFAULT_OUTCOME_RULES = OutcomeRules()
NO_WARNING_OUTCOME_RULES = OutcomeRules(warning_rules=())
type OutcomeRulesMap = Mapping[str, OutcomeRules]
_EMPTY_RULES: OutcomeRulesMap = MappingProxyType({})
_EMPTY_LABELS: Mapping[str, str] = MappingProxyType({})


def job_type_label(job_type: str, *, labels: Mapping[str, str] = _EMPTY_LABELS) -> str:
    return labels.get(job_type) or job_type.strip() or "Job"


def _count(stats: dict[str, int], *keys: str) -> int:
    return sum(int(stats.get(key) or 0) for key in keys)


def _rules_for(job_type: str, rules: OutcomeRulesMap) -> OutcomeRules:
    return rules.get(job_type, DEFAULT_OUTCOME_RULES)


def effective_status(
    job_type: str,
    status: str,
    stats: dict[str, int],
    *,
    rules: OutcomeRulesMap = _EMPTY_RULES,
) -> str:
    if status != "completed":
        return status

    keys = _rules_for(job_type, rules).failure_keys
    return "failed" if _count(stats, *keys) else "completed"


#: As ``failedCountFromStats`` counts them.
_FAILED_FILE_KEYS = frozenset({"busy", "too_short"})


def finished_cleanly(
    job_type: str,
    status: str,
    stats: dict[str, int],
    *,
    rules: OutcomeRulesMap = _EMPTY_RULES,
) -> bool:
    """What lets the next queued job for the folder start."""
    if effective_status(job_type, status, stats, rules=rules) != "completed":
        return False
    warnings = {key for key, _ in _rules_for(job_type, rules).warning_rules}
    return not any(
        count
        for key, count in stats.items()
        if (key.endswith("_error") or key in _FAILED_FILE_KEYS) and key not in warnings
    )


def warning_message(
    job_type: str,
    status: str,
    stats: dict[str, int],
    *,
    rules: OutcomeRulesMap = _EMPTY_RULES,
) -> str | None:
    """``None`` when the job finished cleanly."""
    if effective_status(job_type, status, stats, rules=rules) != "completed":
        return None

    warning_rules = _rules_for(job_type, rules).warning_rules
    parts = (message(_count(stats, key)) for key, message in warning_rules)
    return " ".join(part for part in parts if part) or None


def completion_notification(
    snapshot: dict[str, object],
    *,
    rules: OutcomeRulesMap = _EMPTY_RULES,
    labels: Mapping[str, str] = _EMPTY_LABELS,
) -> tuple[NotificationVariant, str] | None:
    """``None`` while the job is still running."""
    status = str(snapshot.get("status") or "")
    if status not in TERMINAL_STATUSES:
        return None

    job_type = str(snapshot.get("job_type") or "")
    raw_stats = snapshot.get("stats")
    stats = dict(raw_stats) if isinstance(raw_stats, dict) else {}
    folder = str(snapshot.get("folder_name") or "") or path_leaf_name(
        str(snapshot.get("folder") or "")
    )
    label = job_type_label(job_type, labels=labels)
    outcome = effective_status(job_type, status, stats, rules=rules)

    if outcome in ("failed", "interrupted"):
        detail = snapshot.get("error")
        if isinstance(detail, str) and detail:
            return "danger", f'{label} failed in "{folder}": {detail}'
        return "danger", f'{label} failed in "{folder}".'

    if outcome == "cancelled":
        return "warning", f'{label} cancelled in "{folder}".'

    explicit_warning = snapshot.get("warning")
    detail = (
        explicit_warning
        if isinstance(explicit_warning, str) and explicit_warning
        else warning_message(job_type, status, stats, rules=rules)
    )
    if detail:
        return "warning", f'{label} finished with warnings in "{folder}": {detail}'

    return "success", f'{label} completed in "{folder}".'


def job_response(
    snapshot: dict[str, object],
    *,
    rules: OutcomeRulesMap = _EMPTY_RULES,
) -> JobResponse:
    """The only place the derived outcome fields are filled in."""
    job_type = str(snapshot["job_type"])
    status = str(snapshot.get("status") or "")
    raw_stats = snapshot.get("stats")
    stats = dict(raw_stats) if isinstance(raw_stats, dict) else {}
    effective = effective_status(job_type, status, stats, rules=rules)
    explicit_warning = snapshot.get("warning")
    resolved_warning = (
        (
            explicit_warning
            if isinstance(explicit_warning, str) and explicit_warning
            else warning_message(job_type, status, stats, rules=rules)
        )
        if effective == "completed"
        else None
    )
    explicit_clean = snapshot.get("finished_cleanly")
    resolved_clean = (
        (
            explicit_clean
            if isinstance(explicit_clean, bool)
            else finished_cleanly(job_type, status, stats, rules=rules)
        )
        if effective == "completed"
        else False
    )

    return JobResponse.model_validate(
        {
            **snapshot,
            "effective_status": effective,
            "warning": resolved_warning,
            "finished_cleanly": resolved_clean,
        }
    )
