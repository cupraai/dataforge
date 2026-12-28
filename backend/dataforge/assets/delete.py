"""Delete and restore media files and their related companions through :class:`Changes`."""

from __future__ import annotations

import os
from pathlib import Path

from dataforge.assets.changes import FileChange, current_changes
from dataforge.assets.companions import (
    media_group_paths,
    publish_leftover_paths,
    shared_stem_paths,
)
from dataforge.assets.stars import forget_star, restore_star, starred_at_text
from dataforge.platform.files.trash import delete_path, restore_from_trash


class MediaReappearedError(ValueError):
    """The media is back, so its related files belong to it again."""


def _publish_leftovers(media: Path) -> list[Path]:
    """A later sweep would move it back onto the name."""
    return publish_leftover_paths(media)


def _delete_each(
    paths: list[Path],
    *,
    change: FileChange,
) -> tuple[list[Path], list[dict[str, str]], list[Path]]:
    """``(deleted, retained, recycled)``; recycled is the part of deleted the trash took."""
    deleted: list[Path] = []
    retained: list[dict[str, str]] = []
    recycled: list[Path] = []
    for path in paths:
        try:
            if change.trash(path, trasher=delete_path):
                recycled.append(path)
            deleted.append(path)
        except OSError as exc:
            retained.append({"path": str(path), "message": str(exc)})
    return deleted, retained, recycled


def _owned_paths(media: Path) -> set[str]:
    """Not shared with a same-stem sibling; normcased."""
    owned = {os.path.normcase(path) for path in media_group_paths(media)[1:]}
    owned |= {os.path.normcase(path) for path in _publish_leftovers(media)}
    return owned - {os.path.normcase(path) for path in shared_stem_paths(media)}


def delete_media_with_sidecars(file_path: Path) -> dict[str, object]:
    # The candidate is found by pairing against the file itself.
    group = media_group_paths(file_path)
    with current_changes().begin(group, "delete", direction="delete") as change:
        media, *related = group
        shared = shared_stem_paths(file_path)

        try:
            media_recycled = bool(change.trash(media, trasher=delete_path))
        except OSError as exc:
            raise OSError(f"Failed to delete {file_path.name}: {exc}") from exc

        deleted, retained, recycled_related = _delete_each(
            [path for path in related if path not in shared] + _publish_leftovers(file_path),
            change=change,
        )
        starred_us = forget_star(file_path)

    # Media first, as `restore_media_with_sidecars` takes them; nothing to undo without it.
    recycled = [str(path) for path in (file_path, *recycled_related)] if media_recycled else []
    return {
        "path": str(file_path),
        "deleted": [file_path.name, *(path.name for path in deleted)],
        "retained": retained,
        "recycled": recycled,
        "starred_at": starred_at_text(starred_us) if media_recycled else None,
    }


def delete_leftovers(media: Path, paths: list[Path]) -> dict[str, object]:
    """Retry deleting leftovers still tied to ``media`` and not shared with a sibling."""
    group = media_group_paths(media)
    with current_changes().begin(group, "delete", direction="delete") as change:
        if media.exists():
            raise MediaReappearedError(f"{media.name} exists again, so its files belong to it")

        owned = _owned_paths(media)
        foreign = next((path for path in paths if os.path.normcase(path) not in owned), None)
        if foreign is not None:
            raise ValueError(f"{foreign.name} is not a file {media.name} left behind")

        deleted, retained, recycled = _delete_each(paths, change=change)

    return {
        "path": str(media),
        "deleted": [path.name for path in deleted],
        "retained": retained,
        "recycled": [str(path) for path in recycled],
    }


def restore_media_with_sidecars(
    media: Path, related: list[Path], starred_us: int | None = None
) -> dict[str, object]:
    """Undo a delete; restored files not tied to ``media`` go back to the bin."""
    restored: list[str] = []
    missing: list[str] = []
    failed: list[dict[str, str]] = []
    with current_changes().begin([media, *related], "restore", direction="replace") as change:
        change.plan_restore(media)
        if related:
            change.plan_restore(*related, owner_media=media)
        try:
            if not change.restore(media, commit_point=True, restorer=restore_from_trash):
                return {"restored": [], "missing": [str(media)], "failed": []}
        except OSError as exc:
            return {
                "restored": [],
                "missing": [],
                "failed": [{"path": str(media), "detail": str(exc)}],
            }
        restored.append(str(media))
        if starred_us is not None:
            restore_star(media, starred_us)

        for path in related:
            try:
                if not change.restore(path, owner_media=media, restorer=restore_from_trash):
                    missing.append(str(path))
                    continue
                if os.path.normcase(path) not in _owned_paths(media):
                    delete_path(path)
                    failed.append({"path": str(path), "detail": f"Not a file of {media.name}"})
                    continue
            except OSError as exc:
                failed.append({"path": str(path), "detail": str(exc)})
                continue
            restored.append(str(path))

    return {"restored": restored, "missing": missing, "failed": failed}
