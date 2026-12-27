"""Serve media with ``FILE_SHARE_DELETE``."""

from __future__ import annotations

import os
import stat
import sys
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from typing import BinaryIO

import anyio
import anyio.to_thread
from starlette.responses import FileResponse
from starlette.types import Receive, Scope, Send

if sys.platform == "win32":
    import ctypes
    import msvcrt
    from ctypes import wintypes

    _GENERIC_READ = 0x80000000
    _FILE_SHARE_READ = 0x00000001
    _FILE_SHARE_WRITE = 0x00000002
    _FILE_SHARE_DELETE = 0x00000004
    _OPEN_EXISTING = 3
    _FILE_FLAG_SEQUENTIAL_SCAN = 0x08000000
    _INVALID_HANDLE_VALUE = wintypes.HANDLE(-1).value

    _kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    _kernel32.CreateFileW.argtypes = [
        wintypes.LPCWSTR,
        wintypes.DWORD,
        wintypes.DWORD,
        wintypes.LPVOID,
        wintypes.DWORD,
        wintypes.DWORD,
        wintypes.HANDLE,
    ]
    _kernel32.CreateFileW.restype = wintypes.HANDLE
    _kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    _kernel32.CloseHandle.restype = wintypes.BOOL


def open_shared_read(path: str | os.PathLike[str]) -> BinaryIO:
    """Open without blocking delete/rename on Windows."""
    if sys.platform != "win32":
        return open(path, "rb")

    handle = _kernel32.CreateFileW(
        os.fspath(path),
        _GENERIC_READ,
        _FILE_SHARE_READ | _FILE_SHARE_WRITE | _FILE_SHARE_DELETE,
        None,
        _OPEN_EXISTING,
        _FILE_FLAG_SEQUENTIAL_SCAN,
        None,
    )
    if handle == _INVALID_HANDLE_VALUE:
        # So a vanished file still raises FileNotFoundError.
        raise ctypes.WinError(ctypes.get_last_error())

    try:
        fd = msvcrt.open_osfhandle(int(handle), os.O_RDONLY)
    except OSError:
        # open_osfhandle did not take ownership.
        _kernel32.CloseHandle(handle)
        raise

    try:
        return os.fdopen(fd, "rb")
    except OSError:
        # Closing the fd closes the handle.
        os.close(fd)
        raise


def _open_shared_regular_file(path: str | os.PathLike[str]) -> tuple[BinaryIO, os.stat_result]:
    try:
        file = open_shared_read(path)
    except FileNotFoundError:
        raise RuntimeError(f"File at path {path} does not exist.") from None
    except IsADirectoryError:
        raise RuntimeError(f"File at path {path} is not a file.") from None
    except PermissionError:
        # Windows CreateFileW raises PermissionError when asked to open a directory.
        if os.path.isdir(path):
            raise RuntimeError(f"File at path {path} is not a file.") from None
        raise
    try:
        stat_result = os.fstat(file.fileno())
        if not stat.S_ISREG(stat_result.st_mode):
            raise RuntimeError(f"File at path {path} is not a file.")
    except BaseException:
        file.close()
        raise
    return file, stat_result


async def _watch_disconnect(receive: Receive, cancel_scope: anyio.CancelScope) -> None:
    while True:
        message = await receive()
        if message["type"] == "http.disconnect":
            cancel_scope.cancel()
            return


class MediaFileResponse(FileResponse):
    """Releases Windows delete-locks and stops on disconnect."""

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        extensions = scope.get("extensions")
        if extensions and "http.response.pathsend" in extensions:
            # Drop pathsend so Starlette streams through _open_file with FILE_SHARE_DELETE.
            scope = {
                **scope,
                "extensions": {
                    key: value
                    for key, value in extensions.items()
                    if key != "http.response.pathsend"
                },
            }
        try:
            async with anyio.create_task_group() as task_group:
                task_group.start_soon(_watch_disconnect, receive, task_group.cancel_scope)
                try:
                    await super().__call__(scope, receive, send)
                finally:
                    task_group.cancel_scope.cancel()
        except BaseExceptionGroup as group:
            # Callers still see Starlette's RuntimeError for a vanished file.
            if len(group.exceptions) == 1:
                raise group.exceptions[0] from None
            raise

    @asynccontextmanager
    async def _open_file(self) -> AsyncGenerator[tuple[anyio.AsyncFile[bytes], os.stat_result]]:
        raw, stat_result = await anyio.to_thread.run_sync(_open_shared_regular_file, self.path)
        file = anyio.wrap_file(raw)
        try:
            yield file, stat_result
        finally:
            # Closing must finish even when the transfer is cancelled.
            with anyio.CancelScope(shield=True):
                await file.aclose()
