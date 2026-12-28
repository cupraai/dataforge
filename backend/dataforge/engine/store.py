from __future__ import annotations

import json
from collections.abc import Sequence

from dataforge.engine.wire import JobHistoryStatus
from dataforge.platform.db import Database
from dataforge.platform.files.paths import normalize_user_path, path_leaf_name
from dataforge.platform.revisions import RevisionCounter

#: The stored statuses each history filter covers.
_HISTORY_STATUSES: dict[JobHistoryStatus, tuple[str, ...]] = {
    "active": ("queued", "running"),
    "completed": ("completed",),
    "failed": ("failed",),
    "stopped": ("cancelled", "interrupted"),
}

# CREATE, SELECT and INSERT are derived from this.
_JOB_SCHEMA: tuple[tuple[str, str], ...] = (
    ("id", "TEXT PRIMARY KEY"),
    ("folder", "TEXT NOT NULL"),
    ("job_type", "TEXT NOT NULL"),
    ("status", "TEXT NOT NULL"),
    ("total", "INTEGER NOT NULL DEFAULT 0"),
    ("processed", "INTEGER NOT NULL DEFAULT 0"),
    ("current_file", "TEXT"),
    ("current_name", "TEXT"),
    ("stats_json", "TEXT NOT NULL DEFAULT '{}'"),
    ("results_json", "TEXT NOT NULL DEFAULT '[]'"),
    ("error", "TEXT"),
    ("created_at", "TEXT NOT NULL"),
    ("started_at", "TEXT"),
    ("finished_at", "TEXT"),
    ("workflow", "TEXT"),
    ("revision", "INTEGER NOT NULL DEFAULT 0"),
    ("workflow_run_json", "TEXT"),
    ("generates", "INTEGER NOT NULL DEFAULT 0"),
    ("settings_json", "TEXT"),
    # A workflow step's file paths, so a stopped run can resume on its scope.
    ("paths_json", "TEXT"),
    ("thinking", "TEXT"),
    ("warning", "TEXT"),
    ("lets_next_start", "INTEGER NOT NULL DEFAULT 1"),
)

_JOB_COLUMN_NAMES = tuple(name for name, _ in _JOB_SCHEMA)
_JOB_COLUMNS = ", ".join(_JOB_COLUMN_NAMES)

# Results and paths can each run to thousands of entries; a listing reads neither.
_JOB_SUMMARY_COLUMN_NAMES = tuple(
    name for name in _JOB_COLUMN_NAMES if name not in {"results_json", "paths_json"}
)
_JOB_SUMMARY_COLUMNS = ", ".join(_JOB_SUMMARY_COLUMN_NAMES)

_IMMUTABLE_JOB_COLUMNS = frozenset({"id", "created_at"})

# Undo records are large and read once, so they live in their own table, a row per write.
_UNDOABLE = "EXISTS (SELECT 1 FROM job_undo_records WHERE job_undo_records.job_id = jobs.id)"
_SELECT_JOB = f"{_JOB_COLUMNS}, {_UNDOABLE}"
_SELECT_JOB_SUMMARY = f"{_JOB_SUMMARY_COLUMNS}, {_UNDOABLE}"
_DELETE_ORPHAN_UNDO = "DELETE FROM job_undo_records WHERE job_id NOT IN (SELECT id FROM jobs)"


_REQUIRED_VERDICT_COLUMNS = ("warning", "lets_next_start")


