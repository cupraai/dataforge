"""Central operation catalog registering all 19 native operations plus direct operations."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import Any

from pydantic import BaseModel, Field, create_model

from dataforge.engine.operation import Catalog, Operation, undo_note_for
from dataforge.engine.outcome import OutcomeRules, OutcomeRulesMap
from dataforge.engine.wire import OperationCatalogEntry, OperationCatalogResponse
from dataforge.library.operations.batch_rename import BATCH_RENAME_OPERATION
from dataforge.modules.captions.operations.auto_caption import AUTO_CAPTION_OPERATION
from dataforge.modules.captions.operations.backup_captions import BACKUP_CAPTIONS_OPERATION
from dataforge.modules.captions.operations.check_caption_rules import CHECK_CAPTION_RULES_OPERATION
from dataforge.modules.captions.operations.edit_captions import EDIT_CAPTIONS_OPERATION
from dataforge.modules.captions.operations.replace_captions import REPLACE_CAPTIONS_OPERATION
from dataforge.modules.captions.operations.restore_captions import RESTORE_CAPTIONS_OPERATION
from dataforge.modules.captions.operations.set_captions import SET_CAPTIONS_OPERATION
from dataforge.modules.captions.operations.verify_captions import VERIFY_CAPTIONS_OPERATION
from dataforge.modules.editing.animation_to_mp4 import ANIMATION_TO_MP4_DIRECT_OPERATION
from dataforge.modules.editing.audio import AUDIO_EDIT_DIRECT_OPERATION
from dataforge.modules.editing.fill.operations import IMAGE_FILL_OPERATION
from dataforge.modules.editing.image import IMAGE_EDIT_DIRECT_OPERATION
from dataforge.modules.editing.operations.auto_adjust import AUTO_ADJUST_OPERATION
from dataforge.modules.editing.operations.resize import RESIZE_OPERATION
from dataforge.modules.editing.operations.split_video import SPLIT_VIDEO_OPERATION
from dataforge.modules.editing.operations.strip_metadata import STRIP_METADATA_OPERATION
from dataforge.modules.editing.operations.trim_video import TRIM_VIDEO_OPERATION
from dataforge.modules.editing.operations.watermark import WATERMARK_OPERATION
from dataforge.modules.editing.video import VIDEO_EDIT_DIRECT_OPERATION
from dataforge.modules.generation.operations.comfy_run import COMFY_RUN_OPERATION
from dataforge.modules.generation.operations.comfy_showcase import COMFY_SHOWCASE_OPERATION
from dataforge.modules.review.operations.check_quality import CHECK_QUALITY_OPERATION
from dataforge.modules.review.operations.find_duplicates import FIND_DUPLICATES_OPERATION
from dataforge.modules.timeline.compatible_copy import COMPATIBLE_COPY_OPERATION
from dataforge.modules.timeline.export import TIMELINE_EXPORT_OPERATION

#: Canonical display and generation order for the 19 queued operations.
OPERATION_ORDER: tuple[str, ...] = (
    "auto_caption",
    "set_captions",
    "replace_captions",
    "edit_captions",
    "check_caption_rules",
    "verify_captions",
    "find_duplicates",
    "check_quality",
    "auto_adjust",
    "resize",
    "trim_video",
    "split_video",
    "watermark",
    "batch_rename",
    "strip_metadata",
    "backup_captions",
    "restore_captions",
    "comfy_run",
    "comfy_showcase",
)


class OperationCatalog:
    """Registry of :class:`Operation` definitions implementing :class:`Catalog`."""

    def __init__(self, operations: Iterable[Operation[Any]] = ()) -> None:
        self._operations: dict[str, Operation[Any]] = {}
        for operation in operations:
            self.register(operation)

    def register(self, operation: Operation[Any]) -> None:
        self._operations[operation.id] = operation

    def labels(self) -> Mapping[str, str]:
        return {op.id: op.label for op in self._operations.values()}

    def get(self, operation_id: str) -> Operation[Any]:
        op = self._operations.get(operation_id)
        if op is None:
            raise KeyError(f"Unknown operation: {operation_id}")
        return op

    def maybe_get(self, operation_id: str) -> Operation[Any] | None:
        return self._operations.get(operation_id)

    def all(self) -> tuple[Operation[Any], ...]:
        return tuple(self._operations.values())

    def queued_operations(self) -> tuple[Operation[Any], ...]:
        return tuple(op for op in self._operations.values() if op.direct is None)

    def outcome_rules(self) -> OutcomeRulesMap:
        rules: dict[str, OutcomeRules] = {}
        for op in self._operations.values():
            rules[op.id] = op.outcome_rules
        return rules


def create_catalog() -> OperationCatalog:
    """Build a fresh catalog: 19 native queued operations plus direct operations."""
    by_id: dict[str, Operation[Any]] = {
        op.id: op
        for op in (
            AUTO_CAPTION_OPERATION,
            SET_CAPTIONS_OPERATION,
            REPLACE_CAPTIONS_OPERATION,
            EDIT_CAPTIONS_OPERATION,
            CHECK_CAPTION_RULES_OPERATION,
            VERIFY_CAPTIONS_OPERATION,
            FIND_DUPLICATES_OPERATION,
            CHECK_QUALITY_OPERATION,
            AUTO_ADJUST_OPERATION,
            RESIZE_OPERATION,
            TRIM_VIDEO_OPERATION,
            SPLIT_VIDEO_OPERATION,
            WATERMARK_OPERATION,
            BATCH_RENAME_OPERATION,
            STRIP_METADATA_OPERATION,
            BACKUP_CAPTIONS_OPERATION,
            RESTORE_CAPTIONS_OPERATION,
            COMFY_RUN_OPERATION,
            COMFY_SHOWCASE_OPERATION,
        )
    }
    ordered = [by_id[op_id] for op_id in OPERATION_ORDER]
    ordered.extend(
        (
            TIMELINE_EXPORT_OPERATION,
            COMPATIBLE_COPY_OPERATION,
            IMAGE_FILL_OPERATION,
            IMAGE_EDIT_DIRECT_OPERATION,
            VIDEO_EDIT_DIRECT_OPERATION,
            AUDIO_EDIT_DIRECT_OPERATION,
            ANIMATION_TO_MP4_DIRECT_OPERATION,
        )
    )
    return OperationCatalog(ordered)


def catalog_response(catalog: Catalog | None = None) -> OperationCatalogResponse:
    resolved: Catalog = catalog if catalog is not None else create_catalog()
    return OperationCatalogResponse(
        operations=[
            OperationCatalogEntry(
                id=op.id,
                label=op.label,
                undo_kind=op.undo_kind,
                undo_note=undo_note_for(op.undo_kind),
                needs=op.needs,
                step_eligible=op.step_settings is not None,
                step_last=op.step_last,
                sample_mode=op.sample_mode,
            )
            for op in resolved.queued_operations()
        ]
    )


def build_automation_settings_model(catalog: Catalog | None = None) -> type[BaseModel]:
    """Build ``AutomationSettingsResponse`` dynamically from registered ``Operation.memory``."""
    resolved: Catalog = catalog if catalog is not None else create_catalog()
    fields: dict[str, Any] = {"folder_path": (str, ...)}
    for op in resolved.queued_operations():
        if op.memory is not None:
            response_model = op.memory.response
            fields[op.id] = (response_model, Field(default_factory=response_model))
    return create_model(
        "AutomationSettingsResponse",
        __doc__="Each field is named after its job type.",
        **fields,
    )


AutomationSettingsResponse = build_automation_settings_model()
