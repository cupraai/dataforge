"""HTTP errors the client tells apart by ``code``."""

from __future__ import annotations

import math
from typing import Any

from fastapi import HTTPException, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from schemas import ApiErrorCode, ApiErrorResponse


class ApiError(HTTPException):
    def __init__(self, status_code: int, code: ApiErrorCode, detail: str) -> None:
        super().__init__(status_code=status_code, detail=detail)
        self.code: ApiErrorCode = code


class ConflictError(Exception):
    """A domain refusal the client can resolve; answered as a 409 with ``code``."""

    code: ApiErrorCode


def folder_not_found() -> ApiError:
    return ApiError(404, "folder_not_found", "Folder not found")


def _json_safe(value: Any) -> Any:
    if isinstance(value, float):
        return value if math.isfinite(value) else str(value)
    if isinstance(value, dict):
        return {key: _json_safe(item) for key, item in value.items()}
    if isinstance(value, list | tuple):
        return [_json_safe(item) for item in value]
    return value


async def validation_error_handler(_request: Request, exc: Exception) -> JSONResponse:
    """FastAPI's default 422 handler crashes when ``input`` echoes a non-finite float."""
    if not isinstance(exc, RequestValidationError):
        raise exc
    return JSONResponse(
        status_code=422,
        content={"detail": _json_safe(jsonable_encoder(exc.errors()))},
    )


async def api_error_handler(_request: Request, exc: Exception) -> JSONResponse:
    if not isinstance(exc, ApiError):
        raise exc
    body = ApiErrorResponse(detail=str(exc.detail), code=exc.code)
    return JSONResponse(status_code=exc.status_code, content=body.model_dump(), headers=exc.headers)


async def conflict_error_handler(_request: Request, exc: Exception) -> JSONResponse:
    if not isinstance(exc, ConflictError):
        raise exc
    body = ApiErrorResponse(detail=str(exc), code=exc.code)
    return JSONResponse(status_code=409, content=body.model_dump())
