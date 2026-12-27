from __future__ import annotations

from dataforge.platform.wire import ApiErrorCode


class ConflictError(Exception):
    """A domain refusal the client can resolve; answered as a 409 with ``code``."""

    code: ApiErrorCode
