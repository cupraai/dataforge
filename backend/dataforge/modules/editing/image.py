"""Edit one image in place from its original; odd dimensions are kept."""

from __future__ import annotations

from math import ceil
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

from dataforge.assets.changes import Changes, FileChange
from dataforge.assets.claims import ClaimRegistry
from dataforge.assets.edit_state import original_path_for, read_spec, restore_backup, staged_edit
from dataforge.assets.probe.dimensions import media_dimensions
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
from dataforge.engine.wire import OperationPlan
from dataforge.modules.editing.color.adjust import (
    is_adjust_identity,
    is_global_identity,
    lut_filter,
)
from dataforge.modules.editing.color.detail import apply_detail, is_detail_identity
from dataforge.modules.editing.constants import IMAGE_EDIT_EXTENSIONS
from dataforge.modules.editing.fill.chain import (
    apply_fill_chain,
    archived_assets,
    file_digest,
    resolve_fill_chain,
    write_archive,
)
from dataforge.modules.editing.wire import (
    ColorAdjust,
    EditCropRect,
    ImageEditResponse,
    ImageEditSpec,
    MaskRegion,
    StyleEffect,
)
from dataforge.platform.imaging.io import (
    load_image_for_edit,
    refuse_animated_webp,
    save_image_preserving_format,
)
from dataforge.platform.imaging.metadata import read_image_metadata
from dataforge.platform.imaging.resample import fitted_image
from dataforge.platform.imaging.size_fit import fit_scale, fitted_size
from dataforge.platform.time_format import format_iso_timestamp

IDENTITY_EPSILON = 1e-9

#: A block hides about as much as a Gaussian a quarter its size.
BLUR_RADIUS_DIVISOR = 4

#: Pillow rotates counter-clockwise; the spec is clockwise.
_CLOCKWISE_TRANSPOSE = {
    90: Image.Transpose.ROTATE_270,
    180: Image.Transpose.ROTATE_180,
    270: Image.Transpose.ROTATE_90,
}


def read_image_edit_spec(media: Path) -> ImageEditSpec | None:
    return read_spec(media, ImageEditSpec)


def is_identity_spec(spec: ImageEditSpec) -> bool:
    return (
        not spec.fills
        and not spec.masks
        and spec.crop is None
        and not spec.mirror_h
        and not spec.mirror_v
        and spec.rotate == 0
        and abs(spec.scale - 1.0) < IDENTITY_EPSILON
        and spec.fit is None
        and is_adjust_identity(spec.adjust, spec.effect)
    )


def resolve_image_format(media: Path) -> str:
    suffix = media.suffix.lower()
    if suffix not in IMAGE_EDIT_EXTENSIONS:
        raise ValueError(f"{media.suffix} images cannot be edited")
    return suffix


def crop_box(size: tuple[int, int], crop: EditCropRect) -> tuple[int, int, int, int]:
    """A rect that reaches the frame still reaches it in pixels."""
    width, height = size
    left = min(round(width * crop.x), width - 1)
    top = min(round(height * crop.y), height - 1)
    right = min(round(width * (crop.x + crop.width)), width)
    bottom = min(round(height * (crop.y + crop.height)), height)
    return left, top, max(right, left + 1), max(bottom, top + 1)


def scaled_size(size: tuple[int, int], scale: float) -> tuple[int, int]:
    """A 5% scale of a thumbnail can round to zero."""
    width, height = size
    return max(1, round(width * scale)), max(1, round(height * scale))


def fit_input_size(size: tuple[int, int], spec: ImageEditSpec) -> tuple[int, int]:
    """Cropped, then turned."""
    if spec.crop is not None:
        left, top, right, bottom = crop_box(size, spec.crop)
        size = (right - left, bottom - top)
    return (size[1], size[0]) if spec.rotate in (90, 270) else size


