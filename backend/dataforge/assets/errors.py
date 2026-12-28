from __future__ import annotations

from dataforge.platform.errors import NotFoundError


class FolderNotFoundError(NotFoundError):
    """The requested folder does not exist."""

    code = "folder_not_found"


def folder_not_found() -> FolderNotFoundError:
    return FolderNotFoundError("Folder not found")
