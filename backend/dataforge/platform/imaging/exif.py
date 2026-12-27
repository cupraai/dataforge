from __future__ import annotations

from typing import Literal

from PIL import Image

#: PNG eXIf and WebP EXIF carry the TIFF block bare.
EXIF_HEADER = b"Exif\x00\x00"


_ORIENTATION_TAG = 0x0112


def orientation_exif(orientation: int) -> bytes:
    """What stripping keeps so the pixels still turn."""
    exif = Image.Exif()
    exif[_ORIENTATION_TAG] = orientation
    return exif.tobytes().removeprefix(EXIF_HEADER)


def upright_exif(tiff: bytes) -> bytes:
    """Orientation set to 1, patched in place so no other tag is re-encoded."""
    endian: Literal["little", "big"]
    if tiff[:2] == b"II":
        endian = "little"
    elif tiff[:2] == b"MM":
        endian = "big"
    else:
        return tiff
    if len(tiff) < 8:
        return tiff
    ifd = int.from_bytes(tiff[4:8], endian)
    if ifd + 2 > len(tiff):
        return tiff
    for index in range(int.from_bytes(tiff[ifd : ifd + 2], endian)):
        entry = ifd + 2 + 12 * index
        if entry + 12 > len(tiff):
            break
        if int.from_bytes(tiff[entry : entry + 2], endian) == _ORIENTATION_TAG:
            # A SHORT sits left-justified in the 4-byte value field.
            value = entry + 8
            return tiff[:value] + (1).to_bytes(2, endian) + tiff[value + 2 :]
    return tiff
