from __future__ import annotations

import atexit
import json
import os
import struct
import subprocess
import tempfile
import unittest
import weakref
import zlib
from collections.abc import Callable, Generator
from contextlib import contextmanager
from functools import lru_cache
from pathlib import Path
from types import ModuleType, SimpleNamespace
from typing import TYPE_CHECKING, Any
from unittest.mock import patch

import httpx
import httpx2

from dataforge.platform.data_dir import DATA_DIR_ENV
from dataforge.platform.files.trash import TRASH_DISABLED_ENV

if TYPE_CHECKING:
    from fastapi import FastAPI

    from dataforge.app.context import AppContext
    from dataforge.assets.changes import Changes
    from dataforge.assets.claims import ClaimActivity, ClaimRegistry
    from dataforge.assets.companions import CompanionRegistry
    from dataforge.engine.manager import JobManager
    from dataforge.platform.db import Database
    from dataforge.platform.settings import SettingsStore

COMFY_TEST_URL = "http://comfy.test"


def mock_comfy_client(handler: Callable[[httpx.Request], httpx.Response]) -> httpx.Client:
    return httpx.Client(base_url=COMFY_TEST_URL, transport=httpx.MockTransport(handler))


_test_data_dir: tempfile.TemporaryDirectory[str] | None = None
_test_context: AppContext | None = None
_test_databases: weakref.WeakSet[Database] = weakref.WeakSet()

#: Real HTTP requests refused since the last check; ``run_tests.py`` fails the test that made one.
refused_requests: list[str] = []
_requests_refused = False


@lru_cache(maxsize=16)
def playable_video_bytes(
    *, suffix: str = ".mp4", audio: bool = False, duration: float = 1
) -> bytes:
    from dataforge.platform.ffmpeg.binary import ffmpeg_path

    executable = ffmpeg_path()
    if executable is None:
        raise RuntimeError("FFmpeg is required for video fixtures")
    with tempfile.TemporaryDirectory() as raw:
        output = Path(raw) / f"clip{suffix}"
        command = [
            executable,
            "-nostdin",
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            f"testsrc2=size=64x48:rate=10:duration={duration}",
        ]
        if audio:
            command.extend(
                ["-f", "lavfi", "-i", f"sine=frequency=440:duration={duration}", "-c:a", "aac"]
            )
        command.extend(["-c:v", "libx264", "-pix_fmt", "yuv420p", str(output)])
        subprocess.run(command, check=True, capture_output=True, timeout=30)
        return output.read_bytes()


class FakeChatClient:
    """Answers every chat completion with one message and records each request's kwargs."""

    def __init__(
        self,
        content: str | None = "",
        *,
        reasoning_content: str | None = None,
        raises: Exception | None = None,
        chunks: list[tuple[str | None, str | None]] | None = None,
    ) -> None:
        import threading

        self._lock = threading.Lock()
        self.requests: list[dict] = []
        self.closed = False
        self._content = content
        self._reasoning_content = reasoning_content
        self._chunks = chunks
        self._message = SimpleNamespace(content=content, reasoning_content=reasoning_content)
        self._raises = raises
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=self._create))

    def _stream(self):
        chunks = self._chunks
        if chunks is None:
            chunks = [(self._content, self._reasoning_content)]

        class _FakeStream:
            def __init__(self, items: list[tuple[str | None, str | None]]) -> None:
                self._items = items
                self.closed = False

            def __iter__(self):
                last_index = len(self._items) - 1
                for index, (content_part, reasoning_part) in enumerate(self._items):
                    if self.closed:
                        break
                    delta = SimpleNamespace(
                        content=content_part,
                        reasoning_content=reasoning_part,
                    )
                    finish = "stop" if index == last_index else None
                    yield SimpleNamespace(
                        choices=[SimpleNamespace(delta=delta, finish_reason=finish)]
                    )

            def close(self) -> None:
                self.closed = True

        return _FakeStream(chunks)

    def _create(self, **kwargs: object) -> object:
        with self._lock:
            self.requests.append(kwargs)
        if self._raises is not None:
            raise self._raises
        if kwargs.get("stream"):
            return self._stream()
        return SimpleNamespace(choices=[SimpleNamespace(message=self._message)])

    def close(self) -> None:
        self.closed = True

    @property
    def last(self) -> dict:
        with self._lock:
            return self.requests[-1]


