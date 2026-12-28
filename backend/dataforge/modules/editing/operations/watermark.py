"""Burn a text and/or PNG watermark into copies; originals stay untouched."""

from __future__ import annotations

import io
import math
import os
import re
import tempfile
import threading
from collections.abc import Iterator
from dataclasses import dataclass, replace
from pathlib import Path
from typing import BinaryIO, Literal, get_args

from PIL import Image, ImageDraw, ImageFont, UnidentifiedImageError

from dataforge.assets.changes import Changes, current_changes
from dataforge.assets.constants import (
    GIF_EXTENSION,
    VIDEO_EXTENSIONS,
    WATERMARK_DIR_NAME,
    WEBP_EXTENSION,
)
from dataforge.engine.operation import (
    FolderFile,
    Operation,
    PlanContext,
    PlanOutcome,
    RunContext,
    RunResult,
    RunStats,
    Scope,
    SettingsMemory,
    Verdict,
    build_plan,
)
from dataforge.engine.outcome import NO_WARNING_OUTCOME_RULES, finished_cleanly, warning_message
from dataforge.engine.runner import FileOutcome, ProgressCallback, run_media_job
from dataforge.engine.scope import filter_media_list, list_folder_media, require_folder
from dataforge.engine.wire import OperationPlan
from dataforge.modules.editing.constants import (
    WATERMARK_EXTENSIONS,
    WATERMARK_IMAGE_SCALES,
    WATERMARK_MARGIN_SCALE,
    WATERMARK_TEXT_SCALES,
)
from dataforge.modules.editing.messages import ffmpeg_job_error_message
from dataforge.modules.editing.operation_settings import SETTINGS_STORES
from dataforge.modules.editing.operations.strip_metadata import (
    copy_webp_metadata,
    iter_webp_chunks,
    strip_file_metadata,
)
from dataforge.modules.editing.wire import WatermarkImageInfo, WatermarkJobSettings
from dataforge.platform.db import get_db_path
from dataforge.platform.ffmpeg.binary import ffmpeg_path, require_ffmpeg
from dataforge.platform.ffmpeg.run import (
    FFMPEG_QUIET_ARGS,
    FfmpegCancelled,
    ShouldCancel,
    run_ffmpeg,
)
from dataforge.platform.files.publish import publish_replacing, unlink_quietly
from dataforge.platform.fonts import resolve_watermark_font
from dataforge.platform.imaging.io import (
    ImageReadError,
    is_animated_webp,
    load_image_for_edit,
    save_image_preserving_format,
)
from dataforge.platform.imaging.metadata import read_image_metadata

WatermarkSizeName = Literal["small", "medium", "large"]
WatermarkOpacity = Literal[25, 50, 75, 100]
WatermarkSpot = Literal[
    "top_left",
    "top_center",
    "top_right",
    "center_left",
    "center",
    "center_right",
    "bottom_left",
    "bottom_center",
    "bottom_right",
]
#: ``tiled`` repeats the mark over the whole frame, each row shifted along from the one above.
WatermarkPosition = WatermarkSpot | Literal["tiled"]


@dataclass(frozen=True)
class WatermarkSize:
    """``stroke_px`` is pixels: ffmpeg ``borderw`` rejects ``h``."""

    font_scale: float
    stroke_px: int


WATERMARK_SIZES: dict[str, WatermarkSize] = {
    name: WatermarkSize(font_scale=scale, stroke_px=stroke_px)
    for stroke_px, (name, scale) in enumerate(WATERMARK_TEXT_SCALES.items(), start=1)
}
WATERMARK_OPACITIES: tuple[int, ...] = (25, 50, 75, 100)
WATERMARK_POSITIONS: tuple[WatermarkPosition, ...] = (*get_args(WatermarkSpot), "tiled")

DEFAULT_WATERMARK_SIZE: WatermarkSizeName = "medium"
DEFAULT_WATERMARK_OPACITY: WatermarkOpacity = 50
DEFAULT_WATERMARK_POSITION: WatermarkPosition = "bottom_right"
DEFAULT_WATERMARK_IMAGE_SIZE: WatermarkSizeName = "medium"
DEFAULT_WATERMARK_IMAGE_OPACITY: WatermarkOpacity = 100
DEFAULT_WATERMARK_IMAGE_POSITION: WatermarkPosition = "top_right"

WATERMARK_MIN_FONT_PX = 12
WATERMARK_MIN_MARGIN_PX = 8
WATERMARK_IMAGE_MIN_PX = 16
#: Tiled PNGs: the gap between repeats, of the fitted box, so density holds at every size.
WATERMARK_IMAGE_TILE_GAP_SCALE = 0.5
#: Tiled text: the gap between repeats, of the font size; a long text's width would space it out.
WATERMARK_TEXT_TILE_GAP_SCALE = 3
#: Tiled marks: each row starts this far along a repeat's step from the row above.
WATERMARK_TILE_ROW_SHIFT = 1 / 3
# White at half opacity vanishes over a bright sky.
WATERMARK_STROKE_ALPHA_FACTOR = 0.7

MAX_WATERMARK_TEXT_LENGTH = 120
_CONTROL_CHARACTERS = re.compile(r"[\x00-\x1f\x7f]")

WATERMARK_IMAGE_FILE_NAME = "watermark.png"
WATERMARK_TEXT_FILE_NAME = "watermark.txt"
MAX_WATERMARK_IMAGE_BYTES = 20 * 1024 * 1024
MAX_WATERMARK_IMAGE_PIXELS = 40_000_000

WATERMARK_TEMP_MARKER = ".watermark-tmp"
WATERMARK_STALE_MARKER = ".watermark-stale"
_watermark_image_lock = threading.Lock()

#: libwebp's 0-100 scale for a lossy source; a batch job over copies can afford a high one.
WATERMARK_WEBP_QUALITY = 90


