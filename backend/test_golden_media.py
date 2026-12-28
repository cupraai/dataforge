"""Golden media tests: ffmpeg commands, decoded media hashes, metadata and file timestamps."""

from __future__ import annotations

from testing_fixtures import get_test_context, isolate_test_database

isolate_test_database()

_CTX = get_test_context()

import hashlib
import io
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import unittest
import zlib
from collections.abc import Generator, Mapping
from contextlib import ExitStack, contextmanager, nullcontext
from pathlib import Path
from typing import Any
from unittest.mock import patch

import numpy as np
from PIL import Image, ImageDraw, ImageSequence

from dataforge.assets import importing as file_import
from dataforge.assets import rename as media_rename
from dataforge.assets import transfer as media_transfer
from dataforge.assets.constants import WATERMARK_DIR_NAME
from dataforge.assets.probe import video_frames
from dataforge.engine.operation import RunContext, Scope
from dataforge.library.operations import batch_rename as rename_media
from dataforge.modules.captions.files import read_caption, save_caption
from dataforge.modules.editing import animation_to_mp4, audio_effects
from dataforge.modules.editing import audio as audio_edit
from dataforge.modules.editing import image as image_edit
from dataforge.modules.editing import video as video_edit
from dataforge.modules.editing.constants import CLIPS_DIR_NAME
from dataforge.modules.editing.operations import (
    auto_adjust,
    resize,
    split_video,
    strip_metadata,
    trim_video,
    watermark,
)
from dataforge.modules.editing.wire import (
    AudioEditSpec,
    AudioEffects,
    ColorAdjust,
    EditCropRect,
    ImageEditSpec,
    MaskRegion,
    TrimVideoRunSettings,
    VideoEditSpec,
)
from dataforge.modules.generation import candidate_metadata, showcase_sheet
from dataforge.modules.generation import candidates as comfy_candidates
from dataforge.modules.timeline import compatible_copy as video_project_compat
from dataforge.modules.timeline import export as video_project_export
from dataforge.modules.timeline import render as video_project_render
from dataforge.modules.timeline.project import read_project_file
from dataforge.modules.timeline.wire import VideoProject
from dataforge.platform.ffmpeg import run as ffmpeg_run
from dataforge.platform.ffmpeg.binary import ffmpeg_path
from dataforge.platform.imaging.png_chunks import PNG_SIGNATURE, iter_png_chunks
from testing_fixtures import (
    TempMediaFolder,
    playable_video_bytes,
    png_chunk,
    write_animated_webp,
    write_gif,
)

BACKEND_DIR = Path(__file__).resolve().parent
REPO_ROOT = BACKEND_DIR.parent
SAMPLE_MEDIA_DIR = REPO_ROOT / "sample_media"
GOLDEN_DIR = BACKEND_DIR / "testdata" / "golden_media"
GOLDEN_PATH = GOLDEN_DIR / f"{sys.platform}.json"

#: Deterministic backdated timestamps so kept vs changed checks are unambiguous.
SOURCE_TIME = 1_579_089_600  # 2020-01-15T12:00:00Z
SECONDARY_TIME = 1_609_459_200  # 2021-01-01T00:00:00Z
#: Accounts for coarse filesystem timestamp granularity while staying years from NOW.
TIMESTAMP_TOLERANCE_NS = 2_000_000_000

_ORIENTATION_TAG = 0x0112
_EXIF_TAG_NAMES: dict[int, str] = {
    0x010E: "ImageDescription",
    0x010F: "Make",
    0x0110: "Model",
    0x0112: "Orientation",
    0x0131: "Software",
    0x013B: "Artist",
}
_PNG_PLAIN_XMP = b"XML:com.adobe.xmp\x00\x00"
_XMP_ORIENTATION_RE = re.compile(
    r'tiff:Orientation="[0-9]"|<tiff:Orientation>[0-9]</tiff:Orientation>'
)
_LAVF_VERSION_RE = re.compile(r"\bLavf\d+\.\d+\.\d+\b")
_LAVC_VERSION_RE = re.compile(r"\bLavc\d+\.\d+\.\d+\b")
_GENERATE_TEMP_RE = re.compile(r"\.generate-[A-Za-z0-9_-]+\.tmp")
_CACHE_HASH_RE = re.compile(r"<CACHE>/timeline/[0-9a-f]{2}/[0-9a-f]{64}")
_CACHE_PARTIAL_RE = re.compile(r"<CACHE>/timeline/[0-9a-f]{2}/timeline-[A-Za-z0-9_-]+\.partial")
_NUMERIC_ARRAY_RE = re.compile(r"\[\s+((?:-?\d+(?:\.\d+)?,\s+)*-?\d+(?:\.\d+)?)\s+\]")

#: Stated tolerances used only when lossy encoder versions differ from the exact hash.
TOLERANCES: dict[str, float | int] = {
    "image_channel_mean": 1.5,
    "image_channel_std": 1.5,
    "image_grid_max_diff": 3.5,
    "video_channel_mean": 1.5,
    "video_channel_std": 1.5,
    "video_grid_max_diff": 4.0,
    "audio_sample_count": 1024,
    "audio_rms": 0.015,
    "audio_peak": 0.03,
    "audio_envelope_max_diff": 0.025,
}

_XMP_TEMPLATE = (
    '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>'
    '<x:xmpmeta xmlns:x="adobe:ns:meta/">'
    '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
    '<rdf:Description xmlns:tiff="http://ns.adobe.com/tiff/1.0/" '
    'xmlns:dc="http://purl.org/dc/elements/1.1/" {orientation_attr}>'
    "<dc:title>{title}</dc:title>"
    "</rdf:Description></rdf:RDF></x:xmpmeta>"
    '<?xpacket end="w"?>'
)

#: Modules whose direct ``run_ffmpeg`` / ``stream_ffmpeg`` imports we spy on.
_RUN_FFMPEG_MODULES = (
    ffmpeg_run,
    animation_to_mp4,
    audio_edit,
    audio_effects,
    candidate_metadata,
    video_edit,
    video_project_compat,
    video_project_export,
    showcase_sheet,
    split_video,
    strip_metadata,
    video_frames,
    watermark,
)
_STREAM_FFMPEG_MODULES = (ffmpeg_run, audio_effects, split_video)

_UPDATE_GOLDEN = os.environ.get("UPDATE_GOLDEN") == "1"
_golden_cache: dict[str, Any] | None = None
_golden_dirty = False


def _initial_golden() -> dict[str, Any]:
    return {
        "schema_version": 1,
        "platform": sys.platform,
        "tolerances": dict(TOLERANCES),
        "renders": {},
        "timestamps": {},
    }


def _load_golden() -> dict[str, Any] | None:
    global _golden_cache
    if _golden_cache is not None:
        return _golden_cache
    if GOLDEN_PATH.is_file():
        _golden_cache = json.loads(GOLDEN_PATH.read_text(encoding="utf-8"))
        return _golden_cache
    if _UPDATE_GOLDEN:
        _golden_cache = _initial_golden()
        return _golden_cache
    return None


def _format_golden_json(data: Mapping[str, Any]) -> str:
    """Canonical sorted JSON with flat numeric arrays kept on one line for readable diffs."""
    raw = json.dumps(data, indent=2, sort_keys=True) + "\n"
    return _NUMERIC_ARRAY_RE.sub(
        lambda m: "[" + re.sub(r"\s+", " ", m.group(1)).replace(" ,", ",") + "]",
        raw,
    )


def _save_golden_if_dirty() -> None:
    global _golden_dirty
    if not (_UPDATE_GOLDEN and _golden_dirty and _golden_cache is not None):
        return
    GOLDEN_DIR.mkdir(parents=True, exist_ok=True)
    _golden_cache["schema_version"] = 1
    _golden_cache["platform"] = sys.platform
    _golden_cache["tolerances"] = dict(TOLERANCES)
    serialized = _format_golden_json(_golden_cache)
    _assert_clean_golden_text(serialized)
    GOLDEN_PATH.write_text(serialized, encoding="utf-8", newline="\n")
    _golden_dirty = False


def tearDownModule() -> None:
    _save_golden_if_dirty()


def _assert_clean_golden_text(text: str) -> None:
    """Guard against leaking local machine paths or user names into committed JSON."""
    forbidden: list[str] = [
        str(REPO_ROOT),
        REPO_ROOT.as_posix(),
        tempfile.gettempdir(),
        Path(tempfile.gettempdir()).as_posix(),
        str(Path.home()),
        Path.home().as_posix(),
    ]
    windir = os.environ.get("WINDIR")
    if windir:
        forbidden.extend([windir, Path(windir).as_posix()])
    lowered = text.lower()
    for item in forbidden:
        token = item.strip()
        if len(token) < 4:
            continue
        escaped = json.dumps(token)[1:-1]
        if token.lower() in lowered or escaped.lower() in lowered:
            raise AssertionError(f"Golden JSON contains machine-specific path fragment: {token!r}")
    if re.search(r"[a-zA-Z]:(?:\\+|/)(?:Users|Windows|Program Files)", text):
        raise AssertionError("Golden JSON contains an absolute Windows system/user path")


if sys.platform == "win32":
    import ctypes
    from ctypes import wintypes

    _FILE_WRITE_ATTRIBUTES = 0x0100
    _FILE_SHARE_ALL = 0x00000001 | 0x00000002 | 0x00000004
    _OPEN_EXISTING = 3
    _INVALID_HANDLE_VALUE = wintypes.HANDLE(-1).value
    _FILETIME_UNIX_EPOCH = 116_444_736_000_000_000

    _kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    _kernel32.CreateFileW.argtypes = [
        wintypes.LPCWSTR,
        wintypes.DWORD,
        wintypes.DWORD,
        wintypes.LPVOID,
        wintypes.DWORD,
        wintypes.DWORD,
        wintypes.HANDLE,
    ]
    _kernel32.CreateFileW.restype = wintypes.HANDLE
    _kernel32.SetFileTime.argtypes = [
        wintypes.HANDLE,
        ctypes.POINTER(wintypes.FILETIME),
        ctypes.POINTER(wintypes.FILETIME),
        ctypes.POINTER(wintypes.FILETIME),
    ]
    _kernel32.SetFileTime.restype = wintypes.BOOL
    _kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    _kernel32.CloseHandle.restype = wintypes.BOOL

    def _set_file_times(path: Path, unix_seconds: int) -> None:
        ticks = unix_seconds * 10_000_000 + _FILETIME_UNIX_EPOCH
        stamp = wintypes.FILETIME(ticks & 0xFFFFFFFF, ticks >> 32)
        handle = _kernel32.CreateFileW(
            os.fspath(path),
            _FILE_WRITE_ATTRIBUTES,
            _FILE_SHARE_ALL,
            None,
            _OPEN_EXISTING,
            0,
            None,
        )
        if handle == _INVALID_HANDLE_VALUE:
            raise ctypes.WinError(ctypes.get_last_error())
        try:
            ok = _kernel32.SetFileTime(
                handle, ctypes.byref(stamp), ctypes.byref(stamp), ctypes.byref(stamp)
            )
            if not ok:
                raise ctypes.WinError(ctypes.get_last_error())
        finally:
            _kernel32.CloseHandle(handle)

else:

    def _set_file_times(path: Path, unix_seconds: int) -> None:
        os.utime(path, (unix_seconds, unix_seconds))


def _stat_times(path: Path) -> tuple[int | None, int]:
    stat = path.stat()
    birth_ns = getattr(stat, "st_birthtime_ns", None)
    if birth_ns is None:
        birth_s = getattr(stat, "st_birthtime", None)
        birth_ns = round(birth_s * 1_000_000_000) if isinstance(birth_s, float | int) else None
    return birth_ns, stat.st_mtime_ns


