import type { ComfyPresetSummary, StudioWorkflow } from "@/shared/types";
import type { Setting } from "./settings";
import type { SlotGroup } from "./slots";

/** A workflow of the project with what its preset takes. */
export interface OpenWorkflow {
  workflow: StudioWorkflow;
  /** Null while the presets are being read, and when this one is not among them. */
  preset: ComfyPresetSummary | null;
  groups: readonly SlotGroup[];
  settings: readonly Setting[];
}
