"""Shared failure-message helpers for caption operations."""

from __future__ import annotations


def model_server_hint(subject: str, *, model: str | None = None) -> str:
    if model:
        return (
            f"Check that the local model server is running and the {subject} "
            f'(id "{model}") is loaded.'
        )
    return f"Check that the local model server is running and the {subject} is loaded."
