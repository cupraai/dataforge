"""Trim, obscure, crop, retime, rescale and adjust one video in place from its original."""

from __future__ import annotations

import logging
import math
import tempfile
from dataclasses import dataclass
from pathlib import Path
from time import monotonic
from typing import Literal

from pydantic import BaseModel

from dataforge.assets.changes import Changes, FileChange
from dataforge.assets.claims import ClaimRegistry
from dataforge.assets.edit_state import original_path_for, read_spec, restore_backup, staged_edit
from dataforge.assets.media_cache import MediaCache
from dataforge.assets.probe.dimensions import media_dimensions
from dataforge.assets.probe.video import SourceProbe, StreamColor, probe_source, probe_stream_color
from dataforge.engine.operation import (
    DirectLimits,
    Operation,
    PlanContext,
    RunContext,
    RunResult,
    RunStats,
    Scope,
    Verdict,
)
from dataforge.engine.wire import OperationPlan, run_progress_payload
from dataforge.modules.editing.audio_effects import (
    IDENTITY_EPSILON,
    atempo_chain,
    audio_fade_filters,
    audio_proxy,
    eq_filters,
    is_effects_identity,
    needs_proxy,
    probe_audio,
    volume_filter,
)
from dataforge.modules.editing.color.adjust import (
    adjust_lut,
    is_adjust_identity,
    is_global_identity,
    write_cube,
)
from dataforge.modules.editing.color.detail import (
    DefinitionParams,
    definition_params,
    is_detail_identity,
    noise_params,
)
from dataforge.modules.editing.constants import VIDEO_EDIT_MUXERS
from dataforge.modules.editing.wire import (
    EditCropRect,
    MaskRegion,
    VideoEditResponse,
    VideoEditSpec,
)
from dataforge.platform.ffmpeg.binary import require_ffmpeg
from dataforge.platform.ffmpeg.loudness import MEASURE_FILTER, audio_level_filters, parse_loudness
from dataforge.platform.ffmpeg.run import (
    FFMPEG_QUIET_ARGS,
    ProgressCallback,
    ShouldCancel,
    run_ffmpeg,
)
from dataforge.platform.imaging.size_fit import (
    cover_size,
    even_crop_part,
    fit_scale,
    fitted_size,
)
from dataforge.platform.time_format import format_iso_timestamp

logger = logging.getLogger(__name__)

FFMPEG_MISSING_MESSAGE = "ffmpeg is required to edit a video"

VIDEO_EDIT_TIMEOUT_SECONDS = 1800

#: A mosaic block hides about as much as a Gaussian a quarter its size; one strength serves both.
BLUR_RADIUS_DIVISOR = 4

#: ffmpeg runs in the LUT's temp folder so the filter names a bare file: no filtergraph escaping.
ADJUST_CUBE_NAME = "adjust.cube"


#: Every render's video and re-encoded audio, so an edit and a split clip look alike.
H264_OUTPUT_ARGS = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p"]
AAC_OUTPUT_ARGS = ["-c:a", "aac", "-b:a", "192k"]


def read_edit_spec(media: Path) -> VideoEditSpec | None:
    return read_spec(media, VideoEditSpec)


def is_identity_spec(spec: VideoEditSpec) -> bool:
    return (
        not spec.masks
        and spec.crop is None
        and abs(spec.speed - 1.0) < IDENTITY_EPSILON
        and abs(spec.scale - 1.0) < IDENTITY_EPSILON
        and spec.fit is None
        and spec.frame_rate is None
        and abs(spec.volume - 1.0) < IDENTITY_EPSILON
        and spec.fade_in < IDENTITY_EPSILON
        and spec.fade_out < IDENTITY_EPSILON
        and spec.level == "unchanged"
        and spec.pitch == 0
        and is_effects_identity(spec.audio_effects)
        and is_adjust_identity(spec.adjust, spec.effect)
        and spec.trim_start < IDENTITY_EPSILON
        and spec.trim_end is None
        and not spec.transcode
    )


def expected_output_seconds(
    spec: VideoEditSpec, source_seconds: float | None = None
) -> float | None:
    """``None`` only when neither the spec nor a probe knows where the render stops."""
    end = spec.trim_end if spec.trim_end is not None else source_seconds
    if end is None:
        return None
    return max(0.0, end - spec.trim_start) / spec.speed


