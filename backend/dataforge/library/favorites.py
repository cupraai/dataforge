import json
import threading
from pathlib import Path

from dataforge.assets.folders import get_home_folder, resolve_folder
from dataforge.platform.db import Database
from dataforge.platform.files.paths import folder_display_name, normalize_user_path, resolve_path

FOLDER_FAVORITES_KEY = "folder_favorites"


def _parse_paths(raw: str) -> list[str]:
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        return []

    if not isinstance(data, list):
        return []

    return [entry for entry in data if isinstance(entry, str) and entry.strip()]


def _normalize_stored_paths(paths: list[str]) -> list[str]:
    seen: set[str] = set()
    normalized: list[str] = []

    for entry in paths:
        try:
            resolved = str(normalize_user_path(entry))
        except OSError:
            continue
        if resolved not in seen:
            seen.add(resolved)
            normalized.append(resolved)

    return normalized


class FavoritesStore:
    """Serializes mutations to the persisted favorite folders list."""

    def __init__(self, *, db: Database) -> None:
        self._db = db
        self._lock = threading.Lock()

    def get_paths(self) -> list[str]:
        raw = self._db.get_preference(FOLDER_FAVORITES_KEY)
        if raw is None:
            return [str(get_home_folder())]
        return _normalize_stored_paths(_parse_paths(raw))

    def _save_paths(self, paths: list[str]) -> list[str]:
        normalized = _normalize_stored_paths(paths)
        self._db.set_preference(FOLDER_FAVORITES_KEY, json.dumps(normalized))
        return normalized

    def list_favorites(self) -> list[dict[str, str]]:
        home = get_home_folder()
        entries: list[dict[str, str]] = []

        for path_str in self.get_paths():
            folder = Path(path_str)
            try:
                if not folder.is_dir():
                    continue
                resolved = resolve_path(folder)
            except OSError:
                continue
            name = "Home" if resolved == home else folder_display_name(resolved)
            entries.append({"path": str(resolved), "name": name})

        return entries

    def add(self, path: str) -> list[dict[str, str]]:
        folder = resolve_folder(path)
        folder_str = str(folder)
        with self._lock:
            paths = self.get_paths()
            if folder_str not in paths:
                paths.append(folder_str)
            self._save_paths(paths)
        return self.list_favorites()

    def reorder(self, order: list[str]) -> list[dict[str, str]]:
        """Unknown paths are dropped, so a reorder racing a removal cannot re-add it."""
        with self._lock:
            stored = self.get_paths()
            known = set(stored)
            front = [path for path in _normalize_stored_paths(order) if path in known]
            placed = set(front)
            self._save_paths(front + [path for path in stored if path not in placed])
        return self.list_favorites()

    def remove(self, path: str) -> list[dict[str, str]]:
        folder_str = str(normalize_user_path(path))
        with self._lock:
            paths = [entry for entry in self.get_paths() if entry != folder_str]
            self._save_paths(paths)
        return self.list_favorites()

    def rename(self, path: str, renamed: str) -> None:
        """Keeps its place in the list."""
        folder_str = str(normalize_user_path(path))
        with self._lock:
            paths = self.get_paths()
            if folder_str in paths:
                self._save_paths([renamed if entry == folder_str else entry for entry in paths])