FONT_MISSING_MESSAGE = (
    "No usable system font was found for the watermark text. "
    "Install a TrueType font such as Arial or DejaVu Sans and try again."
)
FFMPEG_MISSING_MESSAGE = (
    "ffmpeg is required to add a watermark to videos, GIFs and animated WebP files"
)
NO_MARK_MESSAGE = "Turn on the text or the PNG watermark"
IMAGE_MISSING_MESSAGE = "Choose a PNG watermark first"
IMAGE_UNREADABLE_MESSAGE = "The stored PNG watermark cannot be read. Choose it again."
#: Names the PNG's settings in validation errors.
PNG_SUBJECT = "PNG watermark"


@dataclass(frozen=True)
class TextMark:
    text: str
    font_path: Path
    size: WatermarkSize
    alpha: float
    position: WatermarkPosition
    #: UTF-8 text file for ffmpeg ``drawtext=textfile=...``, avoiding filtergraph escaping.
    text_file: Path | None = None


@dataclass(frozen=True)
class ImageMark:
    """In memory for Pillow and on disk for ffmpeg."""

    image: Image.Image
    path: Path
    scale: float
    position: WatermarkPosition


@dataclass(frozen=True)
class FrameLayer:
    """Every mark drawn by Pillow on a PNG the frame's size: how tiled marks reach ffmpeg."""

    path: Path


def list_watermark_files(folder: Path) -> list[Path]:
    return list_folder_media(folder, WATERMARK_EXTENSIONS, order="mtime")


def watermark_image_path() -> Path:
    """Kept beside the database so it survives restarts."""
    return get_db_path().parent / WATERMARK_IMAGE_FILE_NAME


def read_watermark_image_info() -> WatermarkImageInfo:
    path = watermark_image_path()
    try:
        revision = path.stat().st_mtime_ns // 1000
        with Image.open(path) as opened:
            width, height = opened.size
    except OSError, Image.DecompressionBombError:
        return WatermarkImageInfo(available=False)
    return WatermarkImageInfo(available=True, width=width, height=height, revision=revision)


def save_watermark_image(stream: BinaryIO) -> WatermarkImageInfo:
    """Raises ``ValueError`` for anything but a decodable PNG within limits."""
    data = stream.read(MAX_WATERMARK_IMAGE_BYTES + 1)
    if len(data) > MAX_WATERMARK_IMAGE_BYTES:
        limit_mb = MAX_WATERMARK_IMAGE_BYTES // (1024 * 1024)
        raise ValueError(f"The PNG watermark cannot be larger than {limit_mb} MB")

    try:
        with Image.open(io.BytesIO(data)) as opened:
            image_format = opened.format
            pixels = opened.width * opened.height
            if image_format == "PNG" and pixels <= MAX_WATERMARK_IMAGE_PIXELS:
                # A full decode, so a truncated file is refused now rather than mid-job.
                opened.load()
    except (OSError, Image.DecompressionBombError) as exc:
        raise ValueError("The file is not a readable PNG") from exc
    if image_format != "PNG":
        raise ValueError("The watermark must be a PNG file")
    if pixels > MAX_WATERMARK_IMAGE_PIXELS:
        limit_mp = MAX_WATERMARK_IMAGE_PIXELS // 1_000_000
        raise ValueError(f"The PNG watermark cannot be larger than {limit_mp} megapixels")

    with _watermark_image_lock:
        target = watermark_image_path()
        target.parent.mkdir(parents=True, exist_ok=True)
        descriptor, temp_name = tempfile.mkstemp(
            dir=target.parent, prefix="watermark-", suffix=f"{WATERMARK_TEMP_MARKER}.png"
        )
        os.close(descriptor)
        temp = Path(temp_name)
        try:
            temp.write_bytes(data)
            # Windows refuses a plain replace while a job reads the old file.
            publish_replacing(temp, target, _stale_path(target))
        finally:
            unlink_quietly(temp)
        return read_watermark_image_info()


def normalize_watermark_text(text: str) -> str:
    """Control characters are refused: drawtext and Pillow measure line breaks differently."""
    trimmed = (text or "").strip()
    if not trimmed:
        raise ValueError("Watermark text cannot be empty")
    if _CONTROL_CHARACTERS.search(trimmed):
        raise ValueError("Watermark text cannot contain line breaks or control characters")
    if len(trimmed) > MAX_WATERMARK_TEXT_LENGTH:
        raise ValueError(
            f"Watermark text cannot be longer than {MAX_WATERMARK_TEXT_LENGTH} characters"
        )
    return trimmed


def resolve_watermark_size(size: str) -> WatermarkSize:
    resolved = WATERMARK_SIZES.get(size)
    if resolved is None:
        raise ValueError(f"Watermark size must be one of: {', '.join(WATERMARK_SIZES)}")
    return resolved


def resolve_watermark_alpha(opacity: int, *, subject: str = "Watermark") -> float:
    if opacity not in WATERMARK_OPACITIES:
        options = ", ".join(str(value) for value in WATERMARK_OPACITIES)
        raise ValueError(f"{subject} opacity must be one of: {options}")
    return opacity / 100


def resolve_watermark_position(position: str, *, subject: str = "Watermark") -> WatermarkPosition:
    for option in WATERMARK_POSITIONS:
        if position == option:
            return option
    raise ValueError(f"{subject} position must be one of: {', '.join(WATERMARK_POSITIONS)}")


def resolve_watermark_image_scale(size: str) -> float:
    resolved = WATERMARK_IMAGE_SCALES.get(size)
    if resolved is None:
        raise ValueError(f"PNG watermark size must be one of: {', '.join(WATERMARK_IMAGE_SCALES)}")
    return resolved


