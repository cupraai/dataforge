import type { AutomationSettings } from "@/entities/operation/automationPreferences";
import { parseInput } from "@/entities/operation/comfyInputs";
import type { ComfyRunSheetDraft } from "@/features/operations/defineOperation";
import type {
  ComfyInputValue,
  ComfyPresetReference,
  ComfyPresetSummary,
  GalleryItem,
} from "@/shared/types";

/** Converts a saved `ComfyRunSettingsResponse` (and its per-preset map) into a flat draft. */
export function comfyDraftFromSaved(
  saved: AutomationSettings["comfy_run"],
  presetName?: string,
  folderItems?: readonly GalleryItem[],
): ComfyRunSheetDraft {
  const preset = presetName ?? saved.preset ?? "";
  const entry = preset ? saved.by_preset?.[preset] : undefined;
  const folderPaths = folderItems ? new Set(folderItems.map((item) => item.file.path)) : null;
  const inFolder = (path: string) => !folderPaths || folderPaths.has(path);
  const startPath = entry?.start_path && inFolder(entry.start_path) ? entry.start_path : null;
  const references = Object.fromEntries(
    Object.entries(entry?.references ?? {}).filter(([, path]) => inFolder(path)),
  );
  const inputs: Record<string, string> = {};
  if (entry?.inputs) {
    for (const [key, value] of Object.entries(entry.inputs)) {
      if (typeof value === "boolean") inputs[key] = value ? "on" : "off";
      else inputs[key] = String(value);
    }
  }
  return {
    preset,
    mode: entry?.mode ?? null,
    prompt_text: entry?.prompt_text ?? "",
    seed: entry?.seed !== null && entry?.seed !== undefined ? String(entry.seed) : "",
    inputs,
    overwrite_candidates: saved.overwrite_candidates ?? false,
    start_path: startPath,
    references,
    count: saved.count ?? 1,
    name_prefix: saved.name_prefix ?? "",
    caption_from_prompt: saved.caption_from_prompt ?? false,
  };
}

/** Whether an editing preset can load the file; ComfyUI would only fail on any other. */
export function comfyPresetLoads(preset: ComfyPresetSummary | null, item: GalleryItem): boolean {
  if (item.file.media_type === "gif") return true;
  return item.file.media_type === (preset?.source_kind ?? "image");
}

export function parseComfyInputs(
  inputs: Readonly<Record<string, string>>,
  preset: ComfyPresetSummary | null | undefined,
): Record<string, ComfyInputValue> {
  const parsedInputs: Record<string, ComfyInputValue> = {};
  if (preset) {
    for (const input of preset.inputs) {
      const parsed = parseInput(input, inputs[input.name] ?? "");
      if (parsed !== null && parsed !== undefined) parsedInputs[input.name] = parsed;
    }
  }
  return parsedInputs;
}

/** The chosen files the preset has a loader for; the server refuses any other name. */
export function presetReferenceFiles(
  files: Readonly<Record<string, string>>,
  references: readonly ComfyPresetReference[],
): Record<string, string> {
  return Object.fromEntries(
    references.flatMap(({ name }) => (files[name] ? [[name, files[name]]] : [])),
  );
}

export function parseComfySeed(seed: string): number | null {
  const trimmed = seed.trim();
  return trimmed && /^\d+$/.test(trimmed) ? Number(trimmed) : null;
}
