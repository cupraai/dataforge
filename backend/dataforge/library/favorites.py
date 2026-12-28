import json
import threading
from pathlib import Path

from dataforge.assets.folders import get_home_folder, resolve_folder
from dataforge.platform.context import current_service
from dataforge.platform.db import Database, current_db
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

    def __init__(self, *, db: Database | None = None) -> None:
        self._db = db
        self._lock = threading.Lock()

    def _active_db(self) -> Database:
        return self._db if self._db is not None else current_db()

    def get_paths(self) -> list[str]:
        raw = self._active_db().get_preference(FOLDER_FAVORITES_KEY)
        if raw is None:
            return [str(get_home_folder())]
        return _normalize_stored_paths(_parse_paths(raw))

    def _save_paths(self, paths: list[str]) -> list[str]:
        normalized = _normalize_stored_paths(paths)
        self._active_db().set_preference(FOLDER_FAVORITES_KEY, json.dumps(normalized))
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


_default_favorites: FavoritesStore | None = None


def set_default_favorites(store: FavoritesStore | None) -> None:
    global _default_favorites
    _default_favorites = store


def _fallback_favorites() -> FavoritesStore:
    global _default_favorites
    if _default_favorites is None:
        _default_favorites = FavoritesStore()
    return _default_favorites


def current_favorites() -> FavoritesStore:
    """Return the active :class:`FavoritesStore` (from context, else lazy default)."""
    return current_service("favorites", _fallback_favorites)


def get_folder_favorite_paths() -> list[str]:
    return current_favorites().get_paths()


def list_folder_favorites() -> list[dict[str, str]]:
    return current_favorites().list_favorites()


def add_folder_favorite(path: str) -> list[dict[str, str]]:
    return current_favorites().add(path)


def reorder_folder_favorites(order: list[str]) -> list[dict[str, str]]:
    return current_favorites().reorder(order)


def remove_folder_favorite(path: str) -> list[dict[str, str]]:
    return current_favorites().remove(path)


def rename_folder_favorite(path: str, renamed: str) -> None:
    current_favorites().rename(path, renamed)