def init_jobs_table(db: Database) -> None:
    columns = ", ".join(f"{name} {definition}" for name, definition in _JOB_SCHEMA)
    with db.get_connection() as conn:
        conn.execute(f"CREATE TABLE IF NOT EXISTS jobs ({columns})")
        existing = {str(row[1]) for row in conn.execute("PRAGMA table_info(jobs)").fetchall()}
        missing = [col for col in _REQUIRED_VERDICT_COLUMNS if col not in existing]
        if missing:
            raise RuntimeError(
                f"Existing jobs table is missing column(s): {', '.join(missing)}. "
                "DataForge does not auto-migrate existing databases; back up your DB and run:\n"
                "  ALTER TABLE jobs ADD COLUMN warning TEXT;\n"
                "  ALTER TABLE jobs ADD COLUMN lets_next_start INTEGER NOT NULL DEFAULT 1;\n"
                "  UPDATE jobs SET lets_next_start = 0 WHERE status != 'completed';"
            )
        conn.execute(
            "CREATE TABLE IF NOT EXISTS job_undo_records"
            " (id INTEGER PRIMARY KEY, job_id TEXT NOT NULL, record_json TEXT NOT NULL)"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_job_undo_records_job ON job_undo_records(job_id)"
        )
        conn.execute(
            """
            CREATE INDEX IF NOT EXISTS idx_jobs_folder
            ON jobs(folder, created_at DESC)
            """
        )
        conn.execute(
            """
            CREATE INDEX IF NOT EXISTS idx_jobs_status
            ON jobs(status, created_at DESC)
            """
        )
        conn.execute(
            """
            CREATE INDEX IF NOT EXISTS idx_jobs_type
            ON jobs(job_type, created_at DESC)
            """
        )
        conn.commit()


def register_tables(db: Database) -> None:
    db.register_table("jobs", lambda: init_jobs_table(db))


def recover_stale_jobs(db: Database, revisions: RevisionCounter) -> list[str]:
    # A fresh revision, or a tab holding the pre-restart frame would keep it.
    with db.get_connection() as conn:
        cursor = conn.execute(
            """
            UPDATE jobs
            SET status = 'interrupted',
                error = COALESCE(error, 'Job interrupted when the server restarted.'),
                warning = NULL,
                lets_next_start = 0,
                finished_at = COALESCE(finished_at, datetime('now')),
                revision = ?
            WHERE status IN ('queued', 'running')
            RETURNING id
            """,
            (revisions.next(),),
        )
        recovered = [str(row[0]) for row in cursor.fetchall()]
        conn.commit()
        return recovered


def _normalize_folder(folder: str) -> str:
    return str(normalize_user_path(folder))


def _decode_json[T: (dict, list)](raw: object, shape: type[T]) -> T:
    """An empty ``shape`` when missing, malformed or another type."""
    if isinstance(raw, str | bytes | bytearray):
        try:
            decoded = json.loads(raw)
        except json.JSONDecodeError:
            return shape()
        if isinstance(decoded, shape):
            return decoded
    return shape()


def _row_to_dict(row: tuple, columns: tuple[str, ...] = _JOB_COLUMN_NAMES) -> dict[str, object]:
    *stored, undoable = row
    values = dict(zip(columns, stored, strict=True))

    stats = _decode_json(values.pop("stats_json"), dict)
    raw_run = values.pop("workflow_run_json")
    workflow_run = _decode_json(raw_run, dict) if raw_run else None
    raw_settings = values.pop("settings_json")
    results = _decode_json(values.pop("results_json"), list) if "results_json" in values else None
    has_paths = "paths_json" in values
    raw_paths = values.pop("paths_json", None)

    job: dict[str, object] = {
        **values,
        "folder_name": path_leaf_name(str(values["folder"] or "")),
        "job_type": str(values["job_type"]),
        "total": int(values["total"] or 0),
        "processed": int(values["processed"] or 0),
        "revision": int(values["revision"] or 0),
        "generates": bool(values["generates"]),
        "lets_next_start": bool(values["lets_next_start"]),
        "undoable": bool(undoable),
        "stats": {key: int(value) for key, value in stats.items()},
        "workflow_run": workflow_run or None,
        "settings": _decode_json(raw_settings, dict) if raw_settings else None,
    }
    if results is not None:
        job["results"] = results
    if has_paths:
        job["paths"] = _decode_json(raw_paths, list) if raw_paths else None
    return job


_SAVE_JOB_SQL = f"""
    INSERT INTO jobs ({_JOB_COLUMNS})
    VALUES ({", ".join("?" for _ in _JOB_COLUMN_NAMES)})
    ON CONFLICT(id) DO UPDATE SET {
    ", ".join(
        f"{name} = excluded.{name}"
        for name in _JOB_COLUMN_NAMES
        if name not in _IMMUTABLE_JOB_COLUMNS
    )
}
"""