def blurred_region(
    image: Image.Image, box: tuple[int, int, int, int], radius: float
) -> Image.Image:
    """Blurred with real neighbours, or a bare patch leaves a seam."""
    left, top, right, bottom = box
    pad = ceil(radius * 2)
    outer = (
        max(0, left - pad),
        max(0, top - pad),
        min(image.width, right + pad),
        min(image.height, bottom + pad),
    )
    blurred = image.crop(outer).filter(ImageFilter.GaussianBlur(radius))
    return blurred.crop((left - outer[0], top - outer[1], right - outer[0], bottom - outer[1]))


def pixelated_region(image: Image.Image, box: tuple[int, int, int, int], block: int) -> Image.Image:
    """Averaged blocks with hard edges."""
    patch = image.crop(box)
    width, height = patch.size
    reduced = (max(1, width // block), max(1, height // block))
    return patch.resize(reduced, Image.Resampling.BOX).resize(patch.size, Image.Resampling.NEAREST)


def blacked_region(image: Image.Image, box: tuple[int, int, int, int]) -> Image.Image:
    """A zero alpha would be a hole, not a black rectangle."""
    size = (box[2] - box[0], box[3] - box[1])
    fill = (0, 0, 0, 255) if "A" in image.getbands() else 0
    return Image.new(image.mode, size, fill)


def mask_extent(size: tuple[int, int], strength: float) -> float:
    """A fraction of the frame's shorter side, never the region's."""
    return strength * min(size)


def masked_image(image: Image.Image, regions: list[MaskRegion]) -> Image.Image:
    """The caller's image is the loaded original."""
    masked = image.copy()

    for region in regions:
        box = crop_box(masked.size, region)

        if region.mode == "blackout":
            patch = blacked_region(masked, box)
        else:
            extent = mask_extent(masked.size, region.strength)
            patch = (
                pixelated_region(masked, box, max(1, round(extent)))
                if region.mode == "pixelate"
                else blurred_region(masked, box, max(1.0, extent / BLUR_RADIUS_DIVISOR))
            )

        masked.paste(patch, box)

    return masked


def adjusted_image(
    image: Image.Image, adjust: ColorAdjust, effect: StyleEffect | None = None
) -> Image.Image:
    """Alpha and ``info`` (ICC, DPI) survive."""
    if not is_detail_identity(adjust):
        pixels = np.asarray(image.convert("RGB"), dtype=np.float32) / 255.0
        detailed = Image.fromarray(np.round(apply_detail(pixels, adjust) * 255.0).astype(np.uint8))
        if "A" in image.getbands():
            detailed.putalpha(image.getchannel("A"))
        detailed.info.update(image.info)
        image = detailed

    if not is_global_identity(adjust, effect):
        image = image.filter(lut_filter(adjust, effect))

    return image


def render_image_edit(image: Image.Image, spec: ImageEditSpec) -> Image.Image:
    """Order is mask, crop, mirror, rotate, scale, adjust."""
    if spec.masks:
        image = masked_image(image, spec.masks)

    if spec.crop is not None:
        image = image.crop(crop_box(image.size, spec.crop))

    if spec.mirror_h:
        image = image.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
    if spec.mirror_v:
        image = image.transpose(Image.Transpose.FLIP_TOP_BOTTOM)

    if spec.rotate:
        image = image.transpose(_CLOCKWISE_TRANSPOSE[spec.rotate])

    if spec.fit is not None:
        target = fitted_size(image.size, spec.fit)
        if target is not None and target != image.size:
            if fit_scale(image.size, spec.fit) == 1.0:
                # Only the grid trim: a crop keeps every pixel as sharp as the source.
                left = (image.width - target[0]) // 2
                top = (image.height - target[1]) // 2
                image = image.crop((left, top, left + target[0], top + target[1]))
            else:
                image = fitted_image(image, target)
    elif abs(spec.scale - 1.0) > IDENTITY_EPSILON:
        image = image.resize(scaled_size(image.size, spec.scale), Image.Resampling.LANCZOS)

    if not is_adjust_identity(spec.adjust, spec.effect):
        image = adjusted_image(image, spec.adjust, spec.effect)

    return image


def describe_edited(
    media: Path, *, has_backup: bool, replaced_externally: bool = False
) -> ImageEditResponse:
    stat = media.stat()
    dimensions = media_dimensions(media, "image", stat.st_mtime_ns, stat.st_size)
    return ImageEditResponse(
        path=str(media),
        size=stat.st_size,
        modified_at=format_iso_timestamp(stat.st_mtime),
        width=dimensions[0] if dimensions else None,
        height=dimensions[1] if dimensions else None,
        has_backup=has_backup,
        replaced_externally=replaced_externally,
    )


def apply_image_edit(media: Path, spec: ImageEditSpec, *, changes: Changes) -> ImageEditResponse:
    """On failure the live file is left byte-identical."""
    with changes.begin([media], "render", direction="replace") as change:
        return _apply_claimed(media, spec, claims=changes.claims, change=change)


def _apply_claimed(
    media: Path,
    spec: ImageEditSpec,
    *,
    claims: ClaimRegistry,
    change: FileChange | None = None,
) -> ImageEditResponse:
    suffix = resolve_image_format(media)
    # Before `staged_edit`, which would keep a backup of a file that is never edited.
    refuse_animated_webp(original_path_for(media))

    with staged_edit(media, claims=claims, change=change) as edit:
        # An adopted replacement has no saved fills left.
        saved = read_image_edit_spec(media)
        # The live file, not the original, so metadata stripped since the last edit stays gone.
        metadata = read_image_metadata(media)
        image, source_mode = load_image_for_edit(edit.source)
        fills = (
            resolve_fill_chain(media, spec.fills, file_digest(edit.source)) if spec.fills else []
        )
        if fills or saved is not None:
            # Saved fills stay archived until this publish succeeds, so a failure stays reopenable.
            kept = {asset.fill.id for asset in fills}
            previous = [
                asset
                for asset in archived_assets(media, saved.fills if saved else [])
                if asset.fill.id not in kept
            ]
            write_archive(media, [*fills, *previous])
        save_image_preserving_format(
            render_image_edit(apply_fill_chain(image, fills), spec),
            edit.temp_path,
            suffix=suffix,
            source_mode=source_mode,
            metadata=metadata,
        )
        edit.publish(spec)

    return describe_edited(media, has_backup=True, replaced_externally=edit.adopted)


def revert_image_edit(media: Path, *, changes: Changes) -> ImageEditResponse:
    with changes.begin([media], "render", direction="replace") as change:
        reverted = restore_backup(media, claims=changes.claims, change=change)

    return describe_edited(media, has_backup=False, replaced_externally=not reverted)


IMAGE_EDIT_DIRECT_OPERATION_ID = "image_edit"


def _image_edit_direct_plan(
    _ctx: PlanContext, _scope: Scope, _settings: ImageEditSpec
) -> OperationPlan:
    return OperationPlan()


def _image_edit_direct_verdict(_stats: RunStats, _generates: bool) -> Verdict:
    return Verdict(status="completed")


def _run_image_edit_direct(
    ctx: RunContext,
    scope: Scope,
    settings: ImageEditSpec,
    _prepared: object,
) -> RunResult:
    assert scope.files
    media = scope.files[0]
    assert ctx.changes is not None
    with ctx.changes.begin([media], "render", run_id=ctx.run_id, direction="replace") as change:
        response = _apply_claimed(media, settings, claims=ctx.changes.claims, change=change)
    return RunResult(total=1, processed=1, stats={"success": 1}, details=response)


IMAGE_EDIT_DIRECT_OPERATION: Operation[ImageEditSpec] = Operation(
    id=IMAGE_EDIT_DIRECT_OPERATION_ID,
    label="Edit image",
    settings=ImageEditSpec,
    plan=_image_edit_direct_plan,
    run=_run_image_edit_direct,
    verdict=_image_edit_direct_verdict,
    direct=DirectLimits(active=None, per_target=1, remembered=20),
    thread_prefix="image-edit",
)