def image_urls(messages: list[dict]) -> list[str]:
    """The base64 image URLs one request carried, in order."""
    return [
        part["image_url"]["url"]
        for part in messages[1]["content"]
        if isinstance(part, dict) and part.get("type") == "image_url"
    ]


def _cleanup_test_database() -> None:
    global _test_data_dir, _test_context

    if _test_context is not None:
        _test_context.db.close_all_connections()
        _test_context = None

    for db in list(_test_databases):
        db.close_all_connections()
    _test_databases.clear()

    if _test_data_dir is None:
        return

    _test_data_dir.cleanup()
    _test_data_dir = None


def _refuse_transports(client: ModuleType) -> None:
    def refuse(_transport: object, request: Any) -> Any:
        refused_requests.append(f"{request.method} {request.url}")
        raise client.ConnectError("Tests must not reach a real server", request=request)

    async def refuse_async(transport: object, request: Any) -> Any:
        return refuse(transport, request)

    patch.object(client.HTTPTransport, "handle_request", refuse).start()
    patch.object(client.AsyncHTTPTransport, "handle_async_request", refuse_async).start()


def _refuse_real_requests() -> None:
    """A test reaching a server depends on the machine.

    The ComfyUI, AI-Toolkit and Fizgig clients send through httpx; the openai SDK through httpx2.
    """
    global _requests_refused

    if _requests_refused:
        return
    _requests_refused = True

    _refuse_transports(httpx)
    _refuse_transports(httpx2)

    def refuse_socket(_uri: str, **_options: object) -> Any:
        # Not noted: a render goes on without ComfyUI's step counts.
        raise ConnectionRefusedError("Tests must not reach a real server")

    patch("dataforge.platform.comfy.progress.connect", refuse_socket).start()


def stub_served_model() -> None:
    """For ``setUpModule`` where jobs run with their model call patched: the job's look at the
    vision server's model list then finds nothing to change instead of sending a real request."""
    from dataforge.platform.model_server.served_model import ServedModel

    patcher = patch(
        "dataforge.platform.model_server.served_model.read_served_model", return_value=ServedModel()
    )
    patcher.start()
    unittest.addModuleCleanup(patcher.stop)


def isolate_test_database(*, allow_requests: bool = False) -> Path:
    """Call before importing modules that read preferences.

    Also disables the project ``.env``, moves the data folder to a temporary one, deletes for good
    instead of filling the real trash (``private_trash`` turns it back on) and refuses real HTTP
    requests, which the E2E backend allows for its stand-in servers.
    """
    global _test_data_dir

    os.environ["DATAFORGE_DISABLE_DOTENV"] = "1"
    os.environ[TRASH_DISABLED_ENV] = "1"
    from dataforge.platform.compute import COMPUTE_MODE_ENV

    os.environ[COMPUTE_MODE_ENV] = "inline"
    if not allow_requests:
        _refuse_real_requests()

    if _test_data_dir is None:
        _test_data_dir = tempfile.TemporaryDirectory(prefix="dataforge-test-data-")
        os.environ[DATA_DIR_ENV] = _test_data_dir.name
        db_path = Path(_test_data_dir.name) / "test.db"
        os.environ["DATAFORGE_DB_PATH"] = str(db_path)
        get_test_context()
        atexit.register(_cleanup_test_database)

    return Path(os.environ["DATAFORGE_DB_PATH"])


def create_test_context(*, db_path: Path | None = None, **overrides: Any) -> AppContext:
    """Build and initialize an isolated ``AppContext`` backed by ``InlineComputePool``."""
    from dataforge.app.context import create_context
    from dataforge.platform.compute import InlineComputePool

    target = db_path if db_path is not None else isolate_test_database()
    if "compute" not in overrides:
        overrides["compute"] = InlineComputePool()
    ctx = create_context(db_path=target, **overrides)
    _test_databases.add(ctx.db)
    ctx.init_storage()
    return ctx


