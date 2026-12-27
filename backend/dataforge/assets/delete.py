"""Delete a media file and its related files; leftovers are reported, not fatal."""

from __future__ import annotations

import os
from pathlib import Path

from dataforge.assets.claims import claim
from dataforge.assets.companions import media_group_paths, shared_stem_paths
from dataforge.assets.constants import COMFY_STALE_SUFFIX, EDIT_STALE_SUFFIX
from dataforge.assets.stars import forget_star, restore_star, starred_at_text
from dataforge.platform.files.trash import delete_path, restore_from_trash


class MediaReappearedError(ValueError):
    """The media is back, so its related files belong to it again."""


def _publish_leftovers(media: Path) -> list[Path]:
    """A later sweep would move it back onto the name."""
    stale = (
        media.with_name(f"{media.name}{suffix}")
        for suffix in (EDIT_STALE_SUFFIX, COMFY_STALE_SUFFIX)
    )
    return [path for path in stale if path.is_file()]


def _delete_each(
    paths: list[Path],
) -> tuple[list[Path], list[dict[str, str]], list[Path]]:
    """``(deleted, retained, recycled)``; recycled is the part of deleted the trash took."""
    deleted: list[Path] = []
    retained: list[dict[str, str]] = []
    recycled: list[Path] = []
    for path in paths:
        try:
            if delete_path(path):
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
    with claim(group, "delete"):
        media, *related = group
        shared = shared_stem_paths(file_path)

        try:
            media_recycled = delete_path(media)
        except OSError as exc:
            raise OSError(f"Failed to delete {file_path.name}: {exc}") from exc

        deleted, retained, recycled_related = _delete_each(
            [path for path in related if path not in shared] + _publish_leftovers(file_path)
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
    with claim(group, "delete"):
        if media.exists():
            raise MediaReappearedError(f"{media.name} exists again, so its files belong to it")

        owned = _owned_paths(media)
        foreign = next((path for path in paths if os.path.normcase(path) not in owned), None)
        if foreign is not None:
            raise ValueError(f"{foreign.name} is not a file {media.name} left behind")

        deleted, retained, recycled = _delete_each(paths)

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
    with claim([media, *related], "restore"):
        try:
            if not restore_from_trash(media):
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
                if not restore_from_trash(path):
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
