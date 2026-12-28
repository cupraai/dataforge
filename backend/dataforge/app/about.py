"""Facts about this installation, for the Settings dialog and bug reports."""

from __future__ import annotations

import platform
import tomllib
from functools import cache

from dataforge.app.wire import AboutResponse
from dataforge.assets.media_cache import get_thumbnail_cache_dir
from dataforge.modules.editing.operations.watermark import watermark_image_path
from dataforge.platform.comfy.settings import get_comfy_workflows_dir
from dataforge.platform.data_dir import BACKEND_ROOT
from dataforge.platform.db import Database
from dataforge.platform.env_file import loaded_env_file
from dataforge.platform.ffmpeg.binary import locate_ffmpeg

PYPROJECT = BACKEND_ROOT / "pyproject.toml"


@cache
def app_version() -> str:
    with PYPROJECT.open("rb") as handle:
        return str(tomllib.load(handle)["project"]["version"])


def describe_installation(*, db: Database) -> AboutResponse:
    ffmpeg = locate_ffmpeg()
    env_file = loaded_env_file()
    return AboutResponse(
        version=app_version(),
        python_version=platform.python_version(),
        platform=platform.platform(terse=True),
        ffmpeg_path=ffmpeg[0] if ffmpeg else None,
        ffmpeg_source=ffmpeg[1] if ffmpeg else None,
        env_file=str(env_file) if env_file else None,
        database_path=str(db.db_path()),
        thumbnail_cache_dir=str(get_thumbnail_cache_dir()),
        workflows_dir=str(get_comfy_workflows_dir()),
        watermark_image_path=str(watermark_image_path()),
    )
