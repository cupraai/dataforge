"""Where project files have been seen, recorded on save and on folder listing."""

from __future__ import annotations

import os
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path

from dataforge.platform.db import Database


def _key(path: Path) -> str:
    return os.path.normcase(str(path))


@dataclass(frozen=True)
class ProjectIndex:
    """One kind of project's files in any folder; ``table`` is a trusted constant."""

    table: str

    def _create_table(self, db: Database) -> None:
        with db.get_connection() as conn:
            conn.execute(
                f"CREATE TABLE IF NOT EXISTS {self.table} (key TEXT PRIMARY KEY, path TEXT NOT NULL)"
            )
            conn.commit()

    def register_tables(self, db: Database) -> None:
        db.register_table(self.table, lambda: self._create_table(db))

    def remember(self, db: Database, paths: Iterable[Path]) -> None:
        rows = [(_key(path), str(path)) for path in paths]
        if not rows:
            return
        with db.get_connection() as conn:
            conn.executemany(
                f"INSERT INTO {self.table} (key, path) VALUES (?, ?)"
                " ON CONFLICT(key) DO UPDATE SET path = excluded.path",
                rows,
            )
            conn.commit()

    def forget(self, db: Database, path: Path) -> None:
        with db.get_connection() as conn:
            conn.execute(f"DELETE FROM {self.table} WHERE key = ?", (_key(path),))
            conn.commit()

    def known(self, db: Database) -> list[Path]:
        """Those that still exist; any other is forgotten."""
        with db.get_connection() as conn:
            rows = conn.execute(f"SELECT path FROM {self.table}").fetchall()
        present: list[Path] = []
        for (path,) in rows:
            if Path(path).is_file():
                present.append(Path(path))
            else:
                self.forget(db, Path(path))
        return present