def get_test_context() -> AppContext:
    """Return the shared process-wide test ``AppContext`` initialized on the temp test DB."""
    global _test_context

    if _test_context is None:
        db_path = (
            Path(os.environ["DATAFORGE_DB_PATH"])
            if os.environ.get("DATAFORGE_DB_PATH")
            else isolate_test_database()
        )
        _test_context = create_test_context(db_path=db_path)
    return _test_context


def create_test_db(path: Path | None = None) -> Database:
    """Build an initialized ``Database`` with all package tables registered."""
    from dataforge.app.context import register_all_tables
    from dataforge.platform.db import Database

    db = Database(path=path if path is not None else isolate_test_database())
    _test_databases.add(db)
    register_all_tables(db)
    db.init_db()
    return db


def create_test_changes(
    *,
    db: Database | None = None,
    claims: ClaimRegistry | None = None,
    companions: CompanionRegistry | None = None,
) -> Changes:
    """Build a ``Changes`` instance wired to isolated test collaborators."""
    from dataforge.app.companions import create_companions
    from dataforge.assets.changes import Changes
    from dataforge.assets.claims import ClaimRegistry
    from dataforge.platform.files.trash import TrashService

    database = db if db is not None else get_test_context().db
    claim_registry = claims if claims is not None else ClaimRegistry()
    companion_registry = companions if companions is not None else create_companions()
    return Changes(
        db=database,
        claims=claim_registry,
        companions=companion_registry,
        trash=TrashService(),
    )


def create_test_app(context: AppContext | None = None) -> FastAPI:
    """Build a FastAPI app backed by ``context`` (or a fresh isolated test context)."""
    from dataforge.app.factory import create_app

    return create_app(context if context is not None else create_test_context())


class CacheFolderTestCase(unittest.TestCase):
    """Points the thumbnail cache at a temporary folder for each test."""

    def setUp(self) -> None:
        temp = tempfile.TemporaryDirectory(prefix="dataforge-thumb-cache-")
        self.addCleanup(temp.cleanup)
        self.cache_dir = Path(temp.name)
        cache_env = patch.dict(os.environ, {"DATAFORGE_THUMBNAIL_CACHE": temp.name})
        cache_env.start()
        self.addCleanup(cache_env.stop)

    def write_thumbnail(self, name: str, size: int, used_at: float, suffix: str = ".webp") -> Path:
        path = self.cache_dir / name[:2] / f"{name}{suffix}"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"\x00" * size)
        os.utime(path, (used_at, used_at))
        return path


def forget_saved_settings(settings: SettingsStore | None = None) -> None:
    from typing import get_args

    from dataforge.platform.wire import AppSettingKey, AppSettingsUpdate

    store = settings if settings is not None else get_test_context().settings
    store.update(AppSettingsUpdate(reset=list(get_args(AppSettingKey.__value__))))


def forget_preferences(prefix: str, db: Database | None = None) -> None:
    """Delete every stored preference whose key starts with ``prefix``."""
    database = db if db is not None else get_test_context().db
    with database.get_connection() as conn:
        conn.execute("DELETE FROM preferences WHERE key LIKE ?", (f"{prefix}%",))
        conn.commit()


PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"


