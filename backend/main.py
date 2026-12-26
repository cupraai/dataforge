import asyncio
from contextlib import asynccontextmanager, suppress

from python_version import require_python

require_python()

from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware

# Before other modules read os.environ.
from env_file import load_env_file

load_env_file()

from api_errors import (
    ApiError,
    ConflictError,
    api_error_handler,
    conflict_error_handler,
    validation_error_handler,
)
from automation.jobs import job_manager
from comfy_preset_watch import run_comfy_preset_feed
from data_dir import data_dir
from db import init_db
from external_jobs_feed import run_external_jobs_feed
from folder_watch import run_folder_watch_feed
from history_retention import run_history_retention
from logging_config import LOG_DIR_NAME, configure_logging, write_logs_to
from request_guard import LocalRequestGuard, allowed_host_names
from routes import router
from server_settings import get_cors_origins
from static_site import mount_ui
from thumbnails import prune_thumbnail_cache

CORS_ORIGINS = get_cors_origins()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    configure_logging()
    write_logs_to(data_dir() / LOG_DIR_NAME)
    init_db()
    job_manager.initialize()

    prune = asyncio.create_task(asyncio.to_thread(prune_thumbnail_cache))
    external_jobs = asyncio.create_task(run_external_jobs_feed())
    folder_watch = asyncio.create_task(run_folder_watch_feed())
    preset_watch = asyncio.create_task(run_comfy_preset_feed())
    retention = asyncio.create_task(run_history_retention())

    try:
        yield
    finally:
        # Bounded: cancel does not interrupt the prune thread.
        tasks = (external_jobs, folder_watch, preset_watch, retention, prune)
        for task in tasks:
            task.cancel()
        with suppress(asyncio.TimeoutError):
            await asyncio.wait_for(
                asyncio.gather(*tasks, return_exceptions=True),
                timeout=1.0,
            )


app = FastAPI(title="DataForge API", lifespan=lifespan)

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
app.add_exception_handler(ApiError, api_error_handler)
app.add_exception_handler(ConflictError, conflict_error_handler)
app.include_router(router)

# After the router: the mount answers "/" and below.
mount_ui(app)
