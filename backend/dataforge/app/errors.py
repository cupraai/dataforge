"""HTTP mapping for domain and validation errors."""

from __future__ import annotations

import math
from typing import Any

from fastapi import Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from dataforge.platform.errors import DomainError, DomainErrorKind
from dataforge.platform.wire import ApiErrorResponse

_KIND_TO_STATUS: dict[DomainErrorKind, int] = {
    "invalid": 400,
    "not_found": 404,
    "conflict": 409,
    "unprocessable": 422,
    "locked": 423,
    "unavailable": 503,
    "internal": 500,
}


def status_code_for_domain_error(exc: DomainError) -> int:
    return _KIND_TO_STATUS[exc.kind]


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


async def domain_error_handler(_request: Request, exc: Exception) -> JSONResponse:
    if not isinstance(exc, DomainError):
        raise exc
    status_code = status_code_for_domain_error(exc)
    if exc.code is not None:
        content: dict[str, Any] = ApiErrorResponse(detail=exc.detail, code=exc.code).model_dump()
    else:
        content = {"detail": exc.detail}
    return JSONResponse(status_code=status_code, content=content, headers=exc.headers)