def resolve_muxer(media: Path) -> str:
    muxer = VIDEO_EDIT_MUXERS.get(media.suffix.lower())
    if muxer is None:
        raise ValueError(f"{media.suffix} videos cannot be edited")
    return muxer


def _seconds(value: float) -> str:
    return f"{value:.3f}"


def _fraction(value: float) -> str:
    return f"{value:.6f}"


def _even(value: float) -> int:
    return int(value) // 2 * 2


def cropped_frame_size(source_size: tuple[int, int], spec: VideoEditSpec) -> tuple[int, int]:
    """The frame the scale step receives."""
    width, height = source_size
    if spec.crop is not None:
        width = even_crop_part(width, spec.crop.width)
        height = even_crop_part(height, spec.crop.height)
    return width, height


def output_frame_size(source_size: tuple[int, int], spec: VideoEditSpec) -> tuple[int, int]:
    width, height = cropped_frame_size(source_size, spec)
    if spec.fit is not None:
        return fitted_size((width, height), spec.fit, even=True) or (width, height)
    if abs(spec.scale - 1.0) > IDENTITY_EPSILON:
        width = even_crop_part(width, spec.scale)
        height = even_crop_part(height, spec.scale)
    return width, height


def mask_box(size: tuple[int, int], region: MaskRegion) -> tuple[int, int, int, int]:
    """Even on every edge: ``yuv420p`` has no half chroma sample to put an odd crop on."""
    width, height = size
    left = min(_even(round(width * region.x)), max(0, width - 2))
    top = min(_even(round(height * region.y)), max(0, height - 2))
    right = min(_even(round(width * (region.x + region.width))), _even(width))
    bottom = min(_even(round(height * (region.y + region.height))), _even(height))
    return left, top, max(right, left + 2), max(bottom, top + 2)


def padded_box(
    size: tuple[int, int], box: tuple[int, int, int, int], pad: int
) -> tuple[int, int, int, int]:
    width, height = size
    left, top, right, bottom = box
    return (
        max(0, _even(left - pad)),
        max(0, _even(top - pad)),
        min(_even(width), _even(right + pad)),
        min(_even(height), _even(bottom + pad)),
    )


