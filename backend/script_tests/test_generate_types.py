from __future__ import annotations

import functools
import importlib.util
import sys
import unittest
from pathlib import Path
from types import ModuleType
from unittest.mock import patch

from pydantic import BaseModel

from dataforge.app import contract
from dataforge.modules.captions.wire import (
    EditCaptionsPreviewResponse,
    ReplaceCaptionsPreviewResponse,
    RestoreCaptionsPreviewResponse,
)
from dataforge.modules.editing.wire import ResizePreviewResponse

ROOT = Path(__file__).resolve().parents[2]
SCRIPTS = ROOT / "scripts"
GENERATE_TYPES_PATH = SCRIPTS / "generate_types.py"


@functools.cache
def _load_generate_types() -> ModuleType:
    sys.path.insert(0, str(SCRIPTS))
    try:
        spec = importlib.util.spec_from_file_location(
            "dataforge_generate_types", GENERATE_TYPES_PATH
        )
        if spec is None or spec.loader is None:
            raise RuntimeError(f"Cannot load {GENERATE_TYPES_PATH}")
        module = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = module
        spec.loader.exec_module(module)
        return module
    finally:
        sys.path.remove(str(SCRIPTS))


class _OrphanSampleResponse(BaseModel):
    """Sample payload referenced only by ``Operation.sample_response`` (no dedicated route)."""

    matched: int = 0


class GenerateTypesSampleContractTests(unittest.TestCase):
    def test_catalog_maps_expose_sample_response_models(self) -> None:
        ids, _settings, _remembered, _step, sample_models = contract.operation_catalog_type_maps()
        self.assertEqual(len(ids), 19)
        expected = {
            "edit_captions": EditCaptionsPreviewResponse,
            "replace_captions": ReplaceCaptionsPreviewResponse,
            "restore_captions": RestoreCaptionsPreviewResponse,
            "resize": ResizePreviewResponse,
        }
        for op_id in ids:
            self.assertIs(sample_models[op_id], expected.get(op_id))

    def test_render_emits_operation_sample_response_and_unreferenced_sample_models(self) -> None:
        generate_types = _load_generate_types()
        spec, loaded_contract = generate_types._load_backend()
        rendered = generate_types.render(spec, loaded_contract)
        self.assertIn("export type SampleMode = ", rendered)
        self.assertIn("export interface OperationSampleResponse {", rendered)
        self.assertIn("  edit_captions: EditCaptionsPreviewResponse;", rendered)
        self.assertIn("  trim_video: never;", rendered)
        self.assertIn("  sample_mode: SampleMode;", rendered)

        # Simulate T3.9 after legacy preview routes are deleted: model only in sample_models.
        ids, settings_models, remembered_models, step_models, sample_models = (
            contract.operation_catalog_type_maps()
        )
        patched_samples = {**sample_models, "replace_captions": _OrphanSampleResponse}
        with patch.object(
            contract,
            "operation_catalog_type_maps",
            return_value=(ids, settings_models, remembered_models, step_models, patched_samples),
        ):
            patched_spec, patched_contract = generate_types._load_backend()
            patched_ts = generate_types.render(patched_spec, patched_contract)

        self.assertIn("_OrphanSampleResponse", patched_spec["components"]["schemas"])
        self.assertIn("  replace_captions: _OrphanSampleResponse;", patched_ts)
        # Response models keep required/non-optional fields from defaults (is_response=True).
        self.assertIn("export interface _OrphanSampleResponse {\n  matched: number;\n}", patched_ts)


if __name__ == "__main__":
    unittest.main()
