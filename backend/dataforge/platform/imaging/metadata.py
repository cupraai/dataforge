"""Read the metadata an edited image keeps from the file it replaces."""

from __future__ import annotations

import re
import struct
from contextlib import suppress
from pathlib import Path

from PIL import Image, UnidentifiedImageError

from dataforge.platform.imaging.io import ImageMetadata, ImageReadError
from dataforge.platform.imaging.png_chunks import PNG_SIGNATURE, iter_png_chunks

_ORIENTATION_TAG = 0x0112
_PNG_TEXT_CHUNKS = frozenset({b"tEXt", b"zTXt", b"iTXt"})
#: An uncompressed XMP iTXt chunk: keyword, separator, then compression flag 0.
_PNG_PLAIN_XMP = b"XML:com.adobe.xmp\x00\x00"
#: The forms Pillow's ``exif_transpose`` removes.
_XMP_ORIENTATION = re.compile(
    rb'tiff:Orientation="[0-9]"|<tiff:Orientation>[0-9]</tiff:Orientation>'
)


def _upright_exif(raw: object) -> bytes:
    """Re-serialized without Orientation; the stale thumbnail of the old pixels goes too."""
    if not isinstance(raw, bytes) or not raw:
        return b""
    try:
        exif = Image.Exif()
        exif.load(raw)
        exif.pop(_ORIENTATION_TAG, None)
        return exif.tobytes() if len(exif) else b""
    except SyntaxError, ValueError, OSError, struct.error, ZeroDivisionError:
        return b""


def _upright_xmp(xmp: bytes) -> bytes:
    """Pillow reads Orientation from XMP when EXIF has none, which would turn the image again."""
    return _XMP_ORIENTATION.sub(b"", xmp)


def _png_metadata(data: bytes) -> ImageMetadata:
    exif = b""
    text: list[tuple[bytes, bytes]] = []
    # Pillow still decodes a PNG cut off after its pixels; the chunks before the cut are kept.
    with suppress(UnidentifiedImageError):
        for chunk_type, chunk in iter_png_chunks(data):
            # Length and type before the payload, the CRC after it.
            payload = chunk[8:-4]
            if chunk_type == b"eXIf":
                exif = _upright_exif(payload)
            elif chunk_type in _PNG_TEXT_CHUNKS:
                if chunk_type == b"iTXt" and payload.startswith(_PNG_PLAIN_XMP):
                    payload = _upright_xmp(payload)
                text.append((chunk_type, payload))
    return ImageMetadata(exif=exif, png_text=tuple(text))


def read_image_metadata(path: Path) -> ImageMetadata:
    """Headers and chunks only, so a 25MP file costs no decode; Orientation is left out."""
    try:
        # By content, as Pillow reads it, so a misnamed file still edits.
        with path.open("rb") as handle:
            is_png = handle.read(len(PNG_SIGNATURE)) == PNG_SIGNATURE
        if is_png:
            return _png_metadata(path.read_bytes())
        with Image.open(path) as opened:
            info = dict(opened.info)
    # UnidentifiedImageError is an OSError.
    except (OSError, Image.DecompressionBombError) as exc:
        raise ImageReadError(str(exc)) from exc

    xmp = info.get("xmp")
    comment = info.get("comment")
    return ImageMetadata(
        exif=_upright_exif(info.get("exif")),
        xmp=_upright_xmp(xmp) if isinstance(xmp, bytes) else b"",
        comment=comment if isinstance(comment, bytes) else b"",
    )
