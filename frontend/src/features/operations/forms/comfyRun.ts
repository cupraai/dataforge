import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import {
  defineOperation,
  type ComfyRunSheetDraft,
  type DraftContext,
  type OperationRunSource,
} from "@/features/operations/defineOperation";
import { joinSummaryParts, quotedSummaryText } from "@/features/operations/forms/captionHelpers";
import { ComfyRunForm, ComfyRunSample } from "@/features/operations/forms/ComfyRunForm";
import {
  comfyDraftFromSaved,
  parseComfyInputs,
  parseComfySeed,
} from "@/features/operations/forms/comfyRunHelpers";
import { validateFilePrefix } from "@/features/operations/forms/editingHelpers";
import { COMFY_CAPTION_TOKEN, MAX_COMFY_GENERATE_COUNT } from "@/shared/constants";
import { iconWorkflow } from "@/shared/icons";
import type { ComfyEditJobSettings, ComfyRunRunSettings } from "@/shared/types";

const DEFAULT_COMFY_RUN = emptyAutomationSettings("").comfy_run;

function comfyDraftFromRun(
  settings: OperationRunSource<"comfy_run">,
  context: DraftContext,
): ComfyRunSheetDraft {
  const remembered = context.saved?.comfy_run ?? DEFAULT_COMFY_RUN;
  const base = comfyDraftFromSaved(remembered, settings.preset, context.folderItems);
  const inputs: Record<string, string> = {};
  if (settings.inputs) {
    for (const [key, value] of Object.entries(settings.inputs)) {
      inputs[key] = typeof value === "boolean" ? (value ? "on" : "off") : String(value);
    }
  }
  return {
    preset: settings.preset ?? base.preset,
    mode: "mode" in settings && settings.mode !== undefined ? settings.mode : base.mode,
    prompt_text: settings.prompt_text ?? base.prompt_text,
    seed:
      settings.seed !== undefined
        ? settings.seed !== null
          ? String(settings.seed)
          : ""
        : base.seed,
    inputs: settings.inputs ? inputs : base.inputs,
    overwrite_candidates: settings.overwrite_candidates ?? base.overwrite_candidates,
    start_path:
      "start_path" in settings && settings.start_path !== undefined
        ? settings.start_path
        : base.start_path,
    count: "count" in settings && settings.count !== undefined ? settings.count : base.count,
    name_prefix:
      "name_prefix" in settings && settings.name_prefix !== undefined
        ? settings.name_prefix
        : base.name_prefix,
    caption_from_prompt:
      "caption_from_prompt" in settings && settings.caption_from_prompt !== undefined
        ? settings.caption_from_prompt
        : base.caption_from_prompt,
  };
}

export const comfyRunOperation = defineOperation({
  id: "comfy_run",
  icon: iconWorkflow,
  group: "integrations",
  description: "Runs a preset on each file, or makes new files from it.",
  Form: ComfyRunForm,
  Sample: ComfyRunSample,
  usesServerPlan: true,

  toDraft(saved, context): ComfyRunSheetDraft {
    return comfyDraftFromSaved(saved, undefined, context.folderItems);
  },

  fromRun(settings, context): ComfyRunSheetDraft {
    return comfyDraftFromRun(settings, context);
  },

  problem(draft, context): string | null {
    if (context.comfyPresetMissing) return "Choose an available preset.";
    if (!context.comfyEmbedded && !draft.preset) return "Choose a preset.";
    if (draft.seed.trim() && !/^\d+$/.test(draft.seed.trim())) {
      return "Seed must be a whole number of 0 or more.";
    }
    if (context.comfyPreset) {
      for (const input of context.comfyPreset.inputs) {
        const raw = (draft.inputs[input.name] ?? "").trim();
        if (!raw) continue;
        if (input.kind === "integer" && !/^-?\d+$/.test(raw)) {
          return `${input.name} must be a whole number.`;
        }
        if (input.kind === "number" && !Number.isFinite(Number(raw))) {
          return `${input.name} must be a number.`;
        }
      }
    }
    if (context.comfyGenerating) {
      if (
        draft.prompt_text.includes(COMFY_CAPTION_TOKEN) &&
        context.comfyPreset?.accepts_prompt !== false
      ) {
        return `${COMFY_CAPTION_TOKEN} works only when editing files. Remove it from the prompt.`;
      }
      if (
        !Number.isInteger(draft.count) ||
        draft.count < 1 ||
        draft.count > MAX_COMFY_GENERATE_COUNT
      ) {
        return `Generations must be 1 to ${MAX_COMFY_GENERATE_COUNT}.`;
      }
      const prefixError = validateFilePrefix(draft.name_prefix);
      if (prefixError) return prefixError;
    }
    return null;
  },

  toSettings(draft, context): ComfyRunRunSettings {
    const generating = Boolean(context.comfyGenerating);
    return {
      preset: context.comfyEmbedded ? "" : draft.preset,
      ...(context.comfyEmbedded && {
        source: {
          path: context.comfyEmbedded.mediaPath,
          node_id: context.comfyEmbedded.nodeId,
        },
      }),
      seed: parseComfySeed(draft.seed),
      prompt_text: draft.prompt_text,
      inputs: parseComfyInputs(draft.inputs, context.comfyPreset),
      overwrite_candidates: draft.overwrite_candidates,
      mode: generating ? "generate" : "edit",
      start_path: generating ? draft.start_path : null,
      count: draft.count,
      name_prefix: draft.name_prefix.trim(),
      caption_from_prompt: draft.caption_from_prompt,
    };
  },

  toStep(draft, context): ComfyEditJobSettings {
    return {
      preset: draft.preset,
      seed: parseComfySeed(draft.seed),
      prompt_text: draft.prompt_text,
      inputs: parseComfyInputs(draft.inputs, context.comfyPreset),
      overwrite_candidates: draft.overwrite_candidates,
    };
  },

  summary(settings): string {
    return joinSummaryParts([
      settings.preset ? quotedSummaryText(settings.preset) : "No preset",
      settings.seed !== null && settings.seed !== undefined && `seed ${settings.seed}`,
    ]);
  },
});