def _job_column_value(job: dict[str, object], column: str) -> object:
    if column == "folder":
        return _normalize_folder(str(job["folder"]))
    if column in {"total", "processed", "revision"}:
        value = job.get(column)
        return value if isinstance(value, int) and not isinstance(value, bool) else 0
    if column == "generates":
        return 1 if job.get(column) is True else 0
    if column == "lets_next_start":
        explicit = job.get("lets_next_start")
        if isinstance(explicit, bool):
            return 1 if explicit else 0
        clean = job.get("finished_cleanly")
        if isinstance(clean, bool):
            return 1 if clean else 0
        return 1 if job.get("status") == "completed" else 0
    if column == "stats_json":
        return json.dumps(job.get("stats") or {})
    if column == "results_json":
        return json.dumps(job.get("results") or [])
    if column == "workflow_run_json":
        run = job.get("workflow_run")
        return json.dumps(run) if isinstance(run, dict) else None
    if column == "settings_json":
        settings = job.get("settings")
        return json.dumps(settings) if isinstance(settings, dict) else None
    if column == "paths_json":
        paths = job.get("paths")
        return json.dumps(paths) if isinstance(paths, list) else None
    return job.get(column)


def save_job(db: Database, job: dict[str, object]) -> None:
    values = tuple(_job_column_value(job, column) for column in _JOB_COLUMN_NAMES)

    with db.get_connection() as conn:
        conn.execute(_SAVE_JOB_SQL, values)
        conn.commit()


def get_job(db: Database, job_id: str) -> dict[str, object] | None:
    with db.get_connection() as conn:
        row = conn.execute(
            f"SELECT {_SELECT_JOB} FROM jobs WHERE id = ?",
            (job_id,),
        ).fetchone()

    return _row_to_dict(row) if row else None


def list_workflow_run_jobs(db: Database, run_id: str) -> list[dict[str, object]]:
    """Every stored job of one workflow run, paths included, oldest first."""
    with db.get_connection() as conn:
        rows = conn.execute(
            f"SELECT {_SELECT_JOB} FROM jobs"
            " WHERE json_extract(workflow_run_json, '$.id') = ? ORDER BY created_at",
            (run_id,),
        ).fetchall()
    return [_row_to_dict(row) for row in rows]


def _history_where(
    *,
    job_types: Sequence[str] | None,
    status: JobHistoryStatus | None,
    folder: str | None,
) -> tuple[str, list[object]]:
    clauses: list[str] = []
    params: list[object] = []
    if job_types:
        clauses.append(f"job_type IN ({', '.join('?' for _ in job_types)})")
        params.extend(job_types)
    if status:
        statuses = _HISTORY_STATUSES[status]
        clauses.append(f"status IN ({', '.join('?' for _ in statuses)})")
        params.extend(statuses)
    if folder:
        clauses.append("folder = ?")
        params.append(_normalize_folder(folder))
    return (f"WHERE {' AND '.join(clauses)}" if clauses else ""), params


def list_jobs(
    db: Database,
    *,
    limit: int = 100,
    offset: int = 0,
    job_types: Sequence[str] | None = None,
    status: JobHistoryStatus | None = None,
    folder: str | None = None,
) -> list[dict[str, object]]:
    """Most active, then newest first; no per-file results."""
    safe_limit = max(1, min(limit, 100))
    where, params = _history_where(job_types=job_types, status=status, folder=folder)

    with db.get_connection() as conn:
        rows = conn.execute(
            f"""
            SELECT {_SELECT_JOB_SUMMARY} FROM jobs
            {where}
            ORDER BY
                CASE status
                    WHEN 'running' THEN 0
                    WHEN 'queued' THEN 1
                    ELSE 2
                END,
                created_at DESC,
                id
            LIMIT ? OFFSET ?
            """,
            (*params, safe_limit, max(0, offset)),
        ).fetchall()

    return [_row_to_dict(row, _JOB_SUMMARY_COLUMN_NAMES) for row in rows]


