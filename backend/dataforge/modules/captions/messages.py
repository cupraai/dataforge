"""Shared failure-message helpers for caption operations."""

from __future__ import annotations

from dataforge.platform.model_server.settings import get_openai_model
from dataforge.platform.settings import EffectiveSettings


def model_server_hint(subject: str, *, settings: EffectiveSettings | None = None) -> str:
    return (
        f"Check that the local model server is running and the {subject} "
        f'(id "{get_openai_model(settings)}") is loaded.'
    )
