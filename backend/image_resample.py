"""Lanczos fits that shrink in linear light, so fine detail keeps its brightness."""

from __future__ import annotations

import numpy as np
from PIL import Image, ImageOps

#: sRGB-encoded byte to linear light.
_LINEAR = np.where(
    np.arange(256) <= 10,
    np.arange(256) / 255.0 / 12.92,
    ((np.arange(256) / 255.0 + 0.055) / 1.055) ** 2.4,
).astype(np.float32)


def _encoded(linear: np.ndarray) -> np.ndarray:
    """Linear light in [0, 1] to sRGB bytes."""
    srgb = np.where(linear <= 0.0031308, linear * 12.92, 1.055 * np.power(linear, 1 / 2.4) - 0.055)
    return np.round(srgb * 255.0).astype(np.uint8)


def _fit_plane(plane: np.ndarray, target: tuple[int, int]) -> np.ndarray:
    return np.asarray(ImageOps.fit(Image.fromarray(plane), target, Image.Resampling.LANCZOS))


def fitted_image(image: Image.Image, target: tuple[int, int]) -> Image.Image:
    """Covers ``target`` and trims the overhang from the centre in one Lanczos pass.

    Averaging sRGB values darkens fine bright detail, so RGBA shrinks average light, with alpha
    premultiplied so a transparent pixel's colour cannot bleed. Enlarging stays in sRGB, where
    Lanczos rings less visibly around dark edges.
    """
    shrinking = target[0] < image.width and target[1] < image.height
    if image.mode != "RGBA" or not shrinking:
        return ImageOps.fit(image, target, Image.Resampling.LANCZOS)

    source = np.asarray(image)
    alpha = source[..., 3].astype(np.float32) / 255.0
    coverage = np.clip(_fit_plane(alpha, target), 0.0, 1.0)
    pixels = np.empty((target[1], target[0], 4), dtype=np.uint8)
    pixels[..., 3] = np.round(coverage * 255.0).astype(np.uint8)
    # One plane at a time: a float copy of the whole image would be four times its size.
    for channel in range(3):
        light = _fit_plane(_LINEAR[source[..., channel]] * alpha, target)
        with np.errstate(divide="ignore", invalid="ignore"):
            straight = np.where(coverage > 0.0, light / coverage, 0.0)
        pixels[..., channel] = _encoded(np.clip(straight, 0.0, 1.0))

    fitted = Image.fromarray(pixels)
    fitted.info.update(image.info)
    return fitted