def _timestamp_relation(
    path: Path, ref_created_ns: int | None, ref_modified_ns: int
) -> dict[str, str]:
    actual_created_ns, actual_modified_ns = _stat_times(path)
    if ref_created_ns is None or actual_created_ns is None:
        created = "unsupported"
    else:
        created = (
            "kept"
            if abs(actual_created_ns - ref_created_ns) <= TIMESTAMP_TOLERANCE_NS
            else "changed"
        )
    modified = (
        "kept" if abs(actual_modified_ns - ref_modified_ns) <= TIMESTAMP_TOLERANCE_NS else "changed"
    )
    return {"created": created, "modified": modified}


def _gradient_image(width: int = 64, height: int = 48) -> Image.Image:
    """Deterministic pattern with distinct quadrants so every transform changes pixels."""
    xs = np.linspace(0, 255, width, dtype=np.uint8)
    ys = np.linspace(0, 255, height, dtype=np.uint8)
    red = np.broadcast_to(xs[None, :], (height, width))
    green = np.broadcast_to(ys[:, None], (height, width))
    blue = ((red.astype(np.uint16) + green.astype(np.uint16)) // 2).astype(np.uint8)
    rgb = np.stack([red, green, blue], axis=-1)
    image = Image.fromarray(rgb, mode="RGB")
    draw = ImageDraw.Draw(image)
    draw.rectangle([4, 4, width // 3, height // 2], fill=(220, 40, 60))
    draw.ellipse([width // 2, height // 4, width - 6, height - 6], fill=(30, 180, 210))
    return image


def _make_xmp(title: str, *, orientation: int | None = None) -> bytes:
    attr = f'tiff:Orientation="{orientation}"' if orientation is not None else ""
    return _XMP_TEMPLATE.format(orientation_attr=attr, title=title).encode("utf-8")


def _write_rich_png(path: Path, *, orientation: int = 6) -> Path:
    """Synthetic PNG carrying EXIF (with Orientation), plain XMP, tEXt, zTXt and tIME."""
    raw_buf = io.BytesIO()
    _gradient_image(64, 48).save(raw_buf, format="PNG", compress_level=6)
    base_bytes = raw_buf.getvalue()

    exif = Image.Exif()
    exif[_ORIENTATION_TAG] = orientation
    exif[0x013B] = "Golden Author"
    exif[0x0131] = "Golden Studio"
    exif_tiff = exif.tobytes().removeprefix(strip_metadata.EXIF_HEADER)

    xmp_payload = (
        _PNG_PLAIN_XMP + b"\x00\x00\x00" + _make_xmp("Golden PNG", orientation=orientation)
    )
    text_payload = b"prompt\x00neutral test prompt"
    ztxt_payload = b"Comment\x00\x00" + zlib.compress(b"compressed golden note")
    time_payload = struct.pack(">HBBBBB", 2020, 1, 15, 12, 0, 0)

    extra_chunks = [
        png_chunk(b"eXIf", exif_tiff),
        png_chunk(b"iTXt", xmp_payload),
        png_chunk(b"tEXt", text_payload),
        png_chunk(b"zTXt", ztxt_payload),
        png_chunk(b"tIME", time_payload),
    ]

    parts = [PNG_SIGNATURE]
    for chunk_type, chunk in iter_png_chunks(base_bytes):
        parts.append(chunk)
        if chunk_type == b"IHDR":
            parts.extend(extra_chunks)
    path.write_bytes(b"".join(parts))
    return path


def _write_rich_jpeg(path: Path, *, orientation: int = 6) -> Path:
    """Synthetic JPEG carrying EXIF (with Orientation), XMP and COM comment."""
    exif = Image.Exif()
    exif[_ORIENTATION_TAG] = orientation
    exif[0x013B] = "Golden Author"
    exif[0x010F] = "Golden Maker"
    _gradient_image(80, 60).save(
        path,
        format="JPEG",
        quality=95,
        exif=exif.tobytes(),
        xmp=_make_xmp("Golden JPEG", orientation=orientation),
        comment=b"golden jpeg comment",
    )
    return path


def _write_rich_webp(path: Path, *, orientation: int = 6) -> Path:
    """Synthetic static WebP carrying EXIF (with Orientation) and XMP."""
    exif = Image.Exif()
    exif[_ORIENTATION_TAG] = orientation
    exif[0x013B] = "Golden Author"
    _gradient_image(64, 48).save(
        path,
        format="WEBP",
        lossless=True,
        exif=exif.tobytes(),
        xmp=_make_xmp("Golden Static WebP", orientation=orientation),
    )
    return path


def _write_watermark_png_bytes() -> bytes:
    mark = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
    draw = ImageDraw.Draw(mark)
    draw.rectangle([2, 2, 29, 29], fill=(240, 200, 30, 220), outline=(20, 20, 20, 255), width=2)
    buf = io.BytesIO()
    mark.save(buf, format="PNG")
    return buf.getvalue()


def _write_tagged_video(executable: str, source: Path, destination: Path) -> Path:
    subprocess.run(
        [
            executable,
            *ffmpeg_run.FFMPEG_QUIET_ARGS,
            "-y",
            "-i",
            str(source),
            "-c",
            "copy",
            "-metadata",
            "title=Golden Clip",
            "-metadata",
            "artist=Golden Author",
            "-metadata",
            "comment=Golden Video Note",
            str(destination),
        ],
        check=True,
        capture_output=True,
        timeout=30,
    )
    return destination


def _write_tagged_mp3(executable: str, source_wav: Path, destination: Path) -> Path:
    subprocess.run(
        [
            executable,
            *ffmpeg_run.FFMPEG_QUIET_ARGS,
            "-y",
            "-i",
            str(source_wav),
            "-c:a",
            "libmp3lame",
            "-b:a",
            "128k",
            "-id3v2_version",
            "3",
            "-metadata",
            "title=Golden Tone",
            "-metadata",
            "artist=Golden Author",
            "-metadata",
            "comment=Golden Audio Note",
            str(destination),
        ],
        check=True,
        capture_output=True,
        timeout=30,
    )
    return destination


def _write_two_scene_video(executable: str, destination: Path) -> Path:
    """Two contrasting flat colour halves so scene detection finds one clean cut."""
    subprocess.run(
        [
            executable,
            *ffmpeg_run.FFMPEG_QUIET_ARGS,
            "-y",
            "-f",
            "lavfi",
            "-i",
            "color=c=0xd02020:s=64x48:r=10:d=0.8",
            "-f",
            "lavfi",
            "-i",
            "color=c=0x2040d0:s=64x48:r=10:d=0.8",
            "-filter_complex",
            "[0:v][1:v]concat=n=2:v=1:a=0[v]",
            "-map",
            "[v]",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            str(destination),
        ],
        check=True,
        capture_output=True,
        timeout=30,
    )
    return destination


def _copy_sample_video_project(root: Path) -> VideoProject:
    """Copy video_project.video-project.json and its sources into ``root`` with backdated times."""
    for name in ("mountains.mp4", "beach_rays.mp4", "test.wav", "video_project.video-project.json"):
        target = root / name
        shutil.copy2(SAMPLE_MEDIA_DIR / name, target)
        _set_file_times(target, SOURCE_TIME)
    project = read_project_file(root / "video_project.video-project.json")
    synced = []
    for source in project.sources:
        stat = (root / source.name).stat()
        synced.append(
            source.model_copy(
                update={"size": stat.st_size, "modified_us": stat.st_mtime_ns // 1000}
            )
        )
    return project.model_copy(update={"sources": synced})


def _escape_drawtext(path: Path) -> str:
    return watermark.escape_drawtext_path(path)


def _normalize_text(
    text: str,
    *,
    root: Path,
    cache_dir: Path,
    cwd: Path | None = None,
    font_path: Path | None = None,
) -> str:
    """Replace local/temp paths with neutral placeholders so JSON is machine-independent."""
    normalized = text
    replacements: list[tuple[Path, str]] = []
    if font_path is not None:
        replacements.append((font_path, "<WATERMARK_FONT>"))
        replacements.append((font_path.resolve(), "<WATERMARK_FONT>"))
    if cwd is not None and cwd.resolve() != root.resolve():
        replacements.append((cwd, "<WORKSPACE>"))
        replacements.append((cwd.resolve(), "<WORKSPACE>"))
    replacements.extend(
        [
            (root, "<ROOT>"),
            (root.resolve(), "<ROOT>"),
            (cache_dir, "<CACHE>"),
            (cache_dir.resolve(), "<CACHE>"),
        ]
    )

    flags = re.IGNORECASE if sys.platform == "win32" else 0
    for path_obj, placeholder in replacements:
        variants = {
            _escape_drawtext(path_obj),
            str(path_obj),
            path_obj.as_posix(),
        }
        for variant in sorted(variants, key=len, reverse=True):
            if variant:
                normalized = re.sub(re.escape(variant), placeholder, normalized, flags=flags)

    # Any remaining temp directory (e.g. dataforge-watermark-XXXX / dataforge-sheet-XXXX).
    temp_root = Path(tempfile.gettempdir())
    for variant in sorted(
        {
            _escape_drawtext(temp_root),
            _escape_drawtext(temp_root.resolve()),
            str(temp_root),
            str(temp_root.resolve()),
            temp_root.as_posix(),
            temp_root.resolve().as_posix(),
        },
        key=len,
        reverse=True,
    ):
        pattern = re.escape(variant) + r"[/\\][^/\\'\"\s:]+"
        normalized = re.sub(pattern, "<TMPDIR>", normalized, flags=flags)

    # Normalize Windows separators inside placeholder paths to POSIX slashes.
    normalized = re.sub(
        r"(<(?:ROOT|WORKSPACE|TMPDIR|CACHE|WATERMARK_FONT)>)([^\s'\",;]*)",
        lambda m: m.group(1) + m.group(2).replace("\\", "/"),
        normalized,
    )
    normalized = _GENERATE_TEMP_RE.sub(".generate-<RAND>.tmp", normalized)
    normalized = _CACHE_HASH_RE.sub("<CACHE>/timeline/<HASH>", normalized)
    normalized = _CACHE_PARTIAL_RE.sub("<CACHE>/timeline/<PARTIAL>", normalized)
    return normalized


def _normalize_command(
    command: list[str],
    *,
    root: Path,
    cache_dir: Path,
    cwd: Path | None,
    font_path: Path | None,
) -> list[str]:
    if not command:
        return []
    rest = [
        _normalize_text(arg, root=root, cache_dir=cache_dir, cwd=cwd, font_path=font_path)
        for arg in command[1:]
    ]
    return ["<FFMPEG>", *rest]


def _extract_filtergraph_and_aux(
    command: list[str],
    *,
    root: Path,
    cache_dir: Path,
    cwd: Path | None,
    font_path: Path | None,
) -> tuple[str | None, dict[str, str]]:
    """Read any ``-/filter_complex`` graph file and textfile inputs while temp dirs exist."""
    filtergraph: str | None = None
    aux_files: dict[str, str] = {}
    for index, arg in enumerate(command[:-1]):
        if arg == "-/filter_complex":
            graph_ref = Path(command[index + 1])
            graph_path = graph_ref if graph_ref.is_absolute() else (cwd or Path.cwd()) / graph_ref
            if graph_path.is_file():
                raw = graph_path.read_text(encoding="utf-8")
                filtergraph = _normalize_text(
                    raw, root=root, cache_dir=cache_dir, cwd=cwd, font_path=font_path
                )
        if arg == "-filter_complex":
            for match in re.finditer(r"textfile='([^']+)'", command[index + 1]):
                unescaped = match.group(1).replace("\\:", ":")
                text_path = Path(unescaped)
                if text_path.is_file():
                    key = _normalize_text(
                        str(text_path),
                        root=root,
                        cache_dir=cache_dir,
                        cwd=cwd,
                        font_path=font_path,
                    )
                    aux_files[key] = text_path.read_text(encoding="utf-8")
    return filtergraph, aux_files


@contextmanager
def _capture_ffmpeg(root: Path, cache_dir: Path) -> Generator[list[dict[str, Any]]]:
    """Spy on every ``run_ffmpeg`` and ``stream_ffmpeg`` call made by writers."""
    captured: list[dict[str, Any]] = []
    real_run = ffmpeg_run.run_ffmpeg
    real_stream = ffmpeg_run.stream_ffmpeg
    font_path = watermark.resolve_watermark_font()

    def wrapped_run(
        command: list[str],
        *,
        should_cancel: Any = None,
        on_progress: Any = None,
        timeout: float = ffmpeg_run.FFMPEG_TIMEOUT_SECONDS,
        cwd: Path | None = None,
    ) -> str:
        norm_args = _normalize_command(
            command, root=root, cache_dir=cache_dir, cwd=cwd, font_path=font_path
        )
        filtergraph, aux_files = _extract_filtergraph_and_aux(
            command, root=root, cache_dir=cache_dir, cwd=cwd, font_path=font_path
        )
        entry: dict[str, Any] = {"kind": "run", "args": norm_args}
        if filtergraph is not None:
            entry["filtergraph"] = filtergraph
        if aux_files:
            entry["aux_files"] = aux_files
        captured.append(entry)
        return real_run(
            command,
            should_cancel=should_cancel,
            on_progress=on_progress,
            timeout=timeout,
            cwd=cwd,
        )

    def wrapped_stream(
        command: list[str],
        chunk_size: int,
        on_chunk: Any,
        *,
        should_cancel: Any = None,
        timeout: float = ffmpeg_run.FFMPEG_TIMEOUT_SECONDS,
    ) -> str:
        norm_args = _normalize_command(
            command, root=root, cache_dir=cache_dir, cwd=None, font_path=font_path
        )
        captured.append({"kind": "stream", "args": norm_args})
        return real_stream(
            command,
            chunk_size,
            on_chunk,
            should_cancel=should_cancel,
            timeout=timeout,
        )

    with ExitStack() as stack:
        for mod in _RUN_FFMPEG_MODULES:
            stack.enter_context(patch.object(mod, "run_ffmpeg", wrapped_run))
        for mod in _STREAM_FFMPEG_MODULES:
            stack.enter_context(patch.object(mod, "stream_ffmpeg", wrapped_stream))
        yield captured


def _downsample_grid(array: np.ndarray, size: int = 8) -> list[list[float]]:
    """Average-pooled ``size x size`` grid of per-channel values in 0..255."""
    height, width, channels = array.shape
    row_edges = np.linspace(0, height, size + 1, dtype=int)
    col_edges = np.linspace(0, width, size + 1, dtype=int)
    cells: list[list[float]] = []
    for r in range(size):
        r0, r1 = int(row_edges[r]), max(int(row_edges[r]) + 1, int(row_edges[r + 1]))
        for c in range(size):
            c0, c1 = int(col_edges[c]), max(int(col_edges[c]) + 1, int(col_edges[c + 1]))
            block = array[r0:r1, c0:c1]
            means = block.reshape(-1, channels).mean(axis=0)
            cells.append([round(float(v), 2) for v in means])
    return cells


def _fingerprint_image(path: Path) -> dict[str, Any]:
    with Image.open(path) as opened:
        fmt = opened.format or path.suffix.lstrip(".").upper()
        width, height = opened.size
        mode = opened.mode
        rgba = opened.convert("RGBA")
        arr = np.asarray(rgba, dtype=np.uint8)
    flat = arr.reshape(-1, 4).astype(np.float64)
    return {
        "kind": "image",
        "format": fmt,
        "width": width,
        "height": height,
        "mode": mode,
        "sha256": hashlib.sha256(arr.tobytes()).hexdigest(),
        "summary": {
            "channel_mean": [round(float(v), 4) for v in flat.mean(axis=0)],
            "channel_std": [round(float(v), 4) for v in flat.std(axis=0)],
            "grid_rgba": _downsample_grid(arr, size=8),
        },
    }


def _fingerprint_animated_image(path: Path) -> dict[str, Any]:
    hasher = hashlib.sha256()
    durations: list[int | None] = []
    grids: list[list[list[float]]] = []
    channel_sum = np.zeros(4, dtype=np.float64)
    channel_sq_sum = np.zeros(4, dtype=np.float64)
    pixel_count = 0

    with Image.open(path) as opened:
        fmt = opened.format or path.suffix.lstrip(".").upper()
        width, height = opened.size
        loop = opened.info.get("loop")
        for frame in ImageSequence.Iterator(opened):
            durations.append(frame.info.get("duration"))
            arr = np.asarray(frame.convert("RGBA"), dtype=np.uint8)
            hasher.update(arr.tobytes())
            flat = arr.reshape(-1, 4).astype(np.float64)
            channel_sum += flat.sum(axis=0)
            channel_sq_sum += (flat * flat).sum(axis=0)
            pixel_count += flat.shape[0]
            grids.append(_downsample_grid(arr, size=6))

    mean = channel_sum / max(1, pixel_count)
    var = np.maximum(0.0, channel_sq_sum / max(1, pixel_count) - mean * mean)
    sample_indices = sorted({0, len(grids) // 2, max(0, len(grids) - 1)}) if grids else []
    return {
        "kind": "animated_image",
        "format": fmt,
        "width": width,
        "height": height,
        "frame_count": len(grids),
        "durations": durations,
        "loop": loop,
        "frames_sha256": hasher.hexdigest(),
        "summary": {
            "channel_mean": [round(float(v), 4) for v in mean],
            "channel_std": [round(float(v), 4) for v in np.sqrt(var)],
            "sampled_grids": [grids[i] for i in sample_indices],
        },
    }


def _probe_streams(executable: str, path: Path) -> dict[str, Any]:
    result = subprocess.run(
        [executable, "-nostdin", "-hide_banner", "-i", str(path)],
        capture_output=True,
        timeout=30,
        check=False,
    )
    stderr = result.stderr.decode("utf-8", errors="replace")
    video_match = re.search(
        r"^\s*Stream #\S+: Video: [^\n]*?,\s*(\d+)x(\d+)\b",
        stderr,
        re.MULTILINE,
    )
    audio_match = re.search(
        r"^\s*Stream #\S+: Audio: (?P<codec>\w+)[^,\n]*,\s*(?P<rate>\d+)\s*Hz,\s*(?P<layout>[^,\n]+)",
        stderr,
        re.MULTILINE,
    )
    channels = None
    if audio_match:
        layout = audio_match.group("layout").strip().lower()
        if "mono" in layout or layout == "1 channels":
            channels = 1
        elif "stereo" in layout or layout == "2 channels":
            channels = 2
        else:
            count_match = re.search(r"(\d+)\s*channels", layout)
            channels = int(count_match.group(1)) if count_match else 2
    return {
        "video": (int(video_match.group(1)), int(video_match.group(2))) if video_match else None,
        "audio": (int(audio_match.group("rate")), channels) if audio_match and channels else None,
        "stderr": stderr,
    }


def _read_exact(stream: io.BufferedIOBase | Any, size: int) -> bytes:
    chunks: list[bytes] = []
    remaining = size
    while remaining > 0:
        piece = stream.read(remaining)
        if not piece:
            break
        chunks.append(piece)
        remaining -= len(piece)
    return b"".join(chunks)


def _decode_video_stream(executable: str, path: Path, width: int, height: int) -> dict[str, Any]:
    """Stream RGB24 frames via ffmpeg so large 1080p renders stay low-memory."""
    frame_size = width * height * 3
    cmd = [
        executable,
        *ffmpeg_run.FFMPEG_QUIET_ARGS,
        "-i",
        str(path),
        "-map",
        "0:v:0",
        "-fps_mode",
        "passthrough",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "pipe:1",
    ]
    hasher = hashlib.sha256()
    channel_sum = np.zeros(3, dtype=np.float64)
    channel_sq_sum = np.zeros(3, dtype=np.float64)
    pixel_count = 0
    frame_count = 0
    grids: list[list[list[float]]] = []

    with subprocess.Popen(
        cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE
    ) as proc:
        assert proc.stdout is not None and proc.stderr is not None
        while True:
            raw = _read_exact(proc.stdout, frame_size)
            if not raw:
                break
            if len(raw) != frame_size:
                raise RuntimeError(f"Short video frame read ({len(raw)} != {frame_size})")
            hasher.update(raw)
            arr = np.frombuffer(raw, dtype=np.uint8).reshape(height, width, 3)
            flat = arr.reshape(-1, 3).astype(np.float64)
            channel_sum += flat.sum(axis=0)
            channel_sq_sum += (flat * flat).sum(axis=0)
            pixel_count += flat.shape[0]
            grids.append(_downsample_grid(arr, size=8))
            frame_count += 1
        stderr_data = proc.stderr.read().decode("utf-8", errors="replace").strip()
        returncode = proc.wait(timeout=60)
        if returncode != 0:
            raise RuntimeError(f"ffmpeg rawvideo decode failed: {stderr_data}")

    mean = channel_sum / max(1, pixel_count)
    var = np.maximum(0.0, channel_sq_sum / max(1, pixel_count) - mean * mean)
    sample_indices = sorted({0, frame_count // 2, max(0, frame_count - 1)}) if grids else []
    return {
        "width": width,
        "height": height,
        "frame_count": frame_count,
        "frames_sha256": hasher.hexdigest(),
        "summary": {
            "channel_mean": [round(float(v), 4) for v in mean],
            "channel_std": [round(float(v), 4) for v in np.sqrt(var)],
            "sampled_grids": [grids[i] for i in sample_indices],
        },
    }


def _decode_audio_stream(
    executable: str, path: Path, sample_rate: int, channels: int
) -> dict[str, Any]:
    cmd = [
        executable,
        *ffmpeg_run.FFMPEG_QUIET_ARGS,
        "-i",
        str(path),
        "-map",
        "0:a:0",
        "-f",
        "s16le",
        "-acodec",
        "pcm_s16le",
        "pipe:1",
    ]
    result = subprocess.run(cmd, capture_output=True, timeout=60, check=True)
    raw = result.stdout
    samples = np.frombuffer(raw, dtype="<i2").astype(np.float64) / 32768.0
    frame_count = samples.size // max(1, channels)
    rms = float(np.sqrt(np.mean(samples * samples))) if samples.size else 0.0
    peak = float(np.max(np.abs(samples))) if samples.size else 0.0
    segments = 8
    envelope: list[float] = []
    if samples.size:
        edges = np.linspace(0, samples.size, segments + 1, dtype=int)
        for i in range(segments):
            part = samples[int(edges[i]) : int(edges[i + 1])]
            val = float(np.sqrt(np.mean(part * part))) if part.size else 0.0
            envelope.append(round(val, 5))
    return {
        "sample_rate": sample_rate,
        "channels": channels,
        "sample_count": frame_count,
        "pcm_sha256": hashlib.sha256(raw).hexdigest(),
        "summary": {
            "rms": round(rms, 5),
            "peak": round(peak, 5),
            "envelope": envelope,
        },
    }


def _fingerprint_video_file(executable: str, path: Path) -> dict[str, Any]:
    probed = _probe_streams(executable, path)
    if probed["video"] is None:
        raise RuntimeError(f"Expected video stream in {path.name}")
    width, height = probed["video"]
    result: dict[str, Any] = {
        "kind": "video",
        "video": _decode_video_stream(executable, path, width, height),
        "audio": None,
    }
    if probed["audio"] is not None:
        rate, channels = probed["audio"]
        result["audio"] = _decode_audio_stream(executable, path, rate, channels)
    return result


def _fingerprint_audio_file(executable: str, path: Path) -> dict[str, Any]:
    probed = _probe_streams(executable, path)
    if probed["audio"] is None:
        raise RuntimeError(f"Expected audio stream in {path.name}")
    rate, channels = probed["audio"]
    return {
        "kind": "audio",
        "audio": _decode_audio_stream(executable, path, rate, channels),
    }


def _extract_image_metadata(path: Path) -> dict[str, Any]:
    raw = path.read_bytes()
    is_png = raw.startswith(PNG_SIGNATURE)
    png_text: list[list[str]] = []
    has_png_time = False
    xmp_text: str | None = None

    if is_png:
        for chunk_type, chunk in iter_png_chunks(raw):
            payload = chunk[8:-4]
            if chunk_type == b"tIME":
                has_png_time = True
            elif chunk_type == b"tEXt":
                key, _, val = payload.partition(b"\x00")
                png_text.append(
                    ["tEXt", key.decode("latin1"), val.decode("utf-8", errors="replace")]
                )
            elif chunk_type == b"zTXt":
                key, _, rest = payload.partition(b"\x00")
                text = zlib.decompress(rest[1:]).decode("utf-8", errors="replace") if rest else ""
                png_text.append(["zTXt", key.decode("latin1"), text])
            elif chunk_type == b"iTXt":
                key, _, rest = payload.partition(b"\x00")
                # iTXt: comp_flag(1), comp_method(1), lang\0, trans\0, text
                body = rest[2:] if len(rest) >= 2 else b""
                _, _, after_lang = body.partition(b"\x00")
                _, _, text_bytes = after_lang.partition(b"\x00")
                decoded = text_bytes.decode("utf-8", errors="replace")
                key_str = key.decode("latin1")
                if key == b"XML:com.adobe.xmp":
                    xmp_text = decoded
                png_text.append(["iTXt", key_str, decoded])

    with Image.open(io.BytesIO(raw)) as opened:
        exif_obj = opened.getexif()
        exif_tags: dict[str, Any] = {}
        for tag, value in exif_obj.items():
            name = _EXIF_TAG_NAMES.get(tag, f"0x{tag:04x}")
            exif_tags[name] = (
                value.decode("utf-8", errors="replace") if isinstance(value, bytes) else value
            )
        info = dict(opened.info)

    if xmp_text is None and isinstance(info.get("xmp"), bytes):
        xmp_text = info["xmp"].decode("utf-8", errors="replace")

    comment_raw = info.get("comment")
    if isinstance(comment_raw, bytes):
        comment: str | None = comment_raw.decode("utf-8", errors="replace")
    elif isinstance(comment_raw, str):
        comment = comment_raw
    else:
        comment = None

    dpi_raw = info.get("dpi")
    dpi = (
        [round(float(dpi_raw[0]), 2), round(float(dpi_raw[1]), 2)]
        if isinstance(dpi_raw, tuple) and len(dpi_raw) == 2
        else None
    )

    return {
        "exif": exif_tags,
        "has_orientation_in_exif": "Orientation" in exif_tags,
        "xmp": xmp_text,
        "has_orientation_in_xmp": bool(xmp_text and _XMP_ORIENTATION_RE.search(xmp_text)),
        "comment": comment,
        "png_text": sorted(png_text),
        "has_png_time": has_png_time,
        "has_icc": bool(info.get("icc_profile")),
        "dpi": dpi,
    }


def _normalize_meta_value(value: str) -> str:
    value = _LAVF_VERSION_RE.sub("Lavf<VERSION>", value)
    value = _LAVC_VERSION_RE.sub("Lavc<VERSION>", value)
    return value


def _extract_container_metadata(executable: str, path: Path) -> dict[str, Any]:
    """Parse container and stream Metadata sections from ``ffmpeg -i``."""
    probed = _probe_streams(executable, path)
    container: dict[str, str] = {}
    streams: list[dict[str, str]] = []
    section: str | None = None
    current_stream: dict[str, str] | None = None

    for line in probed["stderr"].splitlines():
        if line.startswith("  Metadata:"):
            section = "container"
            continue
        if line.startswith("  Stream #"):
            section = None
            current_stream = {}
            streams.append(current_stream)
            continue
        if line.startswith("    Metadata:") and current_stream is not None:
            section = "stream"
            continue
        if section == "container":
            if line.startswith("    ") and ":" in line:
                key, _, val = line.strip().partition(":")
                container[key.strip()] = _normalize_meta_value(val.strip())
            else:
                section = None
        elif section == "stream" and current_stream is not None:
            if line.startswith("      ") and ":" in line:
                key, _, val = line.strip().partition(":")
                current_stream[key.strip()] = _normalize_meta_value(val.strip())
            else:
                section = None

    return {"container": container, "streams": streams}


def _max_abs_diff_nested(first: Any, second: Any) -> float:
    a = np.asarray(first, dtype=np.float64)
    b = np.asarray(second, dtype=np.float64)
    if a.shape != b.shape:
        return float("inf")
    return float(np.max(np.abs(a - b))) if a.size else 0.0


def _wait_for_export(engine: Any, export_id: str, *, timeout: float = 120.0) -> Any:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        state = next(
            s for s in video_project_export.list_exports(engine=engine) if s.id == export_id
        )
        if state.status != "running":
            return state
        time.sleep(0.05)
    raise TimeoutError(f"Export {export_id} did not finish within {timeout}s")


class _GoldenBaseTestCase(unittest.TestCase):
    def setUp(self) -> None:
        self._cache_tmp = tempfile.TemporaryDirectory(prefix="dataforge-golden-cache-")
        self.addCleanup(self._cache_tmp.cleanup)
        self.cache_dir = Path(self._cache_tmp.name)
        env_patch = patch.dict(os.environ, {"DATAFORGE_THUMBNAIL_CACHE": self._cache_tmp.name})
        env_patch.start()
        self.addCleanup(env_patch.stop)

    def _require_golden(self) -> dict[str, Any]:
        golden = _load_golden()
        if golden is None:
            self.skipTest(
                f"No golden media baseline recorded for {sys.platform} ({GOLDEN_PATH.name})"
            )
        return golden

    def _record_or_assert_render(
        self,
        case_name: str,
        actual: dict[str, Any],
        *,
        strict_pixels: bool = False,
    ) -> None:
        global _golden_dirty
        golden = self._require_golden()
        if _UPDATE_GOLDEN:
            golden.setdefault("renders", {})[case_name] = actual
            _golden_dirty = True
            return

        renders = golden.get("renders", {})
        self.assertIn(case_name, renders, f"Missing golden render case {case_name!r}")
        expected = renders[case_name]
        self.assertEqual(
            actual["ffmpeg_commands"],
            expected["ffmpeg_commands"],
            f"[{case_name}] ffmpeg commands diverged",
        )
        self.assertEqual(
            sorted(actual["outputs"].keys()),
            sorted(expected["outputs"].keys()),
            f"[{case_name}] output file set diverged",
        )
        for out_name, act_out in actual["outputs"].items():
            exp_out = expected["outputs"][out_name]
            self.assertEqual(
                act_out["metadata"],
                exp_out["metadata"],
                f"[{case_name}:{out_name}] metadata diverged",
            )
            self.assertEqual(
                act_out["timestamps"],
                exp_out["timestamps"],
                f"[{case_name}:{out_name}] timestamps diverged",
            )
            self._assert_media_matches(
                f"{case_name}:{out_name}",
                act_out["media"],
                exp_out["media"],
                strict=strict_pixels,
            )

    def _record_or_assert_timestamp(self, case_name: str, actual: Mapping[str, Any]) -> None:
        global _golden_dirty
        golden = self._require_golden()
        if _UPDATE_GOLDEN:
            golden.setdefault("timestamps", {})[case_name] = dict(actual)
            _golden_dirty = True
            return

        timestamps = golden.get("timestamps", {})
        self.assertIn(case_name, timestamps, f"Missing golden timestamp case {case_name!r}")
        self.assertEqual(dict(actual), timestamps[case_name], f"[{case_name}] timestamps diverged")

    def _assert_media_matches(
        self, label: str, actual: dict[str, Any], expected: dict[str, Any], *, strict: bool
    ) -> None:
        kind = expected["kind"]
        self.assertEqual(actual["kind"], kind, f"[{label}] media kind changed")
        if kind == "image":
            self._assert_image_matches(label, actual, expected, strict=strict)
        elif kind == "animated_image":
            self._assert_animated_matches(label, actual, expected, strict=strict)
        elif kind == "video":
            self._assert_video_stream_matches(
                f"{label}:video", actual["video"], expected["video"], strict=strict
            )
            if expected["audio"] is None:
                self.assertIsNone(actual["audio"], f"[{label}] unexpected audio stream")
            else:
                self.assertIsNotNone(actual["audio"], f"[{label}] missing audio stream")
                self._assert_audio_stream_matches(
                    f"{label}:audio", actual["audio"], expected["audio"], strict=strict
                )
        elif kind == "audio":
            self._assert_audio_stream_matches(
                f"{label}:audio", actual["audio"], expected["audio"], strict=strict
            )
        else:
            raise AssertionError(f"Unknown media kind: {kind}")

    def _assert_image_matches(
        self, label: str, actual: dict[str, Any], expected: dict[str, Any], *, strict: bool
    ) -> None:
        for key in ("format", "width", "height", "mode"):
            self.assertEqual(actual[key], expected[key], f"[{label}] image {key} changed")
        if actual["sha256"] == expected["sha256"]:
            return
        if strict:
            self.fail(
                f"[{label}] strict image sha256 mismatch: "
                f"{actual['sha256']} != {expected['sha256']}"
            )
        self._assert_pixel_summary(
            label,
            actual["summary"],
            expected["summary"],
            mean_tol=float(TOLERANCES["image_channel_mean"]),
            std_tol=float(TOLERANCES["image_channel_std"]),
            grid_tol=float(TOLERANCES["image_grid_max_diff"]),
            grid_key="grid_rgba",
        )

    def _assert_animated_matches(
        self, label: str, actual: dict[str, Any], expected: dict[str, Any], *, strict: bool
    ) -> None:
        for key in ("format", "width", "height", "frame_count", "durations", "loop"):
            self.assertEqual(actual[key], expected[key], f"[{label}] animation {key} changed")
        if actual["frames_sha256"] == expected["frames_sha256"]:
            return
        if strict:
            self.fail(
                f"[{label}] strict animated frames_sha256 mismatch: "
                f"{actual['frames_sha256']} != {expected['frames_sha256']}"
            )
        self._assert_pixel_summary(
            label,
            actual["summary"],
            expected["summary"],
            mean_tol=float(TOLERANCES["image_channel_mean"]),
            std_tol=float(TOLERANCES["image_channel_std"]),
            grid_tol=float(TOLERANCES["image_grid_max_diff"]),
            grid_key="sampled_grids",
        )

    def _assert_video_stream_matches(
        self, label: str, actual: dict[str, Any], expected: dict[str, Any], *, strict: bool
    ) -> None:
        for key in ("width", "height", "frame_count"):
            self.assertEqual(actual[key], expected[key], f"[{label}] video {key} changed")
        if actual["frames_sha256"] == expected["frames_sha256"]:
            return
        if strict:
            self.fail(
                f"[{label}] strict video frames_sha256 mismatch: "
                f"{actual['frames_sha256']} != {expected['frames_sha256']}"
            )
        self._assert_pixel_summary(
            label,
            actual["summary"],
            expected["summary"],
            mean_tol=float(TOLERANCES["video_channel_mean"]),
            std_tol=float(TOLERANCES["video_channel_std"]),
            grid_tol=float(TOLERANCES["video_grid_max_diff"]),
            grid_key="sampled_grids",
        )

    def _assert_pixel_summary(
        self,
        label: str,
        actual: dict[str, Any],
        expected: dict[str, Any],
        *,
        mean_tol: float,
        std_tol: float,
        grid_tol: float,
        grid_key: str,
    ) -> None:
        mean_diff = _max_abs_diff_nested(actual["channel_mean"], expected["channel_mean"])
        std_diff = _max_abs_diff_nested(actual["channel_std"], expected["channel_std"])
        grid_diff = _max_abs_diff_nested(actual[grid_key], expected[grid_key])
        self.assertLessEqual(mean_diff, mean_tol, f"[{label}] channel_mean diff {mean_diff}")
        self.assertLessEqual(std_diff, std_tol, f"[{label}] channel_std diff {std_diff}")
        self.assertLessEqual(grid_diff, grid_tol, f"[{label}] {grid_key} diff {grid_diff}")

    def _assert_audio_stream_matches(
        self, label: str, actual: dict[str, Any], expected: dict[str, Any], *, strict: bool
    ) -> None:
        for key in ("sample_rate", "channels"):
            self.assertEqual(actual[key], expected[key], f"[{label}] audio {key} changed")
        sample_diff = abs(actual["sample_count"] - expected["sample_count"])
        max_samples = 0 if strict else int(TOLERANCES["audio_sample_count"])
        self.assertLessEqual(
            sample_diff, max_samples, f"[{label}] audio sample_count diff {sample_diff}"
        )
        if actual["pcm_sha256"] == expected["pcm_sha256"]:
            return
        if strict:
            self.fail(
                f"[{label}] strict audio pcm_sha256 mismatch: "
                f"{actual['pcm_sha256']} != {expected['pcm_sha256']}"
            )
        act_sum = actual["summary"]
        exp_sum = expected["summary"]
        rms_diff = abs(act_sum["rms"] - exp_sum["rms"])
        peak_diff = abs(act_sum["peak"] - exp_sum["peak"])
        env_diff = _max_abs_diff_nested(act_sum["envelope"], exp_sum["envelope"])
        self.assertLessEqual(rms_diff, float(TOLERANCES["audio_rms"]), f"[{label}] rms diff")
        self.assertLessEqual(peak_diff, float(TOLERANCES["audio_peak"]), f"[{label}] peak diff")
        self.assertLessEqual(
            env_diff, float(TOLERANCES["audio_envelope_max_diff"]), f"[{label}] envelope diff"
        )


@unittest.skipUnless(ffmpeg_path(), "ffmpeg is required for golden media tests")
class GoldenMediaRenderTests(_GoldenBaseTestCase):
    """Golden verification for every writer that renders or rewrites media."""

    def _ffmpeg(self) -> str:
        executable = ffmpeg_path()
        assert executable is not None
        return executable

    def test_image_edit_png_keeps_metadata_and_drops_orientation(self) -> None:
        with TempMediaFolder() as root:
            media = _write_rich_png(root / "photo.png", orientation=6)
            _set_file_times(media, SOURCE_TIME)
            ref_created, ref_modified = _stat_times(media)

            spec = ImageEditSpec(
                crop=EditCropRect(x=0.1, y=0.1, width=0.8, height=0.8),
                mirror_h=True,
                rotate=90,
                scale=0.75,
                masks=[MaskRegion(x=0.15, y=0.15, width=0.25, height=0.25, mode="blackout")],
                adjust=ColorAdjust(exposure=0.15, contrast=0.1, saturation=0.1),
            )
            with _capture_ffmpeg(root, self.cache_dir) as commands:
                image_edit.apply_image_edit(media, spec, changes=_CTX.changes)

            meta = _extract_image_metadata(media)
            self.assertFalse(meta["has_orientation_in_exif"])
            self.assertFalse(meta["has_orientation_in_xmp"])
            self.assertEqual(meta["exif"].get("Artist"), "Golden Author")
            self.assertEqual(meta["exif"].get("Software"), "Golden Studio")
            self.assertIn("<dc:title>Golden PNG</dc:title>", meta["xmp"] or "")
            self.assertIn(["tEXt", "prompt", "neutral test prompt"], meta["png_text"])
            self.assertIn(["zTXt", "Comment", "compressed golden note"], meta["png_text"])

            self._record_or_assert_render(
                "image_edit_png",
                {
                    "ffmpeg_commands": commands,
                    "outputs": {
                        "photo.png": {
                            "media": _fingerprint_image(media),
                            "metadata": meta,
                            "timestamps": _timestamp_relation(media, ref_created, ref_modified),
                        }
                    },
                },
            )

    def test_image_edit_jpeg_keeps_metadata_and_drops_orientation(self) -> None:
        with TempMediaFolder() as root:
            media = _write_rich_jpeg(root / "photo.jpg", orientation=6)
            _set_file_times(media, SOURCE_TIME)
            ref_created, ref_modified = _stat_times(media)

            spec = ImageEditSpec(
                crop=EditCropRect(x=0.05, y=0.05, width=0.9, height=0.9),
                adjust=ColorAdjust(exposure=0.1, warmth=0.15, definition=0.2),
            )
            with _capture_ffmpeg(root, self.cache_dir) as commands:
                image_edit.apply_image_edit(media, spec, changes=_CTX.changes)

            meta = _extract_image_metadata(media)
            self.assertFalse(meta["has_orientation_in_exif"])
            self.assertFalse(meta["has_orientation_in_xmp"])
            self.assertEqual(meta["exif"].get("Artist"), "Golden Author")
            self.assertEqual(meta["exif"].get("Make"), "Golden Maker")
            self.assertIn("<dc:title>Golden JPEG</dc:title>", meta["xmp"] or "")
            self.assertEqual(meta["comment"], "golden jpeg comment")

            self._record_or_assert_render(
                "image_edit_jpeg",
                {
                    "ffmpeg_commands": commands,
                    "outputs": {
                        "photo.jpg": {
                            "media": _fingerprint_image(media),
                            "metadata": meta,
                            "timestamps": _timestamp_relation(media, ref_created, ref_modified),
                        }
                    },
                },
            )

    def test_video_edit_sample_and_audio_tracks(self) -> None:
        executable = self._ffmpeg()
        with TempMediaFolder() as root:
            sample = root / "beach_rays.mp4"
            shutil.copy2(SAMPLE_MEDIA_DIR / "beach_rays.mp4", sample)
            _set_file_times(sample, SOURCE_TIME)
            ref_created, ref_modified = _stat_times(sample)

            sample_spec = VideoEditSpec(
                trim_start=0.2,
                trim_end=1.2,
                crop=EditCropRect(x=0.1, y=0.1, width=0.8, height=0.8),
                scale=0.5,
                speed=1.25,
                masks=[MaskRegion(x=0.1, y=0.1, width=0.2, height=0.2, mode="blackout")],
                adjust=ColorAdjust(exposure=0.2, saturation=0.15),
            )
            with _capture_ffmpeg(root, self.cache_dir) as sample_commands:
                video_edit.apply_video_edit(
                    sample, sample_spec, ffmpeg=executable, changes=_CTX.changes
                )

            self._record_or_assert_render(
                "video_edit_sample",
                {
                    "ffmpeg_commands": sample_commands,
                    "outputs": {
                        "beach_rays.mp4": {
                            "media": _fingerprint_video_file(executable, sample),
                            "metadata": _extract_container_metadata(executable, sample),
                            "timestamps": _timestamp_relation(sample, ref_created, ref_modified),
                        }
                    },
                },
            )

        with TempMediaFolder() as root:
            av_clip = root / "av_clip.mp4"
            av_clip.write_bytes(playable_video_bytes(audio=True, duration=1.5))
            _set_file_times(av_clip, SOURCE_TIME)
            ref_created, ref_modified = _stat_times(av_clip)

            av_spec = VideoEditSpec(
                trim_start=0.1,
                trim_end=1.1,
                speed=1.25,
                volume=0.75,
                adjust=ColorAdjust(definition=0.25),
            )
            with _capture_ffmpeg(root, self.cache_dir) as av_commands:
                video_edit.apply_video_edit(
                    av_clip, av_spec, ffmpeg=executable, changes=_CTX.changes
                )

            self._record_or_assert_render(
                "video_edit_with_audio",
                {
                    "ffmpeg_commands": av_commands,
                    "outputs": {
                        "av_clip.mp4": {
                            "media": _fingerprint_video_file(executable, av_clip),
                            "metadata": _extract_container_metadata(executable, av_clip),
                            "timestamps": _timestamp_relation(av_clip, ref_created, ref_modified),
                        }
                    },
                },
            )

    def test_audio_edit_wav_and_tagged_mp3(self) -> None:
        executable = self._ffmpeg()
        with TempMediaFolder() as root:
            wav = root / "test.wav"
            shutil.copy2(SAMPLE_MEDIA_DIR / "test.wav", wav)
            _set_file_times(wav, SOURCE_TIME)
            ref_created, ref_modified = _stat_times(wav)

            wav_spec = AudioEditSpec(
                trim_start=0.1,
                trim_end=1.2,
                fade_in=0.15,
                fade_out=0.2,
                volume=0.8,
                speed=1.1,
                effects=AudioEffects(low_cut=80, bass=2.0, treble=-1.5),
            )
            with _capture_ffmpeg(root, self.cache_dir) as wav_commands:
                audio_edit.apply_audio_edit(
                    wav,
                    wav_spec,
                    ffmpeg=executable,
                    changes=_CTX.changes,
                    media_cache=_CTX.media_cache,
                )

            self._record_or_assert_render(
                "audio_edit_wav",
                {
                    "ffmpeg_commands": wav_commands,
                    "outputs": {
                        "test.wav": {
                            "media": _fingerprint_audio_file(executable, wav),
                            "metadata": _extract_container_metadata(executable, wav),
                            "timestamps": _timestamp_relation(wav, ref_created, ref_modified),
                        }
                    },
                },
            )

        with TempMediaFolder() as root:
            mp3 = _write_tagged_mp3(executable, SAMPLE_MEDIA_DIR / "test.wav", root / "tone.mp3")
            _set_file_times(mp3, SOURCE_TIME)
            ref_created, ref_modified = _stat_times(mp3)

            mp3_spec = AudioEditSpec(
                trim_start=0.05,
                trim_end=1.2,
                fade_in=0.1,
                level="normalize",
                pitch=2,
            )
            with _capture_ffmpeg(root, self.cache_dir) as mp3_commands:
                audio_edit.apply_audio_edit(
                    mp3,
                    mp3_spec,
                    ffmpeg=executable,
                    changes=_CTX.changes,
                    media_cache=_CTX.media_cache,
                )

            meta = _extract_container_metadata(executable, mp3)
            self.assertEqual(meta["container"].get("title"), "Golden Tone")
            self.assertEqual(meta["container"].get("artist"), "Golden Author")

            self._record_or_assert_render(
                "audio_edit_mp3_normalize_pitch",
                {
                    "ffmpeg_commands": mp3_commands,
                    "outputs": {
                        "tone.mp3": {
                            "media": _fingerprint_audio_file(executable, mp3),
                            "metadata": meta,
                            "timestamps": _timestamp_relation(mp3, ref_created, ref_modified),
                        }
                    },
                },
            )

    def test_strip_metadata_images_and_video(self) -> None:
        executable = self._ffmpeg()
        with TempMediaFolder() as root:
            png = _write_rich_png(root / "photo.png", orientation=6)
            jpg = _write_rich_jpeg(root / "photo.jpg", orientation=6)
            webp = _write_rich_webp(root / "photo.webp", orientation=6)
            video = _write_tagged_video(
                executable, SAMPLE_MEDIA_DIR / "beach_rays.mp4", root / "clip.mp4"
            )
            for item in (png, jpg, webp, video):
                _set_file_times(item, SOURCE_TIME)
            png_ref = _stat_times(png)
            jpg_ref = _stat_times(jpg)
            webp_ref = _stat_times(webp)
            vid_ref = _stat_times(video)

            with _capture_ffmpeg(root, self.cache_dir) as commands:
                result = strip_metadata.run_strip_metadata_job(
                    root,
                    ffmpeg=executable,
                    selected_paths=[png, jpg, webp, video],
                    changes=_CTX.changes,
                )
            self.assertEqual(result["stats"]["image_success"], 3)
            self.assertEqual(result["stats"]["video_success"], 1)

            png_meta = _extract_image_metadata(png)
            jpg_meta = _extract_image_metadata(jpg)
            webp_meta = _extract_image_metadata(webp)
            vid_meta = _extract_container_metadata(executable, video)
            self.assertEqual(png_meta["exif"], {"Orientation": 6})
            self.assertIsNone(png_meta["xmp"])
            self.assertEqual(png_meta["png_text"], [])
            self.assertFalse(png_meta["has_png_time"])
            self.assertEqual(jpg_meta["exif"], {"Orientation": 6})
            self.assertIsNone(jpg_meta["xmp"])
            self.assertIsNone(jpg_meta["comment"])
            self.assertEqual(webp_meta["exif"], {"Orientation": 6})
            self.assertIsNone(webp_meta["xmp"])
            for stripped_key in ("title", "artist", "comment", "encoder"):
                self.assertNotIn(stripped_key, vid_meta["container"])

            self._record_or_assert_render(
                "strip_metadata",
                {
                    "ffmpeg_commands": commands,
                    "outputs": {
                        "photo.png": {
                            "media": _fingerprint_image(png),
                            "metadata": png_meta,
                            "timestamps": _timestamp_relation(png, *png_ref),
                        },
                        "photo.jpg": {
                            "media": _fingerprint_image(jpg),
                            "metadata": jpg_meta,
                            "timestamps": _timestamp_relation(jpg, *jpg_ref),
                        },
                        "photo.webp": {
                            "media": _fingerprint_image(webp),
                            "metadata": webp_meta,
                            "timestamps": _timestamp_relation(webp, *webp_ref),
                        },
                        "clip.mp4": {
                            "media": _fingerprint_video_file(executable, video),
                            "metadata": vid_meta,
                            "timestamps": _timestamp_relation(video, *vid_ref),
                        },
                    },
                },
                strict_pixels=True,
            )

    def test_auto_adjust_image_and_video(self) -> None:
        executable = self._ffmpeg()
        with TempMediaFolder() as root:
            image = root / "city_night.jpg"
            video = root / "beach_rays.mp4"
            shutil.copy2(SAMPLE_MEDIA_DIR / "city_night.jpg", image)
            shutil.copy2(SAMPLE_MEDIA_DIR / "beach_rays.mp4", video)
            _set_file_times(image, SOURCE_TIME)
            _set_file_times(video, SOURCE_TIME)
            img_ref = _stat_times(image)
            vid_ref = _stat_times(video)

            with _capture_ffmpeg(root, self.cache_dir) as commands:
                result = auto_adjust.run_auto_adjust_job(
                    root,
                    ffmpeg=executable,
                    selected_paths=[image, video],
                    changes=_CTX.changes,
                )
            self.assertEqual(result["stats"]["image_success"], 1)
            self.assertEqual(result["stats"]["video_success"], 1)

            self._record_or_assert_render(
                "auto_adjust",
                {
                    "ffmpeg_commands": commands,
                    "outputs": {
                        "city_night.jpg": {
                            "media": _fingerprint_image(image),
                            "metadata": _extract_image_metadata(image),
                            "timestamps": _timestamp_relation(image, *img_ref),
                        },
                        "beach_rays.mp4": {
                            "media": _fingerprint_video_file(executable, video),
                            "metadata": _extract_container_metadata(executable, video),
                            "timestamps": _timestamp_relation(video, *vid_ref),
                        },
                    },
                },
            )

    def test_resize_image_and_video(self) -> None:
        executable = self._ffmpeg()
        with TempMediaFolder() as root:
            image = root / "forest_path.jpg"
            video = root / "beach_rays.mp4"
            shutil.copy2(SAMPLE_MEDIA_DIR / "forest_path.jpg", image)
            shutil.copy2(SAMPLE_MEDIA_DIR / "beach_rays.mp4", video)
            _set_file_times(image, SOURCE_TIME)
            _set_file_times(video, SOURCE_TIME)
            img_ref = _stat_times(image)
            vid_ref = _stat_times(video)

            with _capture_ffmpeg(root, self.cache_dir) as commands:
                result = resize.run_resize_job(
                    root,
                    ffmpeg=executable,
                    selected_paths=[image, video],
                    changes=_CTX.changes,
                    megapixels=0.1,
                    multiple=16,
                    mode="larger",
                    frame_rate=12,
                )
            self.assertEqual(result["stats"]["image_success"], 1)
            self.assertEqual(result["stats"]["video_success"], 1)

            self._record_or_assert_render(
                "resize",
                {
                    "ffmpeg_commands": commands,
                    "outputs": {
                        "forest_path.jpg": {
                            "media": _fingerprint_image(image),
                            "metadata": _extract_image_metadata(image),
                            "timestamps": _timestamp_relation(image, *img_ref),
                        },
                        "beach_rays.mp4": {
                            "media": _fingerprint_video_file(executable, video),
                            "metadata": _extract_container_metadata(executable, video),
                            "timestamps": _timestamp_relation(video, *vid_ref),
                        },
                    },
                },
            )

    def test_trim_video(self) -> None:
        executable = self._ffmpeg()
        with TempMediaFolder() as root:
            video = root / "beach_rays.mp4"
            shutil.copy2(SAMPLE_MEDIA_DIR / "beach_rays.mp4", video)
            _set_file_times(video, SOURCE_TIME)
            vid_ref = _stat_times(video)

            run_ctx = RunContext(
                run_id="golden-trim",
                changes=_CTX.changes,
                compute=_CTX.compute,
                settings=_CTX.settings.effective(),
                should_cancel=lambda: False,
                on_progress=None,
                slot=lambda _resource: nullcontext(),
                undo_journal=lambda _record: None,
                thinking_recorder=lambda _t: None,
                events=_CTX.events,
                media_cache=_CTX.media_cache,
                claims=_CTX.claims,
                db=_CTX.db,
                revisions=_CTX.revisions,
                trash=_CTX.trash,
            )
            with _capture_ffmpeg(root, self.cache_dir) as commands:
                result = trim_video.TRIM_VIDEO_OPERATION.run(
                    run_ctx,
                    Scope(folder=root, files=[video]),
                    TrimVideoRunSettings(max_seconds=0.8, keep="middle"),
                    executable,
                )
            self.assertEqual(result.stats["success"], 1)

            self._record_or_assert_render(
                "trim_video",
                {
                    "ffmpeg_commands": commands,
                    "outputs": {
                        "beach_rays.mp4": {
                            "media": _fingerprint_video_file(executable, video),
                            "metadata": _extract_container_metadata(executable, video),
                            "timestamps": _timestamp_relation(video, *vid_ref),
                        }
                    },
                },
            )

    def test_split_video_interval_and_scenes(self) -> None:
        executable = self._ffmpeg()
        with TempMediaFolder() as root:
            video = root / "beach_rays.mp4"
            shutil.copy2(SAMPLE_MEDIA_DIR / "beach_rays.mp4", video)
            _set_file_times(video, SOURCE_TIME)
            vid_ref = _stat_times(video)

            with _capture_ffmpeg(root, self.cache_dir) as commands:
                result = split_video.run_split_video_job(
                    root,
                    ffmpeg=executable,
                    selected_paths=[video],
                    changes=_CTX.changes,
                    mode="interval",
                    interval_seconds=0.8,
                    shortest_seconds=0.5,
                )
            self.assertEqual(result["stats"]["success"], 1)
            clips_dir = root / CLIPS_DIR_NAME
            clips = sorted(clips_dir.glob("*.mp4"))
            self.assertGreaterEqual(len(clips), 2)

            outputs = {
                f"{CLIPS_DIR_NAME}/{clip.name}": {
                    "media": _fingerprint_video_file(executable, clip),
                    "metadata": _extract_container_metadata(executable, clip),
                    "timestamps": _timestamp_relation(clip, *vid_ref),
                }
                for clip in clips
            }
            self._record_or_assert_render(
                "split_video_interval",
                {"ffmpeg_commands": commands, "outputs": outputs},
            )

        with TempMediaFolder() as root:
            scenes = _write_two_scene_video(executable, root / "scenes.mp4")
            _set_file_times(scenes, SOURCE_TIME)
            vid_ref = _stat_times(scenes)

            with _capture_ffmpeg(root, self.cache_dir) as commands:
                result = split_video.run_split_video_job(
                    root,
                    ffmpeg=executable,
                    selected_paths=[scenes],
                    changes=_CTX.changes,
                    mode="scenes",
                    sensitivity="medium",
                    shortest_seconds=0.5,
                )
            self.assertEqual(result["stats"]["success"], 1)
            clips = sorted((root / CLIPS_DIR_NAME).glob("*.mp4"))
            self.assertEqual(len(clips), 2)

            outputs = {
                f"{CLIPS_DIR_NAME}/{clip.name}": {
                    "media": _fingerprint_video_file(executable, clip),
                    "metadata": _extract_container_metadata(executable, clip),
                    "timestamps": _timestamp_relation(clip, *vid_ref),
                }
                for clip in clips
            }
            self._record_or_assert_render(
                "split_video_scenes",
                {"ffmpeg_commands": commands, "outputs": outputs},
            )

    def test_watermark_image_video_gif_and_animated_webp(self) -> None:
        executable = self._ffmpeg()
        if watermark.resolve_watermark_font() is None:
            self.skipTest("A system font is required for watermark golden tests")

        watermark.save_watermark_image(io.BytesIO(_write_watermark_png_bytes()), claims=_CTX.claims)
        self.addCleanup(lambda: watermark.watermark_image_path().unlink(missing_ok=True))

        with TempMediaFolder() as root:
            png = _write_rich_png(root / "photo.png", orientation=6)
            video = root / "beach_rays.mp4"
            shutil.copy2(SAMPLE_MEDIA_DIR / "beach_rays.mp4", video)
            gif = write_gif(root, "loop.gif", frames=6, width=64, height=48, duration_ms=100)
            webp_exif = Image.Exif()
            webp_exif[0x013B] = "Golden Author"
            webp = write_animated_webp(
                root,
                "loop.webp",
                durations=(100, 300, 100, 500),
                width=64,
                height=48,
                exif=webp_exif.tobytes(),
                xmp=_make_xmp("Golden WebP"),
            )
            for item in (png, video, gif, webp):
                _set_file_times(item, SOURCE_TIME)
            refs = {item.name: _stat_times(item) for item in (png, video, gif, webp)}

            with _capture_ffmpeg(root, self.cache_dir) as commands:
                result = watermark.run_watermark_job(
                    root,
                    ffmpeg=executable,
                    selected_paths=[png, video, gif, webp],
                    changes=_CTX.changes,
                    text_enabled=True,
                    text="DataForge Golden",
                    size="medium",
                    opacity=50,
                    position="bottom_right",
                    image_enabled=True,
                    image_size="small",
                    image_opacity=75,
                    image_position="top_right",
                )
            self.assertEqual(result["stats"]["image_success"], 1)
            self.assertEqual(result["stats"]["video_success"], 3)

            out_dir = root / WATERMARK_DIR_NAME
            out_png = out_dir / "photo.png"
            out_video = out_dir / "beach_rays.mp4"
            out_gif = out_dir / "loop.gif"
            out_webp = out_dir / "loop.webp"

            png_meta = _extract_image_metadata(out_png)
            webp_meta = _extract_image_metadata(out_webp)
            self.assertFalse(png_meta["has_orientation_in_exif"])
            self.assertEqual(png_meta["exif"].get("Artist"), "Golden Author")
            self.assertEqual(webp_meta["exif"].get("Artist"), "Golden Author")
            self.assertIn("<dc:title>Golden WebP</dc:title>", webp_meta["xmp"] or "")

            self._record_or_assert_render(
                "watermark",
                {
                    "ffmpeg_commands": commands,
                    "outputs": {
                        f"{WATERMARK_DIR_NAME}/photo.png": {
                            "media": _fingerprint_image(out_png),
                            "metadata": png_meta,
                            "timestamps": _timestamp_relation(out_png, *refs["photo.png"]),
                        },
                        f"{WATERMARK_DIR_NAME}/beach_rays.mp4": {
                            "media": _fingerprint_video_file(executable, out_video),
                            "metadata": _extract_container_metadata(executable, out_video),
                            "timestamps": _timestamp_relation(out_video, *refs["beach_rays.mp4"]),
                        },
                        f"{WATERMARK_DIR_NAME}/loop.gif": {
                            "media": _fingerprint_animated_image(out_gif),
                            "metadata": _extract_image_metadata(out_gif),
                            "timestamps": _timestamp_relation(out_gif, *refs["loop.gif"]),
                        },
                        f"{WATERMARK_DIR_NAME}/loop.webp": {
                            "media": _fingerprint_animated_image(out_webp),
                            "metadata": webp_meta,
                            "timestamps": _timestamp_relation(out_webp, *refs["loop.webp"]),
                        },
                    },
                },
            )

    def test_animation_to_mp4_gif_and_webp(self) -> None:
        executable = self._ffmpeg()
        with TempMediaFolder() as root:
            gif = write_gif(root, "anim_gif.gif", frames=8, width=64, height=48, duration_ms=100)
            webp = write_animated_webp(
                root, "anim_webp.webp", durations=(100, 200, 100, 200), width=64, height=48
            )
            _set_file_times(gif, SOURCE_TIME)
            _set_file_times(webp, SOURCE_TIME)
            gif_ref = _stat_times(gif)
            webp_ref = _stat_times(webp)

            with _capture_ffmpeg(root, self.cache_dir) as commands:
                gif_res = animation_to_mp4.convert_animation_to_mp4(
                    gif, ffmpeg=executable, changes=_CTX.changes
                )
                webp_res = animation_to_mp4.convert_animation_to_mp4(
                    webp, ffmpeg=executable, changes=_CTX.changes
                )

            gif_mp4 = Path(gif_res.path)
            webp_mp4 = Path(webp_res.path)
            self._record_or_assert_render(
                "animation_to_mp4",
                {
                    "ffmpeg_commands": commands,
                    "outputs": {
                        gif_mp4.name: {
                            "media": _fingerprint_video_file(executable, gif_mp4),
                            "metadata": _extract_container_metadata(executable, gif_mp4),
                            "timestamps": _timestamp_relation(gif_mp4, *gif_ref),
                        },
                        webp_mp4.name: {
                            "media": _fingerprint_video_file(executable, webp_mp4),
                            "metadata": _extract_container_metadata(executable, webp_mp4),
                            "timestamps": _timestamp_relation(webp_mp4, *webp_ref),
                        },
                    },
                },
            )

    def test_timeline_export_and_frame_render(self) -> None:
        executable = self._ffmpeg()
        with TempMediaFolder() as root:
            project = _copy_sample_video_project(root)
            source_ref = _stat_times(root / "mountains.mp4")

            engine = _CTX.engine
            with _capture_ffmpeg(root, self.cache_dir) as export_commands:
                started = video_project_export.start_export(
                    root, project, root / "video_project.video-project.json", engine=engine
                )
                state = _wait_for_export(engine, started.id)
            self.assertEqual(state.status, "completed", state.error)
            exported = Path(state.output_path)

            self._record_or_assert_render(
                "timeline_export",
                {
                    "ffmpeg_commands": export_commands,
                    "outputs": {
                        exported.name: {
                            "media": _fingerprint_video_file(executable, exported),
                            "metadata": _extract_container_metadata(executable, exported),
                            "timestamps": _timestamp_relation(exported, *source_ref),
                        }
                    },
                },
            )

            with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as ws:
                workspace = Path(ws)
                frame_out = workspace / "frame.png"
                with _capture_ffmpeg(root, self.cache_dir) as frame_commands:
                    cmd = video_project_render.build_frame(
                        project,
                        root,
                        frame_out,
                        1.35,
                        executable=executable,
                        workspace=workspace,
                        probe_color=lambda path: video_edit.probe_stream_color(executable, path),
                    )
                    ffmpeg_run.run_ffmpeg(cmd, timeout=120, cwd=workspace)

                self._record_or_assert_render(
                    "timeline_frame_render",
                    {
                        "ffmpeg_commands": frame_commands,
                        "outputs": {
                            "frame.png": {
                                "media": _fingerprint_image(frame_out),
                                "metadata": _extract_image_metadata(frame_out),
                                "timestamps": _timestamp_relation(frame_out, *source_ref),
                            }
                        },
                    },
                )

    def test_compatible_h264_copy(self) -> None:
        executable = self._ffmpeg()
        with TempMediaFolder() as root:
            source = root / "av_source.mp4"
            source.write_bytes(playable_video_bytes(audio=True, duration=1.0))
            _set_file_times(source, SOURCE_TIME)
            src_ref = _stat_times(source)

            with _capture_ffmpeg(root, self.cache_dir) as commands:
                result = _CTX.engine.run_and_wait(
                    video_project_compat.COMPATIBLE_COPY_OPERATION_ID,
                    source,
                    video_project_compat.CompatibleCopySettings(executable=executable),
                )
            assert isinstance(result.details, video_project_compat.CompatibleCopyDetails)
            copy_path = Path(result.details.output_path)

            self._record_or_assert_render(
                "compatible_copy",
                {
                    "ffmpeg_commands": commands,
                    "outputs": {
                        copy_path.name: {
                            "media": _fingerprint_video_file(executable, copy_path),
                            "metadata": _extract_container_metadata(executable, copy_path),
                            "timestamps": _timestamp_relation(copy_path, *src_ref),
                        }
                    },
                },
            )

    def test_candidate_accept_keep_metadata_image_and_video(self) -> None:
        executable = self._ffmpeg()
        with TempMediaFolder() as root:
            source_png = _write_rich_png(root / "photo.png", orientation=6)
            _set_file_times(source_png, SOURCE_TIME)
            src_png_ref = _stat_times(source_png)

            staging = comfy_candidates.staging_dir(root)
            staging.mkdir()
            cand_png = staging / "photo.png"
            _gradient_image(64, 48).transpose(Image.Transpose.FLIP_LEFT_RIGHT).save(
                cand_png, format="PNG"
            )
            _set_file_times(cand_png, SECONDARY_TIME)

            source_vid = _write_tagged_video(
                executable, SAMPLE_MEDIA_DIR / "beach_rays.mp4", root / "clip.mp4"
            )
            _set_file_times(source_vid, SOURCE_TIME)
            src_vid_ref = _stat_times(source_vid)
            cand_vid = staging / "clip.mp4"
            shutil.copy2(SAMPLE_MEDIA_DIR / "mountains.mp4", cand_vid)
            _set_file_times(cand_vid, SECONDARY_TIME)

            with _capture_ffmpeg(root, self.cache_dir) as commands:
                comfy_candidates.accept_candidate(
                    source_png, keep_metadata=True, changes=_CTX.changes
                )
                comfy_candidates.accept_candidate(
                    source_vid, keep_metadata=True, changes=_CTX.changes
                )

            png_meta = _extract_image_metadata(source_png)
            vid_meta = _extract_container_metadata(executable, source_vid)
            self.assertEqual(png_meta["exif"].get("Orientation"), 1)
            self.assertEqual(png_meta["exif"].get("Artist"), "Golden Author")
            self.assertIn(["tEXt", "prompt", "neutral test prompt"], png_meta["png_text"])
            self.assertEqual(vid_meta["container"].get("title"), "Golden Clip")
            self.assertEqual(vid_meta["container"].get("artist"), "Golden Author")

            self._record_or_assert_render(
                "candidate_accept_keep_metadata",
                {
                    "ffmpeg_commands": commands,
                    "outputs": {
                        "photo.png": {
                            "media": _fingerprint_image(source_png),
                            "metadata": png_meta,
                            "timestamps": _timestamp_relation(source_png, *src_png_ref),
                        },
                        "clip.mp4": {
                            "media": _fingerprint_video_file(executable, source_vid),
                            "metadata": vid_meta,
                            "timestamps": _timestamp_relation(source_vid, *src_vid_ref),
                        },
                    },
                },
                strict_pixels=True,
            )

    def test_showcase_sheet_image_and_video(self) -> None:
        executable = self._ffmpeg()
        with TempMediaFolder() as root:
            img_a = root / "city_night.jpg"
            img_b = root / "sunset.jpg"
            vid = root / "beach_rays.mp4"
            shutil.copy2(SAMPLE_MEDIA_DIR / "city_night.jpg", img_a)
            shutil.copy2(SAMPLE_MEDIA_DIR / "sunset.jpg", img_b)
            shutil.copy2(SAMPLE_MEDIA_DIR / "beach_rays.mp4", vid)
            for item in (img_a, img_b, vid):
                _set_file_times(item, SOURCE_TIME)
            ref = _stat_times(img_a)

            image_grid = showcase_sheet.SheetGrid(
                cells=(
                    showcase_sheet.SheetCell(img_a, row=0, column=0, label="A"),
                    showcase_sheet.SheetCell(img_b, row=0, column=1, label="B"),
                ),
                column_labels=("Left", "Right"),
            )
            video_grid = showcase_sheet.SheetGrid(
                cells=(
                    showcase_sheet.SheetCell(vid, row=0, column=0, label="Clip"),
                    showcase_sheet.SheetCell(img_b, row=0, column=1, label="Still"),
                ),
            )
            with _capture_ffmpeg(root, self.cache_dir) as commands:
                png_sheet = showcase_sheet.make_showcase_sheet(
                    root,
                    "sheet_img",
                    image_grid,
                    should_cancel=None,
                    report=lambda _msg: None,
                    changes=_CTX.changes,
                )
                mp4_sheet = showcase_sheet.make_showcase_sheet(
                    root,
                    "sheet_vid",
                    video_grid,
                    should_cancel=None,
                    report=lambda _msg: None,
                    changes=_CTX.changes,
                )

            self._record_or_assert_render(
                "showcase_sheet",
                {
                    "ffmpeg_commands": commands,
                    "outputs": {
                        png_sheet.name: {
                            "media": _fingerprint_image(png_sheet),
                            "metadata": _extract_image_metadata(png_sheet),
                            "timestamps": _timestamp_relation(png_sheet, *ref),
                        },
                        mp4_sheet.name: {
                            "media": _fingerprint_video_file(executable, mp4_sheet),
                            "metadata": _extract_container_metadata(executable, mp4_sheet),
                            "timestamps": _timestamp_relation(mp4_sheet, *ref),
                        },
                    },
                },
            )


class GoldenMediaTimestampTests(_GoldenBaseTestCase):
    """Golden created/modified timestamp rules for all non-rendering writers."""

    def test_candidate_accept_timestamps(self) -> None:
        with TempMediaFolder() as root:
            media = root / "sunset.jpg"
            shutil.copy2(SAMPLE_MEDIA_DIR / "sunset.jpg", media)
            _set_file_times(media, SOURCE_TIME)
            src_ref = _stat_times(media)

            staging = comfy_candidates.staging_dir(root)
            staging.mkdir()
            candidate = staging / "sunset.jpg"
            shutil.copy2(SAMPLE_MEDIA_DIR / "city_night.jpg", candidate)
            _set_file_times(candidate, SECONDARY_TIME)
            cand_ref = _stat_times(candidate)

            comfy_candidates.accept_candidate(media, keep_metadata=False, changes=_CTX.changes)
            self._record_or_assert_timestamp(
                "candidate_accept_default",
                {
                    "vs_source": _timestamp_relation(media, *src_ref),
                    "vs_candidate": _timestamp_relation(media, *cand_ref),
                },
            )

        with TempMediaFolder() as root:
            media = _write_rich_png(root / "photo.png", orientation=6)
            _set_file_times(media, SOURCE_TIME)
            src_ref = _stat_times(media)

            staging = comfy_candidates.staging_dir(root)
            staging.mkdir()
            candidate = staging / "photo.png"
            _gradient_image(64, 48).save(candidate, format="PNG")
            _set_file_times(candidate, SECONDARY_TIME)
            cand_ref = _stat_times(candidate)

            comfy_candidates.accept_candidate(media, keep_metadata=True, changes=_CTX.changes)
            self._record_or_assert_timestamp(
                "candidate_accept_keep_metadata",
                {
                    "vs_source": _timestamp_relation(media, *src_ref),
                    "vs_candidate": _timestamp_relation(media, *cand_ref),
                },
            )

    def test_move_and_copy_timestamps(self) -> None:
        for mode in ("move", "copy"):
            for overwrite in (False, True):
                with TempMediaFolder() as root:
                    src_dir = root / "src"
                    dst_dir = root / "dst"
                    src_dir.mkdir()
                    dst_dir.mkdir()
                    source = src_dir / "sunset.jpg"
                    shutil.copy2(SAMPLE_MEDIA_DIR / "sunset.jpg", source)
                    _set_file_times(source, SOURCE_TIME)
                    src_ref = _stat_times(source)

                    if overwrite:
                        existing = dst_dir / "sunset.jpg"
                        shutil.copy2(SAMPLE_MEDIA_DIR / "city_night.jpg", existing)
                        _set_file_times(existing, SECONDARY_TIME)

                    media_transfer.transfer_media_with_sidecars(
                        source, dst_dir, mode=mode, overwrite=overwrite, changes=_CTX.changes
                    )
                    dest = dst_dir / "sunset.jpg"
                    label = f"{mode}_{'overwrite' if overwrite else 'fresh'}"
                    self._record_or_assert_timestamp(
                        label, {"vs_source": _timestamp_relation(dest, *src_ref)}
                    )

    def test_import_timestamps(self) -> None:
        payload = (SAMPLE_MEDIA_DIR / "sunset.jpg").read_bytes()
        with TempMediaFolder() as root:
            file_import.import_uploaded_files(
                root, [("sunset.jpg", io.BytesIO(payload))], overwrite=False, changes=_CTX.changes
            )
            imported = root / "sunset.jpg"
            self._record_or_assert_timestamp(
                "import_fresh",
                {
                    "vs_backdated_ref": _timestamp_relation(
                        imported, SOURCE_TIME * 1_000_000_000, SOURCE_TIME * 1_000_000_000
                    )
                },
            )

        with TempMediaFolder() as root:
            existing = root / "sunset.jpg"
            shutil.copy2(SAMPLE_MEDIA_DIR / "city_night.jpg", existing)
            _set_file_times(existing, SOURCE_TIME)
            ref = _stat_times(existing)

            file_import.import_uploaded_files(
                root, [("sunset.jpg", io.BytesIO(payload))], overwrite=True, changes=_CTX.changes
            )
            self._record_or_assert_timestamp(
                "import_overwrite", {"vs_existing": _timestamp_relation(existing, *ref)}
            )

    def test_single_and_batch_rename_timestamps(self) -> None:
        with TempMediaFolder() as root:
            media = root / "sunset.jpg"
            caption = root / "sunset.txt"
            shutil.copy2(SAMPLE_MEDIA_DIR / "sunset.jpg", media)
            caption.write_text("sunset caption\n", encoding="utf-8")
            _set_file_times(media, SOURCE_TIME)
            _set_file_times(caption, SOURCE_TIME)
            media_ref = _stat_times(media)
            caption_ref = _stat_times(caption)

            media_rename.rename_media_file(media, "renamed_sunset", changes=_CTX.changes)
            renamed_media = root / "renamed_sunset.jpg"
            renamed_caption = root / "renamed_sunset.txt"
            self._record_or_assert_timestamp(
                "single_rename",
                {
                    "media_vs_source": _timestamp_relation(renamed_media, *media_ref),
                    "caption_vs_source": _timestamp_relation(renamed_caption, *caption_ref),
                },
            )

        with TempMediaFolder() as root:
            media = root / "sunset.jpg"
            shutil.copy2(SAMPLE_MEDIA_DIR / "sunset.jpg", media)
            _set_file_times(media, SOURCE_TIME)
            media_ref = _stat_times(media)

            rename_media.run_rename_media_job(
                root, stem="batch", start_number=1, changes=_CTX.changes
            )
            renamed = root / "batch_001.jpg"
            self._record_or_assert_timestamp(
                "batch_rename", {"vs_source": _timestamp_relation(renamed, *media_ref)}
            )

    def test_revert_image_video_and_audio_timestamps(self) -> None:
        with TempMediaFolder() as root:
            media = root / "sunset.jpg"
            shutil.copy2(SAMPLE_MEDIA_DIR / "sunset.jpg", media)
            _set_file_times(media, SOURCE_TIME)
            orig_ref = _stat_times(media)

            image_edit.apply_image_edit(media, ImageEditSpec(mirror_h=True), changes=_CTX.changes)
            image_edit.revert_image_edit(media, changes=_CTX.changes)
            self._record_or_assert_timestamp(
                "revert_image", {"vs_original": _timestamp_relation(media, *orig_ref)}
            )

        executable = ffmpeg_path()
        if executable is None:
            self.skipTest("ffmpeg is required for video and audio revert timestamp checks")

        with TempMediaFolder() as root:
            video = root / "beach_rays.mp4"
            shutil.copy2(SAMPLE_MEDIA_DIR / "beach_rays.mp4", video)
            _set_file_times(video, SOURCE_TIME)
            orig_ref = _stat_times(video)

            video_edit.apply_video_edit(
                video, VideoEditSpec(trim_end=0.8), ffmpeg=executable, changes=_CTX.changes
            )
            video_edit.revert_video_edit(video, changes=_CTX.changes)
            self._record_or_assert_timestamp(
                "revert_video", {"vs_original": _timestamp_relation(video, *orig_ref)}
            )

        with TempMediaFolder() as root:
            audio = root / "test.wav"
            shutil.copy2(SAMPLE_MEDIA_DIR / "test.wav", audio)
            _set_file_times(audio, SOURCE_TIME)
            orig_ref = _stat_times(audio)

            audio_edit.apply_audio_edit(
                audio,
                AudioEditSpec(volume=0.5),
                ffmpeg=executable,
                changes=_CTX.changes,
                media_cache=_CTX.media_cache,
            )
            audio_edit.revert_audio_edit(audio, changes=_CTX.changes)
            self._record_or_assert_timestamp(
                "revert_audio", {"vs_original": _timestamp_relation(audio, *orig_ref)}
            )

    def test_caption_save_new_and_update_timestamps(self) -> None:
        with TempMediaFolder() as root:
            media = root / "no_caption.jpg"
            shutil.copy2(SAMPLE_MEDIA_DIR / "no_caption.jpg", media)
            _set_file_times(media, SOURCE_TIME)
            media_ref = _stat_times(media)

            save_caption(media, "Fresh caption", base_revision=None, changes=_CTX.changes)
            caption = root / "no_caption.txt"
            self._record_or_assert_timestamp(
                "caption_save_new", {"vs_media": _timestamp_relation(caption, *media_ref)}
            )

            _set_file_times(caption, SOURCE_TIME)
            cap_ref = _stat_times(caption)
            current = read_caption(media)
            save_caption(
                media, "Updated caption", base_revision=current.revision, changes=_CTX.changes
            )
            self._record_or_assert_timestamp(
                "caption_save_update", {"vs_existing": _timestamp_relation(caption, *cap_ref)}
            )

    def test_committed_golden_contains_no_machine_paths(self) -> None:
        if _UPDATE_GOLDEN:
            return
        self._require_golden()
        _assert_clean_golden_text(GOLDEN_PATH.read_text(encoding="utf-8"))


class GoldenMediaHarnessTests(_GoldenBaseTestCase):
    """Self-checks for tolerance fallback, strict mode, path guard and missing-platform skip."""

    def test_missing_platform_golden_skips(self) -> None:
        missing = GOLDEN_DIR / "missing-platform.json"
        with (
            patch.object(sys.modules[__name__], "GOLDEN_PATH", missing),
            patch.object(sys.modules[__name__], "_golden_cache", None),
            patch.object(sys.modules[__name__], "_UPDATE_GOLDEN", False),
            self.assertRaises(unittest.SkipTest) as raised,
        ):
            self._require_golden()
        self.assertIn("No golden media baseline recorded", str(raised.exception))

    def test_tolerance_fallback_bounds_and_strict_mode(self) -> None:
        base_img = {
            "kind": "image",
            "format": "JPEG",
            "width": 16,
            "height": 16,
            "mode": "RGB",
            "sha256": "aaa",
            "summary": {
                "channel_mean": [100.0, 100.0, 100.0, 255.0],
                "channel_std": [20.0, 20.0, 20.0, 0.0],
                "grid_rgba": [[100.0, 100.0, 100.0, 255.0]],
            },
        }
        within = {
            **base_img,
            "sha256": "bbb",
            "summary": {
                "channel_mean": [100.5, 100.0, 100.0, 255.0],
                "channel_std": [20.5, 20.0, 20.0, 0.0],
                "grid_rgba": [[101.0, 100.0, 100.0, 255.0]],
            },
        }
        drifted = {
            **base_img,
            "sha256": "ccc",
            "summary": {
                "channel_mean": [110.0, 100.0, 100.0, 255.0],
                "channel_std": [20.0, 20.0, 20.0, 0.0],
                "grid_rgba": [[110.0, 100.0, 100.0, 255.0]],
            },
        }
        self._assert_media_matches("img", within, base_img, strict=False)
        with self.assertRaises(AssertionError):
            self._assert_media_matches("img", within, base_img, strict=True)
        with self.assertRaises(AssertionError):
            self._assert_media_matches("img", drifted, base_img, strict=False)

        base_audio = {
            "kind": "audio",
            "audio": {
                "sample_rate": 24000,
                "channels": 1,
                "sample_count": 24000,
                "pcm_sha256": "aaa",
                "summary": {"rms": 0.25, "peak": 0.8, "envelope": [0.25, 0.25]},
            },
        }
        within_audio = {
            "kind": "audio",
            "audio": {
                "sample_rate": 24000,
                "channels": 1,
                "sample_count": 24010,
                "pcm_sha256": "bbb",
                "summary": {"rms": 0.255, "peak": 0.81, "envelope": [0.255, 0.245]},
            },
        }
        drifted_audio = {
            "kind": "audio",
            "audio": {
                "sample_rate": 24000,
                "channels": 1,
                "sample_count": 24000,
                "pcm_sha256": "ccc",
                "summary": {"rms": 0.5, "peak": 0.8, "envelope": [0.5, 0.5]},
            },
        }
        self._assert_media_matches("aud", within_audio, base_audio, strict=False)
        with self.assertRaises(AssertionError):
            self._assert_media_matches("aud", drifted_audio, base_audio, strict=False)

    def test_machine_path_guard_rejects_local_paths(self) -> None:
        with self.assertRaises(AssertionError):
            _assert_clean_golden_text(json.dumps({"path": str(REPO_ROOT / "sample_media")}))
        with self.assertRaises(AssertionError):
            _assert_clean_golden_text(json.dumps({"path": "C:/Users/example/file.png"}))
