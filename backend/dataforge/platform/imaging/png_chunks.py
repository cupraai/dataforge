from __future__ import annotations

import zlib
from collections.abc import Iterator

from PIL import UnidentifiedImageError

from dataforge.platform.imaging.exif import orientation_exif

PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"


_PNG_IHDR = b"IHDR"


_PNG_IEND = b"IEND"


# Only provenance chunks go; the rest affect rendering.
PNG_PROVENANCE_CHUNKS = frozenset({b"tEXt", b"zTXt", b"iTXt", b"eXIf", b"tIME"})


def png_chunk(chunk_type: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(chunk_type + data) & 0xFFFFFFFF
    return len(data).to_bytes(4, "big") + chunk_type + data + crc.to_bytes(4, "big")


def iter_png_chunks(data: bytes) -> Iterator[tuple[bytes, bytes]]:
    """Whole chunks keep their CRC valid."""
    if not data.startswith(PNG_SIGNATURE):
        raise UnidentifiedImageError("Not a PNG file")

    index = len(PNG_SIGNATURE)
    while index + 8 <= len(data):
        length = int.from_bytes(data[index : index + 4], "big")
        chunk_type = data[index + 4 : index + 8]
        # Length, type, payload and the 4-byte CRC.
        end = index + 12 + length
        if end > len(data):
            raise UnidentifiedImageError("Truncated PNG chunk")

        yield chunk_type, data[index:end]
        index = end

        if chunk_type == _PNG_IEND:
            return

    raise UnidentifiedImageError("PNG ended before the IEND chunk")


def strip_png_chunks(data: bytes, *, orientation: int = 1) -> bytes:
    """Drop text, EXIF and time chunks; a Pillow re-save would lose iCCP/gAMA and APNG frames."""
    kept: list[bytes] = []
    for chunk_type, chunk in iter_png_chunks(data):
        if chunk_type in PNG_PROVENANCE_CHUNKS:
            continue
        kept.append(chunk)
        if chunk_type == _PNG_IHDR and orientation != 1:
            kept.append(png_chunk(b"eXIf", orientation_exif(orientation)))
    return PNG_SIGNATURE + b"".join(kept)
