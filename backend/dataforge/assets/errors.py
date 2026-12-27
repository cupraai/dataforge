from __future__ import annotations

from fastapi import HTTPException

from dataforge.platform.wire import ApiErrorCode


class ApiError(HTTPException):
    def __init__(self, status_code: int, code: ApiErrorCode, detail: str) -> None:
        super().__init__(status_code=status_code, detail=detail)
        self.code: ApiErrorCode = code


def folder_not_found() -> ApiError:
    return ApiError(404, "folder_not_found", "Folder not found")