def count_jobs(
    db: Database,
    *,
    job_types: Sequence[str] | None = None,
    status: JobHistoryStatus | None = None,
    folder: str | None = None,
) -> int:
    where, params = _history_where(job_types=job_types, status=status, folder=folder)

    with db.get_connection() as conn:
        row = conn.execute(f"SELECT COUNT(*) FROM jobs {where}", params).fetchone()

    return int(row[0]) if row else 0


def get_latest_job_for_folder(
    db: Database,
    folder: str,
    *,
    job_type: str | None = None,
) -> dict[str, object] | None:
    normalized = _normalize_folder(folder)

    query = f"""
        SELECT {_SELECT_JOB_SUMMARY} FROM jobs
        WHERE folder = ?
    """
    params: list[object] = [normalized]
    if job_type:
        query += " AND job_type = ?"
        params.append(job_type)

    query += " ORDER BY created_at DESC LIMIT 1"

    with db.get_connection() as conn:
        row = conn.execute(query, params).fetchone()

    return _row_to_dict(row, _JOB_SUMMARY_COLUMN_NAMES) if row else None


def get_active_job_for_folder(
    db: Database,
    folder: str,
    *,
    job_type: str | None = None,
) -> dict[str, object] | None:
    normalized = _normalize_folder(folder)

    query = f"""
        SELECT {_SELECT_JOB_SUMMARY} FROM jobs
        WHERE folder = ? AND status IN ('queued', 'running')
    """
    params: list[object] = [normalized]
    if job_type:
        query += " AND job_type = ?"
        params.append(job_type)

    query += " ORDER BY created_at DESC LIMIT 1"

    with db.get_connection() as conn:
        row = conn.execute(query, params).fetchone()

    return _row_to_dict(row, _JOB_SUMMARY_COLUMN_NAMES) if row else None


def delete_job(db: Database, job_id: str) -> bool:
    with db.get_connection() as conn:
        cursor = conn.execute(
            "DELETE FROM jobs WHERE id = ?",
            (job_id,),
        )
        conn.execute("DELETE FROM job_undo_records WHERE job_id = ?", (job_id,))
        conn.commit()
        return cursor.rowcount > 0


def prune_finished_jobs(db: Database, days: int) -> list[str]:
    """Queued and running jobs are never removed."""
    with db.get_connection() as conn:
        # julianday reads both stored spellings.
        rows = conn.execute(
            "DELETE FROM jobs WHERE status NOT IN ('queued', 'running')"
            " AND julianday(COALESCE(finished_at, created_at)) < julianday('now', ?)"
            " RETURNING id",
            (f"-{days} days",),
        ).fetchall()
        conn.execute(_DELETE_ORPHAN_UNDO)
        conn.commit()
    return [row[0] for row in rows]


def delete_all_jobs(db: Database) -> list[str]:
    """Returns the ids removed."""
    with db.get_connection() as conn:
        rows = conn.execute("DELETE FROM jobs RETURNING id").fetchall()
        conn.execute(_DELETE_ORPHAN_UNDO)
        conn.commit()
    return [row[0] for row in rows]


def save_job_undo(db: Database, job_id: str, records: list[dict[str, object]]) -> None:
    """Committed before returning: a job journals each write this way before making it."""
    with db.get_connection() as conn:
        conn.executemany(
            "INSERT INTO job_undo_records (job_id, record_json) VALUES (?, ?)",
            [(job_id, json.dumps(record)) for record in records],
        )
        conn.commit()


def take_job_undo(db: Database, job_id: str) -> list[dict[str, object]] | None:
    """Removed as read: an undo runs at most once."""
    with db.get_connection() as conn:
        rows = conn.execute(
            "DELETE FROM job_undo_records WHERE job_id = ? RETURNING id, record_json", (job_id,)
        ).fetchall()
        conn.commit()
    if not rows:
        return None
    return [_decode_json(record, dict) for _, record in sorted(rows)]
