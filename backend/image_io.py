"""The pixels must outlive the handle, or Windows locks the source."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from PIL import Image, ImageOps, PngImagePlugin, TiffImagePlugin
from pillow_heif import register_heif_opener

# Registered process-wide, so every `Image.open` reads HEIC.
register_heif_opener()


class _StripReadTiffImageFile(TiffImagePlugin.TiffImageFile):
    """Pillow 13 memory-maps an uncompressed TIFF at its turned size, scrambling a frame its
    Orientation turns a quarter; a seek of its own makes Pillow read the strips instead."""

    def load_seek(self, pos: int) -> None:
        assert self.fp is not None
        self.fp.seek(pos)


# Registered process-wide like HEIC, in place of Pillow's own TIFF reader.
Image.register_open("TIFF", _StripReadTiffImageFile, Image.OPEN["TIFF"][1])

JPEG_SUFFIXES = {".jpg", ".jpeg"}
JPEG_QUALITY = 92
WEBP_QUALITY = 92
#: zlib's default; level 9 took about 7x as long on a 25MP PNG for files only about 5% smaller.
PNG_COMPRESS_LEVEL = 6

#: "RIFF", size, "WEBP", then a VP8X chunk whose first payload byte holds the feature flags.
_WEBP_VP8X_HEADER_LENGTH = 21
_WEBP_ANIMATION_FLAG = 0x02

ANIMATED_WEBP_MESSAGE = (
    "This WebP is animated, and editing it as an image would keep only its first frame. "
    "Convert it to MP4 first."
)


#: EXIF Orientation values that turn the frame a quarter, swapping its sides.
QUARTER_TURN_ORIENTATIONS = frozenset({5, 6, 7, 8})

_ORIENTATION_TAG = 0x0112


class ImageReadError(Exception):
    """Pillow cannot open or decode the source."""


class AnimatedImageError(ValueError):
    """A still-image rewrite would flatten the animation to its first frame."""


def is_animated_webp(path: Path) -> bool:
    """By content, since edits read the suffixed backup; the header alone, so no decode."""
    try:
        with path.open("rb") as handle:
            header = handle.read(_WEBP_VP8X_HEADER_LENGTH)
    except OSError:
        return False
    return (
        len(header) == _WEBP_VP8X_HEADER_LENGTH
        and header[:4] == b"RIFF"
        and header[8:16] == b"WEBPVP8X"
        and bool(header[20] & _WEBP_ANIMATION_FLAG)
    )


def refuse_animated_webp(path: Path) -> None:
    if is_animated_webp(path):
        raise AnimatedImageError(ANIMATED_WEBP_MESSAGE)


@dataclass(frozen=True, slots=True)
class ImageMetadata:
    """What a rewrite keeps from the file it replaces; ICC profile and DPI come with the pixels."""

    #: With the ``Exif\0\0`` header, as JPEG wants it; empty when there is none.
    exif: bytes = b""
    xmp: bytes = b""
    comment: bytes = b""
    #: Type and payload of each PNG text chunk, workflow included, kept byte for byte.
    png_text: tuple[tuple[bytes, bytes], ...] = ()


def displayed_image(image: Image.Image) -> Image.Image:
    """EXIF Orientation applied, then dropped."""
    if image.mode.startswith("I;16"):
        # Pillow clips 16-bit grey to white instead of scaling it.
        image = image.point(lambda value: value / 256).convert("L")
    return ImageOps.exif_transpose(image) or image


def displayed_size(image: Image.Image) -> tuple[int, int]:
    """Read from the header without decoding."""
    width, height = image.size
    if image.format == "TIFF":
        # Pillow's TIFF reader already turns size and pixels.
        return width, height
    # PngImageFile.getexif decodes every pixel looking for eXIf after IDAT.
    exif = Image.Image.getexif(image) if image.format == "PNG" else image.getexif()
    if exif.get(_ORIENTATION_TAG) in QUARTER_TURN_ORIENTATIONS:
        return height, width
    return width, height


def load_image_for_edit(source: Path) -> tuple[Image.Image, str]:
    """Inside ``with`` so Windows does not lock a multi-frame JPEG or APNG."""
    try:
        with Image.open(source) as opened:
            opened.load()
            # So an edit is expressed against the frame the viewer sees.
            oriented = displayed_image(opened)
            source_mode = oriented.mode
            # convert("RGBA") drops tRNS from info.
            if source_mode == "P" and "transparency" in oriented.info:
                source_mode = "PA"
            return oriented.convert("RGBA"), source_mode
    except (OSError, Image.DecompressionBombError) as exc:
        raise ImageReadError(str(exc)) from exc


def save_image_preserving_format(
    image: Image.Image,
    destination: Path,
    *,
    suffix: str,
    source_mode: str,
    metadata: ImageMetadata,
) -> None:
    """Paletted sources come back truecolor unless they had transparency."""
    suffix = suffix.lower()

    # Pillow's JPEG and WebP savers read the profile and density from encoderinfo only.
    icc_profile = image.info.get("icc_profile")
    dpi = image.info.get("dpi")
    icc = {"icc_profile": icc_profile} if icc_profile else {}
    density = {"dpi": dpi} if dpi else {}

    if suffix in JPEG_SUFFIXES:
        # 4:2:0 halves the resolution of thin strokes a crop magnifies.
        image.convert("RGB").save(
            destination,
            format="JPEG",
            quality=JPEG_QUALITY,
            subsampling=0,
            optimize=True,
            exif=metadata.exif,
            xmp=metadata.xmp,
            # Named even when empty, or Pillow falls back to the source's comment.
            comment=metadata.comment,
            **icc,
            **density,
        )
        return

    if suffix == ".bmp":
        # BMP has no reliable slot for a profile or density.
        image.convert("RGB").save(destination, format="BMP")
        return

    keeps_alpha = source_mode in {"RGBA", "LA", "PA"} or (
        source_mode == "P" and "transparency" in image.info
    )
    prepared = image if keeps_alpha else image.convert("RGB")

    if suffix == ".webp":
        prepared.save(
            destination,
            format="WEBP",
            quality=WEBP_QUALITY,
            method=6,
            exif=metadata.exif,
            xmp=metadata.xmp,
            **icc,
        )
        return

    text = PngImagePlugin.PngInfo()
    for chunk_type, payload in metadata.png_text:
        text.add(chunk_type, payload)
    prepared.save(
        destination,
        format="PNG",
        compress_level=PNG_COMPRESS_LEVEL,
        pnginfo=text,
        exif=metadata.exif,
        **icc,
        **density,
    )
