from contextlib import asynccontextmanager

from python_version import require_python

require_python()

from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware

# Before other modules read os.environ.
from dataforge.platform.env_file import load_env_file

load_env_file()

from dataforge.app.api.router import router
from dataforge.app.context import install_default_context
from dataforge.app.errors import domain_error_handler, validation_error_handler
from dataforge.app.request_guard import LocalRequestGuard, allowed_host_names
from dataforge.app.server_settings import get_cors_origins
from dataforge.app.static_site import mount_ui
from dataforge.platform.errors import DomainError

CORS_ORIGINS = get_cors_origins()


@asynccontextmanager
async def lifespan(app_instance: FastAPI):
    context = app_instance.state.context
    await context.startup()
    try:
        yield
    finally:
        await context.shutdown()


app = FastAPI(title="DataForge API", lifespan=lifespan)
app.state.context = install_default_context()

app.add_middleware(
    CORSMiddleware,
    allow_origins=list(CORS_ORIGINS),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
# Added last, so it runs first: forged requests are refused before CORS.
app.add_middleware(
    LocalRequestGuard, allowed_origins=CORS_ORIGINS, allowed_hosts=allowed_host_names()
)

app.add_exception_handler(RequestValidationError, validation_error_handler)
app.add_exception_handler(DomainError, domain_error_handler)
app.include_router(router)

# After the router: the mount answers "/" and below.
mount_ui(app)
