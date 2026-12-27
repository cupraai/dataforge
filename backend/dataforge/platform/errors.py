"""Domain errors carrying a category and optional machine-readable ``code``."""

from __future__ import annotations

from typing import Literal

from dataforge.platform.wire import ApiErrorCode

#: Domain error categories mapped to HTTP status codes in ``dataforge.app.errors``.
type DomainErrorKind = Literal[
    "invalid",
    "not_found",
    "conflict",
    "unprocessable",
    "locked",
    "unavailable",
    "internal",
]


class DomainError(Exception):
    """A domain failure mapped to an HTTP response by ``dataforge.app.errors``."""

    kind: DomainErrorKind = "internal"
    code: ApiErrorCode | None = None

    def __init__(
        self,
        detail: str,
        *,
        kind: DomainErrorKind | None = None,
        code: ApiErrorCode | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(detail)
        self.detail = detail
        if kind is not None:
            self.kind = kind
        if code is not None:
            self.code = code
        self.headers = headers


class InvalidInputError(DomainError):
    """The caller supplied an invalid path, name, or parameter."""

    kind: DomainErrorKind = "invalid"


class NotFoundError(DomainError):
    """A requested resource does not exist."""

    kind: DomainErrorKind = "not_found"


class ConflictError(DomainError):
    """A domain conflict; subclasses set ``code`` when the client branches on it."""

    kind: DomainErrorKind = "conflict"


class UnavailableError(DomainError):
    """A resource or dependency is temporarily unreachable."""

    kind: DomainErrorKind = "unavailable"


class StorageError(DomainError):
    """An unexpected filesystem or storage failure."""

    kind: DomainErrorKind = "internal"