def _pillow_anchor_and_xy(
    width: int, height: int, margin: int, position: WatermarkSpot
) -> tuple[str, tuple[int, int]]:
    x_side = _side(position, "x")
    y_side = _side(position, "y")
    x_anchor = {"start": "l", "middle": "m", "end": "r"}[x_side]
    y_anchor = {"start": "t", "middle": "m", "end": "d"}[y_side]
    x = {"start": margin, "middle": width // 2, "end": width - margin}[x_side]
    y = {"start": margin, "middle": height // 2, "end": height - margin}[y_side]
    return x_anchor + y_anchor, (x, y)


def _side(position: WatermarkSpot, axis: Literal["x", "y"]) -> Literal["start", "middle", "end"]:
    """A position names its row, then its column; a side it leaves out is centred."""
    start, end = ("left", "right") if axis == "x" else ("top", "bottom")
    if start in position:
        return "start"
    return "end" if end in position else "middle"


def _place(
    position: WatermarkSpot, axis: Literal["x", "y"], frame: str, mark: str, margin: str
) -> str:
    """The ffmpeg expression that sets ``mark`` along one axis of ``frame``."""
    side = _side(position, axis)
    if side == "middle":
        return f"{axis}=({frame}-{mark})/2"
    return f"{axis}={margin}" if side == "start" else f"{axis}={frame}-{mark}-({margin})"


def _drawtext_xy(margin: str, position: WatermarkSpot) -> tuple[str, str]:
    return _place(position, "x", "w", "tw", margin), _place(position, "y", "h", "th", margin)


def _image_mark_xy(
    frame: tuple[int, int], mark: tuple[int, int], margin: int, position: WatermarkSpot
) -> tuple[int, int]:
    def along(axis: Literal["x", "y"], length: int, size: int) -> int:
        side = _side(position, axis)
        if side == "middle":
            return (length - size) // 2
        return margin if side == "start" else length - size - margin

    return along("x", frame[0], mark[0]), along("y", frame[1], mark[1])


def _tile_origins(
    frame: tuple[int, int], mark: tuple[int, int], gap: int
) -> Iterator[tuple[int, int]]:
    """Row 0 centres a mark on the frame; repeats run past every edge, so none is left bare."""
    (width, height), (mark_width, mark_height) = frame, mark
    step_x, step_y = mark_width + gap, mark_height + gap
    shift = round(step_x * WATERMARK_TILE_ROW_SHIFT)
    centre_x, centre_y = (width - mark_width) // 2, (height - mark_height) // 2

    # The first row and column that still show a pixel.
    row = -((centre_y + mark_height - 1) // step_y)
    while (y := centre_y + row * step_y) < height:
        start = centre_x + row * shift
        x = start - (start + mark_width - 1) // step_x * step_x
        while x < width:
            yield x, y
            x += step_x
        row += 1


def _spot(position: WatermarkPosition) -> WatermarkSpot:
    """ffmpeg only places marks at a spot; tiled ones reach it drawn on a ``FrameLayer``."""
    if position == "tiled":
        raise ValueError("A tiled mark must be drawn on a frame layer first")
    return position


def _overlay_xy(margin: str, position: WatermarkSpot) -> tuple[str, str]:
    """``W``/``H`` are the frame, ``w``/``h`` the PNG."""
    return _place(position, "x", "W", "w", margin), _place(position, "y", "H", "h", margin)


def validate_watermark_folder(
    folder: Path,
    *,
    text_enabled: bool = True,
    text: str = "",
    size: str = DEFAULT_WATERMARK_SIZE,
    opacity: int = DEFAULT_WATERMARK_OPACITY,
    position: str = DEFAULT_WATERMARK_POSITION,
    image_enabled: bool = False,
    image_size: str = DEFAULT_WATERMARK_IMAGE_SIZE,
    image_opacity: int = DEFAULT_WATERMARK_IMAGE_OPACITY,
    image_position: str = DEFAULT_WATERMARK_IMAGE_POSITION,
    selected_paths: list[Path] | None = None,
) -> None:
    require_folder(folder)

    if folder.name == WATERMARK_DIR_NAME:
        raise ValueError(
            f'Cannot add a watermark inside the "{WATERMARK_DIR_NAME}" folder. '
            "Open the parent folder and run the job there."
        )

    if not text_enabled and not image_enabled:
        raise ValueError(NO_MARK_MESSAGE)
    if text_enabled:
        normalize_watermark_text(text)
        resolve_watermark_size(size)
        resolve_watermark_alpha(opacity)
        resolve_watermark_position(position)
    if image_enabled:
        resolve_watermark_image_scale(image_size)
        resolve_watermark_alpha(image_opacity, subject=PNG_SUBJECT)
        resolve_watermark_position(image_position, subject=PNG_SUBJECT)
        if not watermark_image_path().is_file():
            raise ValueError(IMAGE_MISSING_MESSAGE)

    if not filter_media_list(list_watermark_files(folder), selected_paths):
        raise ValueError("No JPG, PNG, WebP, BMP, GIF, MP4, MOV or M4V files found in folder")

    output_dir = folder / WATERMARK_DIR_NAME
    if output_dir.is_symlink():
        raise ValueError(
            f'Cannot create the "{WATERMARK_DIR_NAME}" folder: a symbolic link with that name '
            "already exists."
        )
    if output_dir.exists() and not output_dir.is_dir():
        raise ValueError(
            f'Cannot create the "{WATERMARK_DIR_NAME}" folder: a file with that name already exists.'
        )

    if text_enabled and resolve_watermark_font() is None:
        raise ValueError(FONT_MISSING_MESSAGE)


def load_watermark_image(alpha: float) -> Image.Image:
    """``alpha`` folded into its own transparency."""
    try:
        with Image.open(watermark_image_path()) as opened:
            mark = opened.convert("RGBA")
    except (OSError, Image.DecompressionBombError) as exc:
        raise ValueError(IMAGE_UNREADABLE_MESSAGE) from exc
    if alpha < 1:
        mark.putalpha(mark.getchannel("A").point(lambda value: round(value * alpha)))
    return mark


def _margin_px(height: int) -> int:
    return max(WATERMARK_MIN_MARGIN_PX, round(height * WATERMARK_MARGIN_SCALE))


def _image_mark_box(frame: tuple[int, int], scale: float) -> int:
    return max(WATERMARK_IMAGE_MIN_PX, round(min(frame) * scale))


def _fit_image_mark(base_size: tuple[int, int], mark: ImageMark) -> Image.Image:
    box = _image_mark_box(base_size, mark.scale)
    ratio = min(box / mark.image.width, box / mark.image.height)
    fitted = (
        max(1, round(mark.image.width * ratio)),
        max(1, round(mark.image.height * ratio)),
    )
    return mark.image.resize(fitted, Image.Resampling.LANCZOS)


def render_image_layer(frame: tuple[int, int], mark: ImageMark) -> Image.Image:
    """The PNG on a transparent layer the frame's size, once or tiled across it."""
    fitted = _fit_image_mark(frame, mark)
    if mark.position == "tiled":
        gap = round(_image_mark_box(frame, mark.scale) * WATERMARK_IMAGE_TILE_GAP_SCALE)
        origins = list(_tile_origins(frame, fitted.size, gap))
    else:
        origins = [_image_mark_xy(frame, fitted.size, _margin_px(frame[1]), mark.position)]

    layer = Image.new("RGBA", frame, (0, 0, 0, 0))
    for origin in origins:
        layer.paste(fitted, origin)
    return layer


def render_text_layer(frame: tuple[int, int], mark: TextMark) -> Image.Image:
    """The text on a transparent layer the frame's size, once or tiled across it."""
    width, height = frame
    font = ImageFont.truetype(
        str(mark.font_path), max(WATERMARK_MIN_FONT_PX, round(height * mark.size.font_scale))
    )
    text_alpha = round(255 * mark.alpha)

    def draw(target: Image.Image, xy: tuple[int, int], anchor: str) -> None:
        ImageDraw.Draw(target).text(
            xy,
            mark.text,
            font=font,
            anchor=anchor,
            fill=(255, 255, 255, text_alpha),
            stroke_width=mark.size.stroke_px,
            stroke_fill=(0, 0, 0, round(text_alpha * WATERMARK_STROKE_ALPHA_FACTOR)),
        )

    # Direct fill replaces alpha on RGBA; compositing blends.
    layer = Image.new("RGBA", frame, (255, 255, 255, 0))
    if mark.position != "tiled":
        anchor, xy = _pillow_anchor_and_xy(width, height, _margin_px(height), mark.position)
        draw(layer, xy, anchor)
        return layer

    box = ImageDraw.Draw(layer).textbbox(
        (0, 0), mark.text, font=font, stroke_width=mark.size.stroke_px
    )
    # Rounded outward, so a fractional edge still fits on the tile.
    left, top = math.floor(box[0]), math.floor(box[1])
    right, bottom = math.ceil(box[2]), math.ceil(box[3])
    tile = Image.new("RGBA", (right - left, bottom - top), (255, 255, 255, 0))
    draw(tile, (-left, -top), "la")
    for origin in _tile_origins(frame, tile.size, round(font.size * WATERMARK_TEXT_TILE_GAP_SCALE)):
        layer.paste(tile, origin)
    return layer


def _composite_watermark(
    base: Image.Image, *, text: TextMark | None, image: ImageMark | None
) -> Image.Image:
    merged = base
    # The PNG first, so the text stays legible; ffmpeg draws in this order too.
    if image is not None:
        merged = Image.alpha_composite(merged, render_image_layer(base.size, image))
    if text is not None:
        merged = Image.alpha_composite(merged, render_text_layer(base.size, text))
    return merged


def watermark_image(
    source: Path, destination: Path, *, text: TextMark | None, image: ImageMark | None
) -> None:
    base, source_mode = load_image_for_edit(source)
    merged = _composite_watermark(base, text=text, image=image)
    save_image_preserving_format(
        merged,
        destination,
        suffix=destination.suffix,
        source_mode=source_mode,
        metadata=read_image_metadata(source),
    )


def escape_drawtext_path(path: Path) -> str:
    # Single-quoted at the filtergraph level, then option-parsed by drawtext.
    return str(path).replace("\\", "/").replace(":", "\\:").replace("'", "'\\\\\\''")


def _scaled_expression(minimum: int, scale: float, length: str = "h") -> str:
    """Escape the comma or it ends the filter."""
    return f"max({minimum}\\,{length}*{scale})"


def build_drawtext_filter(mark: TextMark) -> str:
    """Every frame, hence no ``enable`` expression."""
    if mark.text_file is None:
        raise ValueError("drawtext requires a prepared text file")
    margin = _scaled_expression(WATERMARK_MIN_MARGIN_PX, WATERMARK_MARGIN_SCALE)
    stroke_alpha = mark.alpha * WATERMARK_STROKE_ALPHA_FACTOR
    x_expr, y_expr = _drawtext_xy(margin, _spot(mark.position))
    return (
        "drawtext="
        f"fontfile='{escape_drawtext_path(mark.font_path)}'"
        f":textfile='{escape_drawtext_path(mark.text_file)}'"
        # Otherwise '%' reads as a strftime directive.
        ":expansion=none"
        f":fontsize={_scaled_expression(WATERMARK_MIN_FONT_PX, mark.size.font_scale)}"
        f":fontcolor=white@{mark.alpha:.2f}"
        f":borderw={mark.size.stroke_px}:bordercolor=black@{stroke_alpha:.2f}"
        f":{x_expr}"
        f":{y_expr}"
    )


def build_image_scale_filter(mark: ImageMark | FrameLayer) -> str:
    """``ref`` is already rotated for display, so a corner mark needs no probe."""
    if isinstance(mark, FrameLayer):
        # The layer is drawn at the probed size; this keeps it exact if the stream disagrees.
        return "scale=w=rw:h=rh:flags=lanczos"
    box = _scaled_expression(WATERMARK_IMAGE_MIN_PX, mark.scale, "min(rw\\,rh)")
    return f"scale=w={box}:h={box}:force_original_aspect_ratio=decrease:flags=lanczos"


def build_overlay_filter(mark: ImageMark | FrameLayer) -> str:
    if isinstance(mark, FrameLayer):
        x_expr, y_expr = "x=0", "y=0"
    else:
        margin = _scaled_expression(WATERMARK_MIN_MARGIN_PX, WATERMARK_MARGIN_SCALE, "H")
        x_expr, y_expr = _overlay_xy(margin, _spot(mark.position))
    # The PNG input loops forever; `shortest` ends with the source.
    return f"overlay={x_expr}:{y_expr}:format=auto:shortest=1"


def build_mark_graph(text: TextMark | None, image: ImageMark | FrameLayer | None) -> str:
    """From the first video stream to ``[marked]``; the PNG is input 1."""
    if text is None and image is None:
        raise ValueError(NO_MARK_MESSAGE)

    steps: list[str] = []
    current = "[0:v:0]"
    if image is not None:
        imaged = "[marked]" if text is None else "[imaged]"
        steps += [
            f"{current}split[base][ref]",
            f"[1:v][ref]{build_image_scale_filter(image)}[mark]",
            f"[base][mark]{build_overlay_filter(image)}{imaged}",
        ]
        current = imaged
    if text is not None:
        steps.append(f"{current}{build_drawtext_filter(text)}[marked]")
    return ";".join(steps)


def decoded_frame_size(
    source: Path, executable: str, *, scratch: Path, should_cancel: ShouldCancel | None = None
) -> tuple[int, int]:
    """Rotation applied, as the filtergraph receives it; container headers give the stored size."""
    frame = scratch / "frame.bmp"
    try:
        run_ffmpeg(
            [
                executable,
                *FFMPEG_QUIET_ARGS,
                "-y",
                "-i",
                str(source),
                *("-map", "0:v:0", "-frames:v", "1", "-update", "1", "-c:v", "bmp"),
                str(frame),
            ],
            should_cancel=should_cancel,
        )
        with Image.open(frame) as opened:
            return opened.size
    except (OSError, UnidentifiedImageError, Image.DecompressionBombError) as exc:
        raise RuntimeError(f"Could not read a frame of {source.name}: {exc}") from exc
    finally:
        unlink_quietly(frame)


def _prepare_for_ffmpeg(
    source: Path,
    *,
    text: TextMark | None,
    image: ImageMark | None,
    executable: str,
    scratch: Path,
    should_cancel: ShouldCancel | None,
) -> tuple[TextMark | None, ImageMark | FrameLayer | None]:
    """A tiled mark goes in drawn as for images, so both tile alike.

    The other mark joins it on that one layer, which keeps the PNG under the text.
    """
    if all(mark is None or mark.position != "tiled" for mark in (text, image)):
        if text is not None and text.text_file is None:
            text_file = scratch / WATERMARK_TEXT_FILE_NAME
            text_file.write_text(text.text, encoding="utf-8")
            return replace(text, text_file=text_file), image
        return text, image
    size = decoded_frame_size(source, executable, scratch=scratch, should_cancel=should_cancel)
    layer = scratch / "layer.png"
    blank = Image.new("RGBA", size, (0, 0, 0, 0))
    _composite_watermark(blank, text=text, image=image).save(layer, compress_level=1)
    return None, FrameLayer(layer)


def _image_input(image: ImageMark | FrameLayer | None) -> list[str]:
    # A looped still gives the scale filter a frame for every source frame.
    return [] if image is None else ["-loop", "1", "-i", str(image.path)]


def watermark_video(
    source: Path,
    destination: Path,
    *,
    text: TextMark | None,
    image: ImageMark | None,
    scratch: Path,
    ffmpeg: str | None = None,
    should_cancel: ShouldCancel | None = None,
) -> None:
    executable = require_ffmpeg(ffmpeg, FFMPEG_MISSING_MESSAGE)
    text, layered = _prepare_for_ffmpeg(
        source,
        text=text,
        image=image,
        executable=executable,
        scratch=scratch,
        should_cancel=should_cancel,
    )

    command = [
        executable,
        *FFMPEG_QUIET_ARGS,
        "-y",
        "-i",
        str(source),
        *_image_input(layered),
        "-filter_complex",
        build_mark_graph(text, layered),
        # Not `-map 0`, which pulls in cover art and data streams.
        "-map",
        "[marked]",
        "-map",
        "0:a?",
        "-c:v",
        "libx264",
        # A batch job over copies can afford slower settings than the interactive editor.
        "-preset",
        "medium",
        "-crf",
        "16",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "copy",
        "-movflags",
        "+faststart",
        str(destination),
    ]
    run_ffmpeg(command, should_cancel=should_cancel)


def gif_loop_argument(source: Path) -> str:
    """The GIF demuxer does not carry the loop count over."""
    try:
        with Image.open(source) as opened:
            loop = opened.info.get("loop")
    except (OSError, UnidentifiedImageError, Image.DecompressionBombError) as exc:
        raise ImageReadError(str(exc)) from exc
    # No NETSCAPE block means play once, which the muxer spells -1.
    return "-1" if loop is None else str(loop)


def build_gif_watermark_command(
    source: Path,
    destination: Path,
    *,
    executable: str,
    text: TextMark | None,
    image: ImageMark | FrameLayer | None,
    loop: str,
) -> list[str]:
    """One shared palette drops colours that appear later; the flags keep per-frame delays."""
    return [
        executable,
        *FFMPEG_QUIET_ARGS,
        "-y",
        "-i",
        str(source),
        *_image_input(image),
        "-filter_complex",
        f"{build_mark_graph(text, image)};"
        "[marked]split[frames][stats];"
        "[stats]palettegen=stats_mode=single[palette];"
        "[frames][palette]paletteuse=new=1",
        "-fps_mode",
        "passthrough",
        "-enc_time_base",
        "demux",
        "-loop",
        loop,
        "-f",
        "gif",
        str(destination),
    ]


def watermark_gif(
    source: Path,
    destination: Path,
    *,
    text: TextMark | None,
    image: ImageMark | None,
    scratch: Path,
    ffmpeg: str | None = None,
    should_cancel: ShouldCancel | None = None,
) -> None:
    executable = require_ffmpeg(ffmpeg, FFMPEG_MISSING_MESSAGE)
    text, layered = _prepare_for_ffmpeg(
        source,
        text=text,
        image=image,
        executable=executable,
        scratch=scratch,
        should_cancel=should_cancel,
    )

    command = build_gif_watermark_command(
        source,
        destination,
        executable=executable,
        text=text,
        image=layered,
        loop=gif_loop_argument(source),
    )
    run_ffmpeg(command, should_cancel=should_cancel)


def animated_webp_arguments(source: Path) -> list[str]:
    """The source's loop count, and lossless when its first frame is."""
    loop = 0
    lossless = False
    try:
        for chunk_type, chunk in iter_webp_chunks(source.read_bytes()):
            if chunk_type == b"ANIM" and len(chunk) >= 14:
                # After the chunk header and a 4-byte background colour; 0 loops forever.
                loop = int.from_bytes(chunk[12:14], "little")
            elif chunk_type == b"ANMF" and len(chunk) >= 28:
                # After the chunk header and the 16-byte frame header.
                lossless = chunk[24:28] == b"VP8L"
                break
    except (OSError, UnidentifiedImageError) as exc:
        raise ImageReadError(str(exc)) from exc
    quality = ["-lossless", "1"] if lossless else ["-quality", str(WATERMARK_WEBP_QUALITY)]
    return [*quality, "-loop", str(loop)]


def _anmf_duration(chunk: bytes) -> int:
    if len(chunk) < 23:
        return 0
    # After the chunk header and the frame's offset and size, three bytes each.
    return int.from_bytes(chunk[20:23], "little")


def keep_animation_length(source: bytes, encoded: bytes) -> bytes:
    """``encoded`` with its last frame ending where the source's does.

    FFmpeg never tells libwebp when the last frame ends, so libwebp shows it for the average
    of the others.
    """
    total = sum(
        _anmf_duration(chunk) for kind, chunk in iter_webp_chunks(source) if kind == b"ANMF"
    )
    offset = 12
    starts_at = 0
    last: tuple[int, int] | None = None
    for kind, chunk in iter_webp_chunks(encoded):
        if kind == b"ANMF" and len(chunk) >= 23:
            if last is not None:
                starts_at += last[1]
            last = (offset, _anmf_duration(chunk))
        offset += len(chunk)
    if last is None or total <= starts_at:
        return encoded

    patched = bytearray(encoded)
    duration = min(total - starts_at, (1 << 24) - 1)
    patched[last[0] + 20 : last[0] + 23] = duration.to_bytes(3, "little")
    return bytes(patched)


def build_webp_watermark_command(
    source: Path,
    destination: Path,
    *,
    executable: str,
    text: TextMark | None,
    image: ImageMark | FrameLayer | None,
    encoder_arguments: list[str],
) -> list[str]:
    """Delays pass through as for GIFs; ``overlay format=auto`` keeps the frames' alpha."""
    return [
        executable,
        *FFMPEG_QUIET_ARGS,
        "-y",
        "-i",
        str(source),
        *_image_input(image),
        "-filter_complex",
        build_mark_graph(text, image),
        "-map",
        "[marked]",
        "-fps_mode",
        "passthrough",
        "-enc_time_base",
        "demux",
        "-c:v",
        "libwebp_anim",
        *encoder_arguments,
        "-f",
        "webp",
        str(destination),
    ]


def watermark_animated_webp(
    source: Path,
    destination: Path,
    *,
    text: TextMark | None,
    image: ImageMark | None,
    scratch: Path,
    ffmpeg: str | None = None,
    should_cancel: ShouldCancel | None = None,
) -> None:
    """FFmpeg's WebP muxer writes no metadata, so the source's is copied back."""
    executable = require_ffmpeg(ffmpeg, FFMPEG_MISSING_MESSAGE)
    text, layered = _prepare_for_ffmpeg(
        source,
        text=text,
        image=image,
        executable=executable,
        scratch=scratch,
        should_cancel=should_cancel,
    )

    command = build_webp_watermark_command(
        source,
        destination,
        executable=executable,
        text=text,
        image=layered,
        encoder_arguments=animated_webp_arguments(source),
    )
    run_ffmpeg(command, should_cancel=should_cancel)
    original = source.read_bytes()
    try:
        marked = copy_webp_metadata(
            original, keep_animation_length(original, destination.read_bytes())
        )
    except UnidentifiedImageError as exc:
        raise ImageReadError(str(exc)) from exc
    destination.write_bytes(marked)


def _stale_path(final_path: Path) -> Path:
    return final_path.with_name(f"{final_path.stem}{WATERMARK_STALE_MARKER}{final_path.suffix}")


def _sweep_temp_files(output_dir: Path, *, changes: Changes | None = None) -> None:
    # Registered leftover rules are anchored at the dataset root (`folder/watermarked`).
    (changes if changes is not None else current_changes()).sweep(output_dir.parent)


def recover_watermark_folder(folder: Path) -> None:
    output_dir = folder / WATERMARK_DIR_NAME
    if output_dir.is_dir() and not output_dir.is_symlink():
        _sweep_temp_files(output_dir)


def _watermark_file(
    media_path: Path,
    output_dir: Path,
    *,
    text: TextMark | None,
    image: ImageMark | None,
    scratch: Path,
    ffmpeg: str | None,
    should_cancel: ShouldCancel | None,
    strip_metadata: bool,
    changes: Changes | None = None,
    run_id: str | None = None,
) -> str:
    """Returns ``image`` or ``video``; ``scratch`` takes the frames and layers ffmpeg needs."""
    temp_path = output_dir / f"{media_path.stem}{WATERMARK_TEMP_MARKER}{media_path.suffix}"
    final_path = output_dir / media_path.name
    stale_path = _stale_path(final_path)
    suffix = media_path.suffix.lower()
    is_gif = suffix == GIF_EXTENSION
    active_changes = changes if changes is not None else current_changes()

    # Include media_path so the journal covers the dataset root where leftover rules are anchored.
    with active_changes.begin(
        [media_path, final_path], "export", run_id=run_id, direction="replace"
    ) as change:
        try:
            if is_gif:
                watermark_gif(
                    media_path,
                    temp_path,
                    text=text,
                    image=image,
                    scratch=scratch,
                    ffmpeg=ffmpeg,
                    should_cancel=should_cancel,
                )
                # An ffmpeg encode per frame, so it paces like a video.
                kind = "video"
            elif suffix == WEBP_EXTENSION and is_animated_webp(media_path):
                watermark_animated_webp(
                    media_path,
                    temp_path,
                    text=text,
                    image=image,
                    scratch=scratch,
                    ffmpeg=ffmpeg,
                    should_cancel=should_cancel,
                )
                kind = "video"
            elif suffix in VIDEO_EXTENSIONS:
                watermark_video(
                    media_path,
                    temp_path,
                    text=text,
                    image=image,
                    scratch=scratch,
                    ffmpeg=ffmpeg,
                    should_cancel=should_cancel,
                )
                kind = "video"
            else:
                watermark_image(media_path, temp_path, text=text, image=image)
                kind = "image"

            # ffmpeg's GIF muxer writes no comment or XMP blocks.
            if strip_metadata and not is_gif:
                # Strip the temp, so a failure never publishes a marked file with metadata.
                strip_file_metadata(
                    temp_path,
                    ffmpeg=ffmpeg,
                    should_cancel=should_cancel,
                    changes=active_changes,
                    run_id=run_id,
                )

            change.plan_replace(final_path, temp_path, stale_path=stale_path)
            change.replace(final_path, temp_path, stale_path=stale_path, publish=publish_replacing)
        finally:
            unlink_quietly(temp_path)

    return kind


def run_watermark_job(
    folder: Path,
    *,
    on_progress: ProgressCallback | None = None,
    should_cancel: ShouldCancel | None = None,
    text_enabled: bool = True,
    text: str = "",
    size: str = DEFAULT_WATERMARK_SIZE,
    opacity: int = DEFAULT_WATERMARK_OPACITY,
    position: str = DEFAULT_WATERMARK_POSITION,
    image_enabled: bool = False,
    image_size: str = DEFAULT_WATERMARK_IMAGE_SIZE,
    image_opacity: int = DEFAULT_WATERMARK_IMAGE_OPACITY,
    image_position: str = DEFAULT_WATERMARK_IMAGE_POSITION,
    strip_metadata: bool = False,
    ffmpeg: str | None = None,
    selected_paths: list[Path] | None = None,
    changes: Changes | None = None,
    run_id: str | None = None,
) -> dict[str, object]:
    validate_watermark_folder(
        folder,
        text_enabled=text_enabled,
        text=text,
        size=size,
        opacity=opacity,
        position=position,
        image_enabled=image_enabled,
        image_size=image_size,
        image_opacity=image_opacity,
        image_position=image_position,
        selected_paths=selected_paths,
    )

    text_mark: TextMark | None = None
    if text_enabled:
        font_path = resolve_watermark_font()
        if font_path is None:
            raise RuntimeError(FONT_MISSING_MESSAGE)
        text_mark = TextMark(
            text=normalize_watermark_text(text),
            font_path=font_path,
            size=resolve_watermark_size(size),
            alpha=resolve_watermark_alpha(opacity),
            position=resolve_watermark_position(position),
        )

    media_files = filter_media_list(list_watermark_files(folder), selected_paths)
    resolved_ffmpeg = ffmpeg or ffmpeg_path()

    output_dir = folder / WATERMARK_DIR_NAME
    output_dir.mkdir(exist_ok=True)
    _sweep_temp_files(output_dir, changes=changes)

    # Outside the output folder, where no source name can collide.
    with tempfile.TemporaryDirectory(
        prefix="dataforge-watermark-", ignore_cleanup_errors=True
    ) as scratch:
        if text_mark is not None and text_mark.position != "tiled":
            text_file = Path(scratch) / WATERMARK_TEXT_FILE_NAME
            text_file.write_text(text_mark.text, encoding="utf-8")
            text_mark = replace(text_mark, text_file=text_file)
        image_mark: ImageMark | None = None
        if image_enabled:
            # A snapshot: replacing the PNG mid-job must not change later files.
            snapshot = Path(scratch) / WATERMARK_IMAGE_FILE_NAME
            loaded = load_watermark_image(
                resolve_watermark_alpha(image_opacity, subject=PNG_SUBJECT)
            )
            loaded.save(snapshot)
            image_mark = ImageMark(
                image=loaded,
                path=snapshot,
                scale=resolve_watermark_image_scale(image_size),
                position=resolve_watermark_position(image_position, subject=PNG_SUBJECT),
            )

        def process(media_path: Path) -> FileOutcome:
            try:
                kind = _watermark_file(
                    media_path,
                    output_dir,
                    text=text_mark,
                    image=image_mark,
                    scratch=Path(scratch),
                    ffmpeg=resolved_ffmpeg,
                    should_cancel=should_cancel,
                    strip_metadata=strip_metadata,
                    changes=changes,
                    run_id=run_id,
                )
                return FileOutcome(status="success", stats={"success": 1, f"{kind}_success": 1})
            except FfmpegCancelled:
                return FileOutcome.cancelled()
            except ImageReadError as exc:
                return FileOutcome.counted("read_error", exc)
            except RuntimeError as exc:
                return FileOutcome.counted("ffmpeg_error", exc)
            except OSError as exc:
                return FileOutcome.counted("write_error", exc)

        return run_media_job(
            folder,
            media_files,
            stats={
                "total": len(media_files),
                "success": 0,
                "image_success": 0,
                "video_success": 0,
                "busy": 0,
                "read_error": 0,
                "write_error": 0,
                "ffmpeg_error": 0,
                "cancelled": 0,
            },
            process=process,
            on_progress=on_progress,
            should_cancel=should_cancel,
            claim_activity="export",
            # Sub-stats of success, which must not be counted twice.
            processed_stat_keys=("success", "busy", "read_error", "write_error", "ffmpeg_error"),
        )


def watermark_error_message(stats: dict[str, int]) -> str | None:
    return ffmpeg_job_error_message(
        stats,
        "watermark",
        kept_one=" The original was not changed.",
        kept_many=" The originals were not changed.",
    )


OUTCOME_RULES = NO_WARNING_OUTCOME_RULES

_WATERMARK_EXT_SET = frozenset(WATERMARK_EXTENSIONS)

_WATERMARK_OUTCOMES: tuple[PlanOutcome, ...] = (
    PlanOutcome(key="write", tone="run", label="Mark a copy", active=True),
    PlanOutcome(key="unsupported", tone="dim", label="Skip, format not supported", rare=True),
)


def _watermark_problem(
    ctx: PlanContext, scope: Scope, settings: WatermarkJobSettings
) -> str | None:
    if not scope.as_step and scope.folder.name.lower() == WATERMARK_DIR_NAME:
        return f"Cannot watermark inside a {WATERMARK_DIR_NAME} folder."
    if not settings.text_enabled and not settings.image_enabled:
        return "Turn on the text or the image."
    if settings.text_enabled:
        if not settings.text.strip():
            return "Enter the watermark text."
        if _CONTROL_CHARACTERS.search(settings.text):
            return "Watermark text cannot contain control characters."
    if settings.image_enabled and not ctx.services.watermark_image_ready:
        return "Choose a PNG for the watermark."
    return None


def plan_watermark(ctx: PlanContext, scope: Scope, settings: WatermarkJobSettings) -> OperationPlan:
    """Classify scoped files into markable formats and unsupported formats."""
    problem = _watermark_problem(ctx, scope, settings)
    items = ctx.folder_view.files(scope)

    def classify(item: FolderFile) -> str:
        name = item.name
        dot = name.rfind(".")
        return "write" if dot > 0 and name[dot:].lower() in _WATERMARK_EXT_SET else "unsupported"

    return build_plan(items, _WATERMARK_OUTCOMES, classify, problem=problem)


def _prepare_watermark(
    _ctx: RunContext, scope: Scope, settings: WatermarkJobSettings
) -> str | None:
    validate_watermark_folder(
        scope.folder,
        text_enabled=settings.text_enabled,
        text=settings.text,
        size=settings.size,
        opacity=settings.opacity,
        position=settings.position,
        image_enabled=settings.image_enabled,
        image_size=settings.image_size,
        image_opacity=settings.image_opacity,
        image_position=settings.image_position,
        selected_paths=scope.files,
    )
    return ffmpeg_path()


def _run_watermark(
    ctx: RunContext,
    scope: Scope,
    settings: WatermarkJobSettings,
    prepared: object,
) -> RunResult:
    resolved_ffmpeg = prepared if isinstance(prepared, str) else ffmpeg_path()
    raw = run_watermark_job(
        scope.folder,
        on_progress=ctx.on_progress,
        should_cancel=ctx.should_cancel,
        text_enabled=settings.text_enabled,
        text=settings.text,
        size=settings.size,
        opacity=settings.opacity,
        position=settings.position,
        image_enabled=settings.image_enabled,
        image_size=settings.image_size,
        image_opacity=settings.image_opacity,
        image_position=settings.image_position,
        strip_metadata=settings.strip_metadata,
        ffmpeg=resolved_ffmpeg,
        selected_paths=scope.files,
        changes=ctx.changes,
        run_id=ctx.run_id,
    )
    raw_total = raw.get("total")
    raw_processed = raw.get("processed")
    raw_stats = raw.get("stats")
    raw_results = raw.get("results")
    return RunResult(
        total=raw_total if isinstance(raw_total, int) else 0,
        processed=raw_processed if isinstance(raw_processed, int) else 0,
        stats=dict(raw_stats) if isinstance(raw_stats, dict) else {},
        results=list(raw_results) if isinstance(raw_results, list) else [],
    )


def verdict_watermark(stats: RunStats, _generates: bool) -> Verdict:
    error = watermark_error_message(stats)
    if error is not None:
        return Verdict(status="failed", error=error, lets_next_start=False)
    rule_map = {"watermark": OUTCOME_RULES}
    clean = finished_cleanly("watermark", "completed", stats, rules=rule_map)
    warning = warning_message("watermark", "completed", stats, rules=rule_map)
    return Verdict(status="completed", warning=warning, lets_next_start=clean)


WATERMARK_MEMORY: SettingsMemory[WatermarkJobSettings] = SettingsMemory(
    response=WatermarkJobSettings,
    load=lambda folder_key: SETTINGS_STORES["watermark"].get(folder_key),
    save=lambda folder_key, settings: SETTINGS_STORES["watermark"].save(folder_key, settings),
    folder_keys=lambda: SETTINGS_STORES["watermark"].folder_keys(),
    forget_folders=lambda: SETTINGS_STORES["watermark"].forget_folders(),
)


WATERMARK_OPERATION: Operation[WatermarkJobSettings] = Operation(
    id="watermark",
    label="Watermark",
    settings=WatermarkJobSettings,
    plan=plan_watermark,
    prepare=_prepare_watermark,
    run=_run_watermark,
    verdict=verdict_watermark,
    memory=WATERMARK_MEMORY,
    step_settings=WatermarkJobSettings,
    undo=None,
    undo_kind="none",
    slot="cpu",
    recover=recover_watermark_folder,
    outcome_rules=OUTCOME_RULES,
    thread_prefix="watermark",
)
