"""Target frame sizes for a megapixel budget on a pixel grid; mirrored by the frontend."""

from __future__ import annotations

from math import floor, lcm, sqrt, trunc

from dataforge.platform.constants import MEGAPIXEL
from dataforge.platform.wire import SizeFit


def round_half_up(value: float) -> int:
    """``Math.round``, not banker's rounding, so both ports agree on a ``.5``."""
    return floor(value + 0.5)


def even_crop_part(size: int, fraction: float) -> int:
    """``trunc(size*f/2)*2`` on the six decimals ffmpeg crop/scale filters receive."""
    return max(2, trunc(size * float(f"{fraction:.6f}") / 2) * 2)


def grid_multiple(fit: SizeFit, *, even: bool = False) -> int:
    """``even`` for video: ``yuv420p`` has no odd sizes, so the grid widens to a multiple of 2."""
    return lcm(fit.multiple, 2) if even else fit.multiple


def fit_scale(size: tuple[int, int], fit: SizeFit) -> float:
    """The factor to the budget; exactly 1.0 for a frame the mode leaves to the grid trim."""
    width, height = size
    scale = sqrt(fit.megapixels * MEGAPIXEL / (width * height))
    if fit.mode == "larger":
        return min(1.0, scale)
    if fit.mode == "smaller":
        return max(1.0, scale)
    return scale


def fitted_size(
    size: tuple[int, int], fit: SizeFit, *, even: bool = False
) -> tuple[int, int] | None:
    """The budget at ``size``'s aspect on the grid; ``None`` below one cell unless enlarged."""
    width, height = size
    multiple = grid_multiple(fit, even=even)
    if width <= 0 or height <= 0:
        return None

    scale = fit_scale(size, fit)
    target = (
        max(multiple, round_half_up(width * scale / multiple) * multiple),
        max(multiple, round_half_up(height * scale / multiple) * multiple),
    )
    if scale > 1.0:
        return target

    # Shrinking or trimming only: the grid may not reach past the source.
    largest = (width // multiple * multiple, height // multiple * multiple)
    if min(largest) == 0:
        return None
    return min(target[0], largest[0]), min(target[1], largest[1])


def cover_size(size: tuple[int, int], target: tuple[int, int]) -> tuple[int, int]:
    """The even size covering ``target`` at ``size``'s aspect, for a center crop; floored."""
    width, height = size
    scale = max(target[0] / width, target[1] / height)
    return (
        max(target[0], floor(width * scale / 2) * 2),
        max(target[1], floor(height * scale / 2) * 2),
    )