def png_chunk(chunk_type: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(chunk_type + data) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + chunk_type + data + struct.pack(">I", crc)


def _png_text_chunk(keyword: str, text: str, *, compressed: bool) -> bytes:
    if compressed:
        return png_chunk(
            b"zTXt", keyword.encode("latin1") + b"\x00\x00" + zlib.compress(text.encode("utf-8"))
        )
    return png_chunk(b"tEXt", keyword.encode("latin1") + b"\x00" + text.encode("utf-8"))


def make_png_bytes(
    width: int = 64,
    height: int = 48,
    *,
    text_chunks: dict[str, str] | None = None,
    compressed_text: bool = False,
) -> bytes:
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    raw_row = b"\x00" + b"\x00" * (width * 3)
    idat = zlib.compress(raw_row * height)

    parts = [PNG_SIGNATURE, png_chunk(b"IHDR", ihdr)]
    for keyword, text in (text_chunks or {}).items():
        parts.append(_png_text_chunk(keyword, text, compressed=compressed_text))
    parts.extend([png_chunk(b"IDAT", idat), png_chunk(b"IEND", b"")])
    return b"".join(parts)


def write_media(
    root: Path,
    name: str = "photo.png",
    *,
    width: int = 64,
    height: int = 48,
    text_chunks: dict[str, str] | None = None,
) -> Path:
    media = root / name
    media.write_bytes(make_png_bytes(width, height, text_chunks=text_chunks))
    return media


def write_jpeg(
    root: Path,
    name: str = "photo.jpg",
    *,
    width: int = 64,
    height: int = 48,
    color: tuple[int, int, int] = (0, 0, 0),
    orientation: int | None = None,
) -> Path:
    from PIL import Image

    media = root / name
    image = Image.new("RGB", (width, height), color)
    if orientation is None:
        image.save(media, format="JPEG")
        return media

    exif = Image.Exif()
    exif[0x0112] = orientation
    image.save(media, format="JPEG", exif=exif)
    return media


def write_image(
    root: Path,
    name: str,
    *,
    width: int = 64,
    height: int = 48,
    color: tuple[int, int, int] = (120, 90, 60),
) -> Path:
    from PIL import Image

    media = root / name
    Image.new("RGB", (width, height), color).save(media)
    return media


def write_gif(
    root: Path,
    name: str = "loop.gif",
    *,
    frames: int = 12,
    width: int = 64,
    height: int = 48,
    duration_ms: int = 100,
) -> Path:
    """Frames must be visibly different: Pillow merges identical frames into a one-frame GIF."""
    from PIL import Image, ImageDraw

    images = []
    for index in range(frames):
        frame = Image.new("RGB", (width, height), (10, 10, 10))
        offset = (index * 5) % max(1, width - 16)
        ImageDraw.Draw(frame).rectangle(
            [offset, 4, offset + 15, height - 5],
            fill=(240 - index * 4, 30 + index * 6, 90),
        )
        images.append(frame.convert("P", palette=Image.Palette.ADAPTIVE))

    media = root / name
    images[0].save(
        media,
        save_all=True,
        append_images=images[1:],
        duration=duration_ms,
        loop=0,
    )
    return media


#: Frame 1 is half transparent, so alpha handling shows.
ANIMATED_WEBP_COLOURS = (
    (230, 40, 40, 255),
    (40, 230, 40, 128),
    (40, 40, 230, 255),
    (230, 230, 40, 255),
)


def write_animated_webp(
    root: Path,
    name: str = "loop.webp",
    *,
    durations: tuple[int, ...] = (100, 300, 100, 500),
    width: int = 64,
    height: int = 48,
    loop: int = 0,
    lossless: bool = False,
    exif: bytes | None = None,
    xmp: bytes | None = None,
    colours: tuple[tuple[int, int, int, int], ...] = ANIMATED_WEBP_COLOURS,
) -> Path:
    """One flat frame per duration, taking ``colours`` in turn."""
    from PIL import Image

    frames = [
        Image.new("RGBA", (width, height), colours[index % len(colours)])
        for index in range(len(durations))
    ]
    extra: dict[str, Any] = {}
    if exif is not None:
        extra["exif"] = exif
    if xmp is not None:
        extra["xmp"] = xmp
    media = root / name
    frames[0].save(
        media,
        save_all=True,
        append_images=frames[1:],
        duration=list(durations),
        loop=loop,
        lossless=lossless,
        **extra,
    )
    return media


def _mp4_full_box(box_type: str, version: int, payload: bytes) -> bytes:
    body = bytes([version, 0, 0, 0]) + payload
    return struct.pack(">I4s", 8 + len(body), box_type.encode("latin1")) + body


def _mp4_box(box_type: str, payload: bytes) -> bytes:
    return struct.pack(">I4s", 8 + len(payload), box_type.encode("latin1")) + payload


def _mp4_udta_meta_classic(metadata: dict[str, str]) -> bytes:
    ilst_body = b""
    for key, value in metadata.items():
        key_bytes = key.encode("latin1") if isinstance(key, str) else key
        data_box = _mp4_full_box("data", 0, b"\x00\x00\x00\x01" + value.encode("utf-8"))
        item_payload = key_bytes + data_box
        ilst_body += struct.pack(">I", 4 + len(item_payload)) + item_payload

    ilst_box = _mp4_box("ilst", ilst_body)
    hdlr = _mp4_full_box(
        "hdlr",
        0,
        b"\x00\x00\x00\x00" + b"mdir" + b"\x00" * 12 + b"appl\x00",
    )
    meta_box = _mp4_full_box("meta", 0, hdlr + ilst_box)
    return _mp4_box("udta", meta_box)


def _mp4_udta_meta(metadata: dict[str, str]) -> bytes:
    keys_body = struct.pack(">I", len(metadata))
    for key, _value in metadata.items():
        key_bytes = key.encode("utf-8")
        entry_size = 8 + len(key_bytes)
        keys_body += struct.pack(">I4s", entry_size, b"mdta") + key_bytes

    keys_box = _mp4_full_box("keys", 0, keys_body)

    ilst_body = b""
    for index, value in enumerate(metadata.values(), start=1):
        data_box = _mp4_full_box("data", 0, b"\x00\x00\x00\x00" + value.encode("utf-8"))
        item_payload = struct.pack(">I", index) + data_box
        ilst_body += struct.pack(">I", 4 + len(item_payload)) + item_payload

    ilst_box = _mp4_box("ilst", ilst_body)
    hdlr = _mp4_full_box(
        "hdlr",
        0,
        b"\x00\x00\x00\x00" + b"mdta" + b"\x00" * 12 + b"Metadata\x00",
    )
    meta_box = _mp4_full_box("meta", 0, hdlr + keys_box + ilst_box)
    return _mp4_box("udta", meta_box)


def _mp4_tkhd(width: int, height: int, *, version: int = 0) -> bytes:
    """16.16 fixed-point display size."""
    times = (
        struct.pack(">QQI4xQ", 0, 0, 1, 0) if version == 1 else struct.pack(">IIII4x", 0, 0, 1, 0)
    )
    unity_matrix = struct.pack(
        ">9i",
        0x10000,
        0,
        0,
        0,
        0x10000,
        0,
        0,
        0,
        0x40000000,
    )
    # reserved(8), layer(2), alternate_group(2), volume(2), reserved(2)
    payload = times + b"\x00" * 16 + unity_matrix + struct.pack(">II", width << 16, height << 16)
    return _mp4_full_box("tkhd", version, payload)


def make_minimal_mp4_bytes(
    *,
    sample_count: int = 300,
    timescale: int = 30_000,
    sample_delta: int = 1_000,
    metadata: dict[str, str] | None = None,
    metadata_format: str = "indexed",
    width: int = 640,
    height: int = 480,
    tkhd_version: int = 0,
    trailing_moov: bool = False,
    audio: bool = False,
) -> bytes:
    """Header-only MP4. ``trailing_moov`` puts sample data in front of the header."""

    def make_hdlr(handler_type: str) -> bytes:
        payload = b"\x00" * 4 + handler_type.encode("latin1") + b"\x00" * 12 + b"Handler\x00"
        return _mp4_full_box("hdlr", 0, payload)

    def make_mdhd(scale: int, duration: int) -> bytes:
        payload = struct.pack(">IIII", 0, 0, scale, duration) + b"\x55\xc4\x00\x00"
        return _mp4_full_box("mdhd", 0, payload)

    def make_stsz(count: int) -> bytes:
        payload = struct.pack(">II", 0, count)
        return _mp4_full_box("stsz", 0, payload)

    def make_stts(entries: list[tuple[int, int]]) -> bytes:
        payload = struct.pack(">I", len(entries))
        for count, delta in entries:
            payload += struct.pack(">II", count, delta)
        return _mp4_full_box("stts", 0, payload)

    stbl = _mp4_box("stbl", make_stsz(sample_count) + make_stts([(sample_count, sample_delta)]))
    minf = _mp4_box("minf", stbl)
    mdia = _mp4_box(
        "mdia",
        make_hdlr("vide") + make_mdhd(timescale, sample_count * sample_delta) + minf,
    )
    trak = _mp4_box("trak", _mp4_tkhd(width, height, version=tkhd_version) + mdia)
    moov_children = [trak]
    if audio:
        # A sound track is 0x0, which is how the reader tells it from the picture track.
        sound_mdia = _mp4_box(
            "mdia",
            make_hdlr("soun") + make_mdhd(timescale, sample_count * sample_delta) + minf,
        )
        moov_children.append(_mp4_box("trak", _mp4_tkhd(0, 0, version=tkhd_version) + sound_mdia))
    if metadata:
        if metadata_format == "classic":
            moov_children.append(_mp4_udta_meta_classic(metadata))
        else:
            moov_children.append(_mp4_udta_meta(metadata))
    moov = _mp4_box("moov", b"".join(moov_children))
    ftyp = _mp4_box("ftyp", b"isom\x00\x00\x02\x00isomiso2mp41")
    if trailing_moov:
        return ftyp + _mp4_box("mdat", b"\x00" * 4096) + moov
    return ftyp + moov


def write_mp4_video(root: Path, name: str = "clip.mp4", **options: Any) -> Path:
    """``options`` are those of :func:`make_minimal_mp4_bytes`."""
    media = root / name
    media.write_bytes(make_minimal_mp4_bytes(**options))
    return media


def write_wav(root: Path, name: str = "tone.wav", *, seconds: float = 2.0) -> Path:
    """8 kHz mono PCM square wave: loud enough that a waveform render draws something."""
    import wave

    media = root / name
    rate = 8000
    samples = round(rate * seconds)
    period = struct.pack("<h", 8000) * 8 + struct.pack("<h", -8000) * 8
    with wave.open(str(media), "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(rate)
        handle.writeframes((period * (samples // 16 + 1))[: samples * 2])
    return media


def write_flac(root: Path, name: str = "tone.flac", *, seconds: float = 2.0) -> Path:
    """A playable lossless sine wave for metadata, waveform, and browser playback tests."""
    from dataforge.platform.ffmpeg.binary import ffmpeg_path

    executable = ffmpeg_path()
    if executable is None:
        raise RuntimeError("FFmpeg is required for FLAC fixtures")
    media = root / name
    subprocess.run(
        [
            executable,
            "-nostdin",
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            f"sine=frequency=440:duration={seconds}",
            "-c:a",
            "flac",
            str(media),
        ],
        check=True,
        capture_output=True,
        timeout=30,
    )
    return media


def write_mp3(root: Path, name: str = "tone.mp3", *, frames: int = 100) -> Path:
    """Zero-filled CBR frames (MPEG-1 Layer III, 128 kbps, 44.1 kHz): 1152 samples each."""
    header = bytes.fromhex("fffb9004")
    frame = header + b"\x00" * (417 - len(header))
    media = root / name
    media.write_bytes(frame * frames)
    return media


SafetensorsTensor = tuple[str, list[int]] | tuple[str, list[int], bytes]


def safetensors_bytes(
    tensors: dict[str, SafetensorsTensor], metadata: dict[str, object] | None = None
) -> bytes:
    """A valid safetensors file: ``{name: (dtype, shape[, data])}``, zeroed unless data is given."""
    widths = {"F32": 4, "F16": 2, "BF16": 2, "I64": 8, "U8": 1, "I8": 1, "F8_E4M3": 1, "F8_E5M2": 1}
    header: dict[str, object] = {}
    data = bytearray()
    for name, (dtype, shape, *payload) in tensors.items():
        count = 1
        for dimension in shape:
            count *= dimension
        content = payload[0] if payload else bytes(count * widths[dtype])
        assert len(content) == count * widths[dtype], name
        header[name] = {
            "dtype": dtype,
            "shape": shape,
            "data_offsets": [len(data), len(data) + len(content)],
        }
        data += content
    if metadata is not None:
        header["__metadata__"] = metadata
    encoded = json.dumps(header).encode()
    return struct.pack("<Q", len(encoded)) + encoded + bytes(data)


def write_safetensors(
    root: Path,
    name: str = "adapter.safetensors",
    tensors: dict[str, SafetensorsTensor] | None = None,
    metadata: dict[str, object] | None = None,
) -> Path:
    model = root / name
    model.write_bytes(safetensors_bytes(tensors or {"weight": ("F32", [2, 2])}, metadata))
    return model


def write_txt_caption(media: Path, text: str) -> Path:
    caption = media.with_suffix(".txt")
    caption.write_text(text, encoding="utf-8")
    return caption


def write_json_caption(media: Path, text: str) -> Path:
    caption = media.with_suffix(".json")
    caption.write_text(text, encoding="utf-8")
    return caption


def write_issue_sidecar(media: Path, *fixes: str, rules: tuple[str, ...] = ()) -> Path:
    from dataforge.modules.captions.files import issue_file_path

    payload: dict[str, list[str]] = {"fixes": list(fixes)}
    if rules:
        payload["rules"] = list(rules)

    issue_path = issue_file_path(media)
    issue_path.write_text(
        json.dumps(payload, indent=2) + "\n",
        encoding="utf-8",
    )
    return issue_path


def load_duplicate_finding(media: Path):
    from dataforge.modules.review.duplicates import (
        duplicate_file_path,
        duplicate_finding_from_sidecar,
    )

    sidecar = duplicate_file_path(media)
    try:
        stat = sidecar.stat()
    except OSError:
        return None
    return duplicate_finding_from_sidecar(sidecar, stat.st_mtime_ns, stat.st_size)


def write_sysprompt(folder: Path, text: str) -> Path:
    from dataforge.assets.constants import SYSPROMPT_FILENAME

    sysprompt = folder / SYSPROMPT_FILENAME
    sysprompt.write_text(text, encoding="utf-8")
    return sysprompt


def write_caption_rules(folder: Path, text: str) -> Path:
    from dataforge.assets.constants import CAPTION_RULES_FILENAME

    rules = folder / CAPTION_RULES_FILENAME
    rules.write_text(text, encoding="utf-8")
    return rules


def write_edit_spec(media: Path, spec: Any) -> Path:
    """The record an edit leaves, naming the live file as the one it published."""
    from dataforge.assets.edit_state import EditRecord, edit_spec_path, fingerprint_of

    record = EditRecord(spec=spec.model_dump(), published=fingerprint_of(media))
    path = edit_spec_path(media)
    path.write_text(record.model_dump_json(indent=2), encoding="utf-8")
    return path


def write_edit_backup(media: Path, data: bytes | None = None) -> Path:
    """The original an edit keeps; a copy of the live file unless ``data`` is given."""
    from dataforge.assets.edit_state import backup_path_for

    backup = backup_path_for(media)
    backup.write_bytes(media.read_bytes() if data is None else data)
    return backup


@contextmanager
def claimed_elsewhere(
    *paths: Path,
    activity: ClaimActivity = "render",
    claims: ClaimRegistry | None = None,
) -> Generator[None]:
    """From another thread, since this thread's own claims are reentrant."""
    import threading

    registry = claims if claims is not None else get_test_context().claims
    held = threading.Event()
    release = threading.Event()

    def hold() -> None:
        with registry.claim(paths, activity):
            held.set()
            release.wait(timeout=30)

    worker = threading.Thread(target=hold, daemon=True)
    worker.start()
    if not held.wait(timeout=5):
        raise RuntimeError("The claim was not taken")
    try:
        yield
    finally:
        release.set()
        worker.join(timeout=5)


class ProcessKilled(BaseException):
    """The server dying mid-job: no ``except Exception`` catches it."""


@contextmanager
def unreadable_files() -> Generator[None]:
    """Every open fails as a locked or offline file does. ``Path.open`` goes through ``io.open``."""
    locked = PermissionError("locked")
    with patch("builtins.open", side_effect=locked), patch("io.open", side_effect=locked):
        yield


class TempMediaFolder:
    def __init__(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)

    def __enter__(self) -> Path:
        return self.root

    def __exit__(self, *args: object) -> None:
        self._tmp.cleanup()


@contextmanager
def private_trash() -> Generator[Path]:
    """Turns the trash back on, for a test of undo.

    Linux deletes land in a home trash of the test's own. Windows only has the real bin, so a test
    under this restores every file it deletes.
    """
    with (
        tempfile.TemporaryDirectory(prefix="dataforge-trash-") as data_home,
        patch.dict(os.environ, {"XDG_DATA_HOME": data_home}),
    ):
        disabled = os.environ.pop(TRASH_DISABLED_ENV, None)
        try:
            yield Path(data_home) / "Trash"
        finally:
            if disabled is not None:
                os.environ[TRASH_DISABLED_ENV] = disabled


def reset_job_manager(engine: JobManager | None = None) -> None:
    """Clear in-memory and SQLite job state. Wiping memory alone left persisted running rows."""
    target = engine if engine is not None else get_test_context().engine
    target.delete_all_jobs()


def wait_for_job(
    job_id: str,
    engine: JobManager | None = None,
    db: Database | None = None,
    *,
    timeout: float = 5.0,
):
    """Wait until memory and the persisted row agree on a terminal status."""
    import time

    from dataforge.engine.model import ACTIVE_STATUSES
    from dataforge.engine.store import get_job as get_job_from_store

    target_engine = engine if engine is not None else get_test_context().engine
    target_db = db if db is not None else get_test_context().db
    deadline = time.time() + timeout
    while time.time() < deadline:
        job = target_engine.get_job(job_id)
        if job is not None and job.status not in ACTIVE_STATUSES:
            stored = get_job_from_store(target_db, job_id)
            if stored is not None and stored.get("status") == job.status:
                return job
        time.sleep(0.05)

    job = target_engine.get_job(job_id)
    status = job.status if job is not None else "missing"
    stored = get_job_from_store(target_db, job_id)
    stored_status = stored.get("status") if stored is not None else "missing"
    raise TimeoutError(
        f"Job {job_id} did not finish in time (memory={status}, store={stored_status})"
    )


def clear_direct_runs(engine: JobManager | None = None) -> None:
    """Cancel active direct runs and drop remembered entries for test isolation."""
    from dataforge.engine.model import ACTIVE_STATUSES

    target = engine if engine is not None else get_test_context().engine
    direct = target._direct
    with direct._lock:
        for state in direct._runs.values():
            if state.run.status in ACTIVE_STATUSES:
                state.cancel_event.set()
        direct._runs.clear()
        direct._evicted_for_wait.clear()


def clear_stat_cache() -> None:
    """Clear the pure path+mtime stat memo cache for test isolation."""
    from dataforge.assets import stat_cache

    with stat_cache._lock:
        for store in stat_cache._buckets.values():
            store.clear()


def get_animation_frame_cache_bytes() -> int:
    """Read resident byte usage of the animation frame strip cache."""
    from dataforge.assets.probe import animation_frames

    with animation_frames._frame_strips_lock:
        return animation_frames._frame_strips_bytes


def clear_animation_caches() -> None:
    """Clear animation frame count, strip, and decode-lock caches for test isolation."""
    from dataforge.assets.probe import animation_frames

    with animation_frames._frame_count_cache_lock:
        animation_frames._frame_count_cache.clear()
    with animation_frames._frame_strips_lock:
        animation_frames._frame_strips.clear()
        animation_frames._uncacheable_strips.clear()
        animation_frames._frame_strips_bytes = 0
    with animation_frames._decode_locks_lock:
        animation_frames._decode_locks.clear()


def clear_comfy_workflow_cache() -> None:
    """Clear the pure path+mtime ComfyUI workflow memo cache for test isolation."""
    from dataforge.modules.generation.prompts import metadata

    with metadata._comfy_workflow_cache_lock:
        metadata._comfy_workflow_cache.clear()


def reset_env_file_state() -> None:
    """Reset lazy ``.env`` load state for test isolation."""
    from dataforge.platform import env_file

    env_file._loaded_path = None
    env_file._load_attempted = False