def mask_branch(size: tuple[int, int], region: MaskRegion) -> str:
    """One region, cut from the frame and handed back the same size for ``overlay`` to drop in."""
    box = mask_box(size, region)
    left, top, right, bottom = box
    box_width = right - left
    box_height = bottom - top
    cut = f"crop={box_width}:{box_height}:{left}:{top}"

    if region.mode == "blackout":
        return f"{cut},drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill"

    # Measured on the frame, as the image path does: resizing a region keeps its strength.
    extent = region.strength * min(size)

    if region.mode == "pixelate":
        block = max(2, _even(round(extent)))
        columns = max(1, box_width // block)
        rows = max(1, box_height // block)
        return (
            f"{cut},scale={columns}:{rows}:flags=area,scale={box_width}:{box_height}:flags=neighbor"
        )

    # Blurred with real neighbours and trimmed back, or the patch edge shows as a seam.
    sigma = max(0.5, extent / BLUR_RADIUS_DIVISOR)
    outer = padded_box(size, box, math.ceil(sigma * 2))
    return (
        f"crop={outer[2] - outer[0]}:{outer[3] - outer[1]}:{outer[0]}:{outer[1]},"
        f"gblur=sigma={_fraction(sigma)},"
        f"crop={box_width}:{box_height}:{left - outer[0]}:{top - outer[1]}"
    )


def build_mask_filtergraph(spec: VideoEditSpec, size: tuple[int, int]) -> tuple[list[str], str]:
    """Regions are cut before the crop; returns the links and the masked stream's label."""
    regions = spec.masks
    cuts = "".join(f"[cut{index}]" for index in range(len(regions)))
    links = [f"[0:v]split={len(regions) + 1}[base]{cuts}"]
    for index, region in enumerate(regions):
        links.append(f"[cut{index}]{mask_branch(size, region)}[mask{index}]")

    stage = "base"
    for index, region in enumerate(regions):
        left, top, _, _ = mask_box(size, region)
        next_stage = f"over{index}"
        links.append(f"[{stage}][mask{index}]overlay={left}:{top}[{next_stage}]")
        stage = next_stage

    return links, stage


def _has_audio_processing(spec: VideoEditSpec) -> bool:
    return (
        spec.fade_in > IDENTITY_EPSILON
        or spec.fade_out > IDENTITY_EPSILON
        or spec.level != "unchanged"
        or needs_proxy(spec.audio_effects.noise_reduction, spec.pitch)
        or not is_effects_identity(spec.audio_effects)
    )


def build_audio_filters(
    spec: VideoEditSpec,
    output_seconds: float | None = None,
    *,
    level: list[str] | None = None,
) -> str:
    """atempo, EQ, gain, fades and level; muting drops the stream instead of filtering."""
    if spec.volume <= IDENTITY_EPSILON:
        return ""
    links: list[str] = []
    if abs(spec.speed - 1.0) > IDENTITY_EPSILON:
        links.append(atempo_chain(spec.speed))
    links += eq_filters(spec.audio_effects)
    if (gain := volume_filter(spec.volume)) is not None:
        links.append(gain)
    if spec.fade_out > IDENTITY_EPSILON and output_seconds is None:
        raise ValueError("The sound's length could not be read, so it cannot fade out")
    links += audio_fade_filters(output_seconds or 0.0, spec.fade_in, spec.fade_out, spec.fade_curve)
    links += level or []
    return ",".join(link for link in links if link)


def crop_filter(crop: EditCropRect) -> str:
    """Normalized crop aligned to even edges for ``yuv420p`` chroma subsampling."""
    return (
        "crop="
        f"'max(2,trunc(iw*{_fraction(crop.width)}/2)*2)':"
        f"'max(2,trunc(ih*{_fraction(crop.height)}/2)*2)':"
        f"trunc(iw*{_fraction(crop.x)}/2)*2:"
        f"trunc(ih*{_fraction(crop.y)}/2)*2"
    )


def scaled_expression_axis(
    axis: Literal["iw", "ih"],
    factor: str,
    *,
    rounding: Literal["trunc_even", "round"],
) -> str:
    """Dimension expression preserving each caller's rounding rule."""
    if rounding == "trunc_even":
        return f"'max(2,trunc({axis}*{factor}/2)*2)'"
    return f"'max(2,round({axis}*{factor}))'"


def scale_filter(
    width: int | str,
    height: int | str,
    *,
    flags: str | None = None,
    force_aspect: str | None = None,
    eval_frame: bool = False,
    named_axes: bool = False,
) -> str:
    """Shared ffmpeg ``scale`` stage; callers supply explicit flags and rounding."""
    parts = [f"w={width}", f"h={height}"] if named_axes else [f"{width}", f"{height}"]
    if force_aspect is not None:
        parts.append(f"force_original_aspect_ratio={force_aspect}")
    if eval_frame:
        parts.append("eval=frame")
    if flags is not None:
        parts.append(f"flags={flags}")
    return f"scale={':'.join(parts)}"


def retime_filters(speed: float, frame_rate: float | None = None) -> list[str]:
    """Speed change via ``setpts``, followed by optional frame-rate pinning."""
    filters: list[str] = []
    if abs(speed - 1.0) > IDENTITY_EPSILON:
        filters.append(f"setpts=PTS/{_fraction(speed)}")
    if frame_rate is not None:
        filters.append(f"fps={_fraction(frame_rate)}")
    return filters


def video_seek_args(
    start_seconds: float,
    length_seconds: float | None,
    frame_rate: float | None,
    *,
    end_margin: Literal["trim_half_frame", "include_half_frame"],
    precision: int,
) -> list[str]:
    """Input ``-ss``/``-t`` window shifted half a source frame early."""
    half_frame = 0.5 / frame_rate if frame_rate else 0.0
    start = max(0.0, start_seconds - half_frame)
    arguments: list[str] = []
    if start > 0:
        arguments += ["-ss", f"{start:.{precision}f}"]
    if length_seconds is not None:
        if end_margin == "include_half_frame":
            duration = length_seconds + (start_seconds - start) + half_frame
        else:
            duration = (
                length_seconds - half_frame
                if length_seconds > half_frame + 1e-3
                else length_seconds
            )
        arguments += ["-t", f"{duration:.{precision}f}"]
    return arguments


def fit_filters(cropped: tuple[int, int], spec: VideoEditSpec) -> list[str]:
    """Scale to cover, then trim the grid's sliver on even offsets."""
    if spec.fit is None:
        return []
    target = fitted_size(cropped, spec.fit, even=True)
    if target is None or target == cropped:
        return []
    # A frame the mode does not scale is only cropped to the grid, never resampled.
    cover = cropped if fit_scale(cropped, spec.fit) == 1.0 else cover_size(cropped, target)
    scale = scale_filter(cover[0], cover[1], flags="lanczos+accurate_rnd")
    filters = [] if cover == cropped else [scale]
    if cover != target:
        left = (cover[0] - target[0]) // 4 * 2
        top = (cover[1] - target[1]) // 4 * 2
        filters.append(f"crop={target[0]}:{target[1]}:{left}:{top}")
    # `scale` bends the SAR when rounding; players would stretch the grid size by a pixel.
    filters.append("setsar=1")
    return filters


def geometry_filters(
    spec: VideoEditSpec,
    frame_rate: float | None = None,
    *,
    source_size: tuple[int, int] | None = None,
) -> list[str]:
    """Crop, scale and retime. Dimensions are even because ``yuv420p`` cannot express an odd one."""
    filters: list[str] = []

    crop = spec.crop
    if crop is not None:
        filters.append(crop_filter(crop))

    if spec.fit is not None:
        if source_size is None:
            raise RuntimeError("The video's frame size could not be read, so it cannot be resized")
        filters += fit_filters(cropped_frame_size(source_size, spec), spec)
    elif abs(spec.scale - 1.0) > IDENTITY_EPSILON:
        # Both axes, not `-2`: that rounds to even where this truncates, disagreeing by a pixel.
        factor = _fraction(spec.scale)
        filters.append(
            scale_filter(
                scaled_expression_axis("iw", factor, rounding="trunc_even"),
                scaled_expression_axis("ih", factor, rounding="trunc_even"),
            )
        )

    # After setpts, which keeps every frame: without a pin a 2x 24fps clip would play at 48fps.
    output_rate = spec.frame_rate or (
        frame_rate if abs(spec.speed - 1.0) > IDENTITY_EPSILON else None
    )
    filters += retime_filters(spec.speed, output_rate)

    return filters


def definition_expression(params: DefinitionParams) -> str:
    """``lut2`` luma: ``x`` is the pixel, ``y`` its blurred base, both full-range 8-bit."""
    detail = "(x-y)/255"
    limited = f"({detail})/(1+abs({detail})/{_fraction(params.knee)})"
    midtones = "4*(x/255)*(1-x/255)"
    # lut2 truncates, so the half level makes it round.
    return f"'clip(x+255*{_fraction(params.gain)}*{limited}*{midtones}+0.5,0,255)'"


def definition_links(
    params: DefinitionParams, frame: tuple[int, int], source: str, target: str, prefix: str = ""
) -> list[str]:
    """Blurred small and scaled back, as the image path and preview do."""
    small_width, small_height = params.size
    width, height = frame
    return [
        f"[{source}]split=2[{prefix}defsrc][{prefix}defbase]",
        f"[{prefix}defbase]scale=w={small_width}:h={small_height}:flags=area,"
        f"gblur=sigma={_fraction(params.sigma)}:steps=4:planes=1,"
        f"scale=w={width}:h={height}:flags=bilinear[{prefix}defblur]",
        f"[{prefix}defsrc][{prefix}defblur]lut2=c0={definition_expression(params)}:c1=x:c2=x"
        f"[{target}]",
    ]


@dataclass(frozen=True, slots=True)
class AdjustStage:
    """Filters either side of definition, the one step that needs a graph."""

    head: list[str]
    definition: DefinitionParams | None
    tail: list[str]


def build_adjust_stage(
    spec: VideoEditSpec,
    frame: tuple[int, int] | None,
    *,
    color: StreamColor = StreamColor(),
    cube_name: str = ADJUST_CUBE_NAME,
) -> AdjustStage:
    """Detail on full-range planes, then the LUT, then back to limited range for the encoder."""
    adjust = spec.adjust
    if is_adjust_identity(adjust, spec.effect):
        return AdjustStage([], None, [])

    head: list[str] = []
    tail: list[str] = []
    if color.untagged:
        # Browsers read an untagged stream as BT.709, and that is what the preview showed.
        head.append("setparams=colorspace=bt709")

    # Detail works on full-range planes; a limited-range source goes back to limited afterwards.
    ranged = not is_detail_identity(adjust) and not color.full_range
    if ranged:
        head.append("scale=out_range=full")

    if adjust.noise_reduction > IDENTITY_EPSILON:
        params = noise_params(adjust.noise_reduction)
        # guided truncates its output; at 8 bits that darkens every plane by half a level.
        head.append("format=yuv420p16le")
        head.append(f"guided=radius={params.luma_radius}:eps={params.luma_eps:.8f}:planes=1")
        # Chroma planes are half size in 4:2:0, so half the radius covers the same ground.
        chroma_radius = max(1, params.chroma_radius // 2)
        head.append(f"guided=radius={chroma_radius}:eps={params.chroma_eps:.8f}:planes=6")
        head.append("format=yuv420p")

    definition = None
    if adjust.definition > IDENTITY_EPSILON:
        if frame is None:
            raise RuntimeError(
                "The video's frame size could not be read, so its definition cannot be sized"
            )
        definition = definition_params(adjust.definition, frame)

    if not is_global_identity(adjust, spec.effect):
        # Float planes: swscale's 8-bit RGB round trip alone darkens by about a level.
        tail.append(f"format=gbrpf32le,lut3d=file={cube_name}:interp=trilinear")
    if ranged:
        tail.append("scale=out_range=limited,format=yuv420p")

    return AdjustStage(head, definition, tail)


def build_video_filters(
    spec: VideoEditSpec,
    frame_rate: float | None = None,
    *,
    source_size: tuple[int, int] | None = None,
    color: StreamColor = StreamColor(),
) -> tuple[str, bool]:
    """The video filters, and whether they need ``-filter_complex`` rather than ``-vf``."""
    frame = output_frame_size(source_size, spec) if source_size is not None else None
    stage = build_adjust_stage(spec, frame, color=color)
    head = geometry_filters(spec, frame_rate, source_size=source_size) + stage.head

    if not spec.masks and stage.definition is None:
        return ",".join(head + stage.tail), False

    links: list[str] = []
    source = "0:v"
    if spec.masks:
        if source_size is None:
            # Rendering the rest would hand back a file that looks edited but hides nothing.
            raise RuntimeError(
                "The video's frame size could not be read, so its blur cannot be placed"
            )
        links, source = build_mask_filtergraph(spec, source_size)

    if stage.definition is None or frame is None:
        links.append(f"[{source}]{','.join(head + stage.tail) or 'null'}[v]")
        return ";".join(links), True

    links.append(f"[{source}]{','.join(head) or 'null'}[pre]")
    links += definition_links(stage.definition, frame, "pre", "defined")
    links.append(f"[defined]{','.join(stage.tail) or 'null'}[v]")
    return ";".join(links), True


def build_video_edit_command(
    source: Path,
    destination: Path,
    spec: VideoEditSpec,
    *,
    executable: str,
    muxer: str,
    frame_rate: float | None = None,
    source_size: tuple[int, int] | None = None,
    color: StreamColor = StreamColor(),
    audio_source: Path | None = None,
    output_seconds: float | None = None,
    audio_level: list[str] | None = None,
    has_audio: bool = True,
) -> list[str]:
    """One pass; ``-ss``/``-t`` are input options, measured before ``setpts``.
    ``-ss`` sits half a frame early; ``-t`` is the take less half a frame."""
    command = [
        executable,
        *FFMPEG_QUIET_ARGS,
        "-progress",
        "pipe:1",
        "-y",
    ]

    span = spec.trim_end - spec.trim_start if spec.trim_end is not None else None
    seek_args = video_seek_args(
        spec.trim_start,
        span,
        frame_rate,
        end_margin="trim_half_frame",
        precision=3,
    )
    command += seek_args
    command += ["-i", str(source)]

    muted = spec.volume <= IDENTITY_EPSILON
    use_audio_source = not muted and has_audio and audio_source is not None
    if use_audio_source:
        command += seek_args
        command += ["-i", str(audio_source)]

    video_filters, complex_graph = build_video_filters(
        spec, frame_rate, source_size=source_size, color=color
    )

    # Regions and definition need `split`, which a linear `-vf` chain cannot express.
    if complex_graph:
        command += ["-filter_complex", video_filters, "-map", "[v]"]
    else:
        command += ["-map", "0:v:0"]
        if video_filters:
            command += ["-vf", video_filters]

    # Trailing `?`: no ffprobe, and an unmatched optional stream is not an error.
    if not muted:
        command += ["-map", "1:a:0" if use_audio_source else "0:a:0?"]

    retimed = abs(spec.speed - 1.0) > IDENTITY_EPSILON
    trimmed = spec.trim_start > 0 or spec.trim_end is not None
    revoiced = not muted and abs(spec.volume - 1.0) > IDENTITY_EPSILON

    audio_filters = (
        build_audio_filters(spec, output_seconds, level=audio_level)
        if not muted and has_audio
        else ""
    )
    if not muted and audio_filters:
        command += ["-af", audio_filters]

    command += H264_OUTPUT_ARGS

    # Stream copy lands on a packet boundary; only an edit that leaves the audio alone copies it.
    if muted:
        command += ["-an"]
    elif (
        retimed or trimmed or revoiced or spec.transcode or use_audio_source or bool(audio_filters)
    ):
        command += AAC_OUTPUT_ARGS
    else:
        command += ["-c:a", "copy"]

    # Unconditional: every muxer in `VIDEO_EDIT_MUXERS` accepts it. Matroska/asf/flv would not.
    command += ["-movflags", "+faststart"]

    command += ["-f", muxer, str(destination)]
    return command


def _render_video_audio_source(
    executable: str,
    original: Path,
    spec: VideoEditSpec,
    *,
    should_cancel: ShouldCancel | None = None,
    media_cache: MediaCache | None,
) -> Path | None:
    if not needs_proxy(spec.audio_effects.noise_reduction, spec.pitch):
        return None
    if media_cache is None:
        raise RuntimeError("Media cache is required to render noise reduction or pitch edits")
    return audio_proxy(
        executable,
        original,
        noise_reduction=spec.audio_effects.noise_reduction,
        pitch=spec.pitch,
        should_cancel=should_cancel,
        media_cache=media_cache,
    )


def measure_video_loudness(
    original: Path,
    spec: VideoEditSpec,
    *,
    ffmpeg: str | None = None,
    should_cancel: ShouldCancel | None = None,
    media_cache: MediaCache | None = None,
) -> float | None:
    """Integrated LUFS before the level stage; ``None`` for silence or muted videos."""
    if spec.volume <= IDENTITY_EPSILON:
        return None
    executable = require_ffmpeg(ffmpeg, FFMPEG_MISSING_MESSAGE)
    audio_probe = probe_audio(executable, original)
    if audio_probe.sample_rate is None:
        return None
    video_probe = probe_source(original)
    source_seconds = (
        video_probe.seconds if video_probe.seconds is not None else audio_probe.duration
    )
    output_seconds = expected_output_seconds(spec, source_seconds)
    proxy = _render_video_audio_source(
        executable,
        original,
        spec,
        should_cancel=should_cancel,
        media_cache=media_cache,
    )
    span = spec.trim_end - spec.trim_start if spec.trim_end is not None else None
    seek_args = video_seek_args(
        spec.trim_start,
        span,
        video_probe.frame_rate,
        end_margin="trim_half_frame",
        precision=3,
    )
    filters = build_audio_filters(spec, output_seconds)
    filter_chain = f"{filters},{MEASURE_FILTER}" if filters else MEASURE_FILTER
    log = run_ffmpeg(
        [
            executable,
            "-nostdin",
            "-hide_banner",
            "-nostats",
            "-loglevel",
            "info",
            *seek_args,
            "-i",
            str(proxy or original),
            "-map",
            "0:a:0",
            "-af",
            filter_chain,
            "-f",
            "null",
            "-",
        ],
        should_cancel=should_cancel,
        timeout=VIDEO_EDIT_TIMEOUT_SECONDS,
    )
    loudness = parse_loudness(log)
    if loudness is None or loudness.integrated_lufs == float("-inf"):
        return None
    return loudness.integrated_lufs


def describe_edited(
    media: Path, *, has_backup: bool, replaced_externally: bool = False
) -> VideoEditResponse:
    stat = media.stat()
    dimensions = media_dimensions(media, "video", stat.st_mtime_ns, stat.st_size)
    return VideoEditResponse(
        path=str(media),
        size=stat.st_size,
        modified_at=format_iso_timestamp(stat.st_mtime),
        width=dimensions[0] if dimensions else None,
        height=dimensions[1] if dimensions else None,
        has_backup=has_backup,
        replaced_externally=replaced_externally,
    )


def apply_video_edit(
    media: Path,
    spec: VideoEditSpec,
    *,
    ffmpeg: str | None = None,
    on_progress: ProgressCallback | None = None,
    should_cancel: ShouldCancel | None = None,
    probe: SourceProbe | None = None,
    changes: Changes,
    media_cache: MediaCache | None = None,
    run_id: str | None = None,
) -> VideoEditResponse:
    """Render ``spec`` from the original; on failure the live file is untouched."""
    with (
        changes.begin([media], "render", run_id=run_id, direction="replace") as change,
        changes.claims.claim([media], "render") as held,
    ):
        return _apply_claimed(
            media,
            spec,
            ffmpeg=ffmpeg,
            on_progress=on_progress,
            should_cancel=held.cancel_check(should_cancel),
            probe=probe,
            claims=changes.claims,
            media_cache=media_cache,
            change=change,
        )


def _apply_claimed(
    media: Path,
    spec: VideoEditSpec,
    *,
    ffmpeg: str | None,
    on_progress: ProgressCallback | None,
    should_cancel: ShouldCancel,
    probe: SourceProbe | None,
    claims: ClaimRegistry,
    media_cache: MediaCache | None,
    change: FileChange,
) -> VideoEditResponse:
    executable = require_ffmpeg(ffmpeg, FFMPEG_MISSING_MESSAGE)
    muxer = resolve_muxer(media)

    with staged_edit(media, claims=claims, change=change) as edit:
        source = edit.source
        # Probed from the backup: the live file may already have been retimed or rescaled.
        probe = probe or probe_source(source)
        adjusted = not is_adjust_identity(spec.adjust, spec.effect)

        has_audio = True
        audio_source: Path | None = None
        output_seconds: float | None = None
        audio_level: list[str] | None = None
        if spec.volume > IDENTITY_EPSILON and _has_audio_processing(spec):
            audio_probe = probe_audio(executable, source)
            has_audio = audio_probe.sample_rate is not None
            if has_audio and audio_probe.sample_rate is not None:
                source_seconds = (
                    probe.seconds if probe.seconds is not None else audio_probe.duration
                )
                output_seconds = expected_output_seconds(spec, source_seconds)
                if (
                    output_seconds is not None
                    and spec.fade_in + spec.fade_out > output_seconds + IDENTITY_EPSILON
                ):
                    raise ValueError("The fades cannot be longer than the sound they shape")
                audio_source = _render_video_audio_source(
                    executable,
                    source,
                    spec,
                    should_cancel=should_cancel,
                    media_cache=media_cache,
                )
                measured = None
                if spec.level == "normalize":
                    measured = measure_video_loudness(
                        source,
                        spec,
                        ffmpeg=executable,
                        should_cancel=should_cancel,
                        media_cache=media_cache,
                    )
                audio_level = audio_level_filters(spec.level, measured, audio_probe.sample_rate)

        command = build_video_edit_command(
            source,
            edit.temp_path,
            spec,
            executable=executable,
            muxer=muxer,
            frame_rate=probe.frame_rate,
            source_size=probe.size,
            color=probe_stream_color(executable, source) if adjusted else StreamColor(),
            audio_source=audio_source,
            output_seconds=output_seconds,
            audio_level=audio_level,
            has_audio=has_audio,
        )

        # A cancelled ffmpeg can still hold the cube open on Windows; the folder then goes later.
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as workspace:
            if not is_global_identity(spec.adjust, spec.effect):
                write_cube(
                    Path(workspace) / ADJUST_CUBE_NAME, adjust_lut(spec.adjust, effect=spec.effect)
                )
            run_ffmpeg(
                command,
                should_cancel=should_cancel,
                on_progress=on_progress,
                timeout=VIDEO_EDIT_TIMEOUT_SECONDS,
                cwd=Path(workspace),
            )
            edit.publish(spec)

    return describe_edited(media, has_backup=True, replaced_externally=edit.adopted)


def revert_video_edit(media: Path, *, changes: Changes) -> VideoEditResponse:
    with changes.begin([media], "render", direction="replace") as change:
        reverted = restore_backup(media, claims=changes.claims, change=change)

    return describe_edited(media, has_backup=False, replaced_externally=not reverted)


VIDEO_EDIT_DIRECT_OPERATION_ID = "video_edit"
_EDIT_EVENT_MIN_INTERVAL_SECONDS = 0.25


class VideoEditDirectRequest(BaseModel):
    """Internal settings wrapper for single-file ``video_edit`` direct runs."""

    spec: VideoEditSpec
    source_seconds: float | None = None
    frame_rate: float | None = None
    width: int | None = None
    height: int | None = None


def _video_edit_direct_plan(
    _ctx: PlanContext, _scope: Scope, _settings: BaseModel
) -> OperationPlan:
    return OperationPlan()


def _video_edit_direct_verdict(_stats: RunStats, _generates: bool) -> Verdict:
    return Verdict(status="completed")


def _run_video_edit_direct(
    ctx: RunContext,
    scope: Scope,
    settings: VideoEditDirectRequest,
    _prepared: object,
) -> RunResult:
    assert scope.files
    media = scope.files[0]
    probe = (
        SourceProbe(
            frame_rate=settings.frame_rate,
            size=(settings.width, settings.height)
            if settings.width is not None and settings.height is not None
            else None,
            seconds=settings.source_seconds,
        )
        if settings.frame_rate is not None
        or settings.source_seconds is not None
        or (settings.width is not None and settings.height is not None)
        else probe_source(original_path_for(media))
    )
    duration = expected_output_seconds(settings.spec, probe.seconds)
    on_progress: ProgressCallback | None = None
    if ctx.tab:
        tab = ctx.tab
        last_published = 0.0

        def publish_progress(seconds: float) -> None:
            nonlocal last_published
            now = monotonic()
            if now - last_published < _EDIT_EVENT_MIN_INTERVAL_SECONDS:
                return
            last_published = now
            if ctx.events is not None and ctx.revisions is not None:
                ctx.events.publish_to_tabs(
                    [tab],
                    run_progress_payload(
                        kind="edit",
                        id=ctx.run_id,
                        operation=VIDEO_EDIT_DIRECT_OPERATION_ID,
                        revision=ctx.revisions.next(),
                        status="running",
                        folder=str(media.parent),
                        target=str(media),
                        progress=(
                            min(1.0, max(0.0, seconds / duration))
                            if duration and duration > 0
                            else None
                        ),
                        seconds=seconds,
                        duration=duration,
                    ),
                )
            if ctx.on_progress is not None:
                total = max(1, round(duration * 1000)) if duration else 0
                done = min(total, round(seconds * 1000)) if total else round(seconds * 1000)
                ctx.on_progress(str(media), media.name, done, total, {})

        on_progress = publish_progress

    response = apply_video_edit(
        media,
        settings.spec,
        on_progress=on_progress,
        should_cancel=ctx.should_cancel,
        probe=probe,
        changes=ctx.changes,
        media_cache=ctx.media_cache,
        run_id=ctx.run_id,
    )
    return RunResult(total=1, processed=1, stats={"success": 1}, details=response)


VIDEO_EDIT_DIRECT_OPERATION: Operation[VideoEditDirectRequest] = Operation(
    id=VIDEO_EDIT_DIRECT_OPERATION_ID,
    label="Edit video",
    settings=VideoEditDirectRequest,
    plan=_video_edit_direct_plan,
    run=_run_video_edit_direct,
    verdict=_video_edit_direct_verdict,
    direct=DirectLimits(active=None, per_target=1, remembered=20),
    thread_prefix="video-edit",
)
