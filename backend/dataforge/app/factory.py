"""FastAPI application factory wired to an explicit :class:`AppContext`."""

from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware

from dataforge.app.api.router import router
from dataforge.app.context import AppContext, create_context
from dataforge.app.errors import domain_error_handler, validation_error_handler
from dataforge.app.request_guard import LocalRequestGuard, allowed_host_names
from dataforge.app.server_settings import get_cors_origins
from dataforge.app.static_site import mount_ui
from dataforge.platform.errors import DomainError


def create_app(context: AppContext | None = None) -> FastAPI:
    """Build a FastAPI app backed by ``context`` (or a fresh ``create_context()``)."""
    cors_origins = get_cors_origins()
    resolved = context if context is not None else create_context()

    @asynccontextmanager
    async def lifespan(app_instance: FastAPI):
        active: AppContext = app_instance.state.context
        await active.startup()
        try:
            yield
        finally:
            await active.shutdown()

    app = FastAPI(title="DataForge API", lifespan=lifespan)
    app.state.context = resolved

    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(cors_origins),
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    # Added last, so it runs first: forged requests are refused before CORS.
    app.add_middleware(
        LocalRequestGuard, allowed_origins=cors_origins, allowed_hosts=allowed_host_names()
    )

    app.add_exception_handler(RequestValidationError, validation_error_handler)
    app.add_exception_handler(DomainError, domain_error_handler)
    app.include_router(router)

    # After the router: the mount answers "/" and below.
    mount_ui(app)
    return app
