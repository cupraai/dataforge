import { createElement, type ComponentType } from "react";
import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import { parseInput } from "@/entities/operation/comfyInputs";
import { JOB_TYPE_META } from "@/entities/operation/jobMeta";
import { stepSummary } from "@/entities/operation/stepSummary";
import {
  defineOperation,
  type ComfyRunSheetDraft,
  type DraftContext,
  type OperationDrafts,
  type OperationFormProps,
  type OperationRegistry,
  type OperationRunSource,
  type OperationUi,
  type SummaryContext,
} from "@/features/operations/defineOperation";
import { autoCaptionOperation } from "@/features/operations/forms/autoCaption";
import { backupCaptionsOperation } from "@/features/operations/forms/backupCaptions";
import { batchRenameOperation } from "@/features/operations/forms/batchRename";
import { checkCaptionRulesOperation } from "@/features/operations/forms/checkCaptionRules";
import { editCaptionsOperation } from "@/features/operations/forms/editCaptions";
import { replaceCaptionsOperation } from "@/features/operations/forms/replaceCaptions";
import { restoreCaptionsOperation } from "@/features/operations/forms/restoreCaptions";
import { setCaptionsOperation } from "@/features/operations/forms/setCaptions";
import { trimVideoOperation } from "@/features/operations/forms/trimVideo";
import { verifyCaptionsOperation } from "@/features/operations/forms/verifyCaptions";
import {
  JOB_SHEET_META,
  comfyDraftFromSaved,
  createBlankShowcaseItem,
  validateJobDraft,
  type LegacyOperationId,
} from "@/features/operations/jobSheetRegistry";
import { JobFormSwitch } from "@/features/operations/sheet/JobFormSwitch";
import { showcaseBody } from "@/features/operations/showcase";
import type {
  ComfyEditJobSettings,
  ComfyInputValue,
  ComfyRunRunSettings,
  OperationId,
  OperationSettings,
  StepSettings,
  WorkflowStep,
} from "@/shared/types";

function createLegacyForm<Id extends LegacyOperationId>(
  id: Id,
): ComponentType<OperationFormProps<Id>> {
  function LegacyOperationForm({ value, onChange, disabled, context }: OperationFormProps<Id>) {
    const drafts = { [id]: value } as unknown as OperationDrafts;
    return createElement(JobFormSwitch, {
      jobType: id,
      drafts,
      onPatchDraft: (_jobType, patch) => {
        onChange(patch as unknown as Partial<OperationDrafts[Id]>);
      },
      folderItems: context.folderItems,
      watermarkStoredImage: context.watermarkStoredImage,
      pickedPng: context.pickedPng,
      onPickPng: context.onPickPng,
      onClearPickedPng: context.onClearPickedPng,
      comfyPresets: context.comfyPresets,
      selectedComfyPreset: context.selectedComfyPreset,
      comfyPresetMissing: context.comfyPresetMissing,
      embedded: context.embedded,
      showcaseLoras: context.showcaseLoras,
      editingStep: context.editingStep,
      disabled,
    });
  }
  LegacyOperationForm.displayName = `LegacyOperationForm(${id})`;
  return LegacyOperationForm;
}

function legacyFormProblem<Id extends LegacyOperationId>(
  id: Id,
  draft: OperationDrafts[Id],
  context: DraftContext,
): string | null {
  return validateJobDraft(id, { [id]: draft } as unknown as OperationDrafts, {
    folderName: "",
    comfyReady: true,
    comfyPreset: context.comfyPreset ?? null,
    comfyEmbedded: Boolean(context.comfyEmbedded),
    comfyGenerating: Boolean(context.comfyGenerating),
    comfyPresetMissing: Boolean(context.comfyPresetMissing),
    watermarkImageReady: Boolean(context.watermarkImageReady),
    editingStep: true,
  });
}

function legacySummary<Id extends Exclude<LegacyOperationId, "comfy_showcase">>(
  id: Id,
  settings: StepSettings[Id],
  context: SummaryContext,
): string {
  const step = {
    job_type: id,
    settings,
    on_failed_files: "stop",
  } as WorkflowStep;
  return stepSummary(step, context.thinkingChoices);
}

function parseComfyInputs(
  draft: ComfyRunSheetDraft,
  context: DraftContext,
): Record<string, ComfyInputValue> {
  const parsedInputs: Record<string, ComfyInputValue> = {};
  if (context.comfyPreset) {
    for (const input of context.comfyPreset.inputs) {
      const parsed = parseInput(input, draft.inputs[input.name] ?? "");
      if (parsed !== null && parsed !== undefined) parsedInputs[input.name] = parsed;
    }
  }
  return parsedInputs;
}

function parseComfySeed(seed: string): number | null {
  const trimmed = seed.trim();
  return trimmed && /^\d+$/.test(trimmed) ? Number(trimmed) : null;
}

const DEFAULT_SETTINGS = emptyAutomationSettings("");

function comfyDraftFromRun(
  settings: OperationRunSource<"comfy_run">,
  context: DraftContext,
): ComfyRunSheetDraft {
  const remembered = context.saved?.comfy_run ?? DEFAULT_SETTINGS.comfy_run;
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

function legacyBase<Id extends LegacyOperationId>(id: Id) {
  return {
    id,
    icon: JOB_TYPE_META[id].icon,
    group: JOB_TYPE_META[id].group,
    description: JOB_SHEET_META[id].description,
    Form: createLegacyForm(id),
    problem: (draft: OperationDrafts[Id], context: DraftContext) =>
      legacyFormProblem(id, draft, context),
  };
}

/**
 * Exhaustive map of all 19 operations. A missing `OperationId` is a compile error.
 * Ten operations (`trim_video`, `batch_rename`, and all 8 caption operations) run on the native
 * `defineOperation` + server plan path; the remaining 9 stay bridged until Part 2 ports them.
 */
export const OPERATIONS: OperationRegistry = {
  auto_caption: autoCaptionOperation,
  set_captions: setCaptionsOperation,
  replace_captions: replaceCaptionsOperation,
  edit_captions: editCaptionsOperation,
  check_caption_rules: checkCaptionRulesOperation,
  verify_captions: verifyCaptionsOperation,

  find_duplicates: defineOperation({
    ...legacyBase("find_duplicates"),
    toDraft: (saved) => ({ ...saved }),
    fromRun: (settings) => ({ ...DEFAULT_SETTINGS.find_duplicates, ...settings }),
    toSettings: (draft) => ({ threshold: draft.threshold }),
    toStep: (draft) => ({ threshold: draft.threshold }),
    summary: (settings, context) => legacySummary("find_duplicates", settings, context),
  }),

  check_quality: defineOperation({
    ...legacyBase("check_quality"),
    toDraft: (saved) => ({ ...saved }),
    fromRun: (settings) => ({ ...DEFAULT_SETTINGS.check_quality, ...settings }),
    toSettings: (draft) => ({ ...draft }),
    toStep: (draft) => ({ ...draft }),
    summary: (settings, context) => legacySummary("check_quality", settings, context),
  }),

  auto_adjust: defineOperation({
    ...legacyBase("auto_adjust"),
    toDraft: () => ({ replace_adjustments: false, reset_adjustments: false }),
    fromRun: (settings) => ({
      replace_adjustments: false,
      reset_adjustments: false,
      ...settings,
    }),
    toSettings: (draft) => ({
      replace_adjustments: !draft.reset_adjustments && draft.replace_adjustments,
      reset_adjustments: draft.reset_adjustments,
    }),
    toStep: (draft) => ({
      replace_adjustments: !draft.reset_adjustments && draft.replace_adjustments,
      reset_adjustments: draft.reset_adjustments,
    }),
    summary: (settings, context) => legacySummary("auto_adjust", settings, context),
  }),

  resize: defineOperation({
    ...legacyBase("resize"),
    toDraft: (saved) => ({
      ...saved,
      frame_rate: saved.frame_rate ?? null,
      reset_size: false,
    }),
    fromRun: (settings) => ({
      ...DEFAULT_SETTINGS.resize,
      frame_rate: null,
      reset_size: false,
      ...settings,
    }),
    toSettings: (draft, context) => {
      if (draft.reset_size) {
        const remembered = context.saved?.resize;
        return {
          megapixels: remembered?.megapixels ?? draft.megapixels,
          multiple: remembered?.multiple ?? draft.multiple,
          mode: remembered?.mode ?? draft.mode,
          frame_rate: remembered?.frame_rate ?? draft.frame_rate ?? null,
          reset_size: true,
        };
      }
      return { ...draft, reset_size: false };
    },
    toStep: (draft) => ({ ...draft }),
    summary: (settings, context) => legacySummary("resize", settings, context),
  }),

  trim_video: trimVideoOperation,

  split_video: defineOperation({
    ...legacyBase("split_video"),
    toDraft: (saved) => ({ ...saved, frame_rate: saved.frame_rate ?? null }),
    fromRun: (settings) => ({
      ...DEFAULT_SETTINGS.split_video,
      frame_rate: null,
      ...settings,
    }),
    toSettings: (draft, context) => {
      const remembered = context.saved?.split_video;
      return {
        ...draft,
        longest_seconds:
          draft.mode === "scenes"
            ? draft.longest_seconds
            : (remembered?.longest_seconds ?? draft.longest_seconds),
        interval_seconds:
          draft.mode === "interval"
            ? draft.interval_seconds
            : (remembered?.interval_seconds ?? draft.interval_seconds),
      };
    },
    toStep: (draft) => ({ ...draft }),
    summary: (settings, context) => legacySummary("split_video", settings, context),
  }),

  watermark: defineOperation({
    ...legacyBase("watermark"),
    toDraft: (saved) => ({ ...saved }),
    fromRun: (settings) => ({ ...DEFAULT_SETTINGS.watermark, ...settings }),
    toSettings: (draft) => ({ ...draft, text: draft.text.trim() }),
    toStep: (draft) => ({ ...draft }),
    summary: (settings, context) => legacySummary("watermark", settings, context),
  }),

  batch_rename: batchRenameOperation,

  strip_metadata: defineOperation({
    ...legacyBase("strip_metadata"),
    toDraft: () => ({}),
    fromRun: () => ({}),
    toSettings: () => ({}),
    toStep: () => ({}),
    summary: (settings, context) => legacySummary("strip_metadata", settings, context),
  }),

  backup_captions: backupCaptionsOperation,
  restore_captions: restoreCaptionsOperation,

  comfy_run: defineOperation({
    ...legacyBase("comfy_run"),
    toDraft: (saved, context) => comfyDraftFromSaved(saved, undefined, context.folderItems),
    fromRun: (settings, context) => comfyDraftFromRun(settings, context),
    toSettings: (draft, context): ComfyRunRunSettings => {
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
        inputs: parseComfyInputs(draft, context),
        overwrite_candidates: draft.overwrite_candidates,
        mode: generating ? "generate" : "edit",
        start_path: generating ? draft.start_path : null,
        count: draft.count,
        name_prefix: draft.name_prefix.trim(),
        caption_from_prompt: draft.caption_from_prompt,
      };
    },
    toStep: (draft, context): ComfyEditJobSettings => ({
      preset: draft.preset,
      seed: parseComfySeed(draft.seed),
      prompt_text: draft.prompt_text,
      inputs: parseComfyInputs(draft, context),
      overwrite_candidates: draft.overwrite_candidates,
    }),
    summary: (settings, context) => legacySummary("comfy_run", settings, context),
  }),

  comfy_showcase: defineOperation({
    ...legacyBase("comfy_showcase"),
    toDraft: (saved) => ({
      ...saved,
      items:
        saved.items.length > 0
          ? saved.items.map((item) => ({
              ...item,
              loras: item.loras.map((lora) => ({ ...lora })),
              inputs: { ...item.inputs },
            }))
          : [createBlankShowcaseItem()],
      subject_loras: [...saved.subject_loras],
    }),
    fromRun: (settings) => {
      const merged = { ...DEFAULT_SETTINGS.comfy_showcase, ...settings };
      return {
        ...merged,
        items:
          merged.items.length > 0
            ? merged.items.map((item) => ({
                ...item,
                loras: item.loras.map((lora) => ({ ...lora })),
                inputs: { ...item.inputs },
              }))
            : [createBlankShowcaseItem()],
        subject_loras: [...merged.subject_loras],
      };
    },
    toSettings: (draft, context) => showcaseBody(draft, context.showcasePreset ?? null),
    summary: () => "",
  }),
};

export function getOperation<Id extends OperationId>(id: Id): OperationUi<Id> {
  return OPERATIONS[id];
}

export function isOperationId(value: string): value is OperationId {
  return Object.hasOwn(OPERATIONS, value);
}

/**
 * Whether `drafts[id]` breaks wire-schema numeric bounds that `/plan` would reject with HTTP 422.
 * Text/empty-field errors still go to `/plan` so the strip, legend, and file count stay live.
 */
export function blocksServerPlan<Id extends OperationId>(id: Id, drafts: OperationDrafts): boolean {
  if (id === "trim_video") {
    const draft = drafts.trim_video;
    return !draft.reset_trim && OPERATIONS.trim_video.problem(draft, {}) !== null;
  }
  if (id === "batch_rename") {
    const start = drafts.batch_rename.start_number;
    return !Number.isInteger(start) || start < 0;
  }
  return false;
}

export function operationProblem<Id extends OperationId>(
  id: Id,
  drafts: OperationDrafts,
  context: DraftContext,
): string | null {
  return OPERATIONS[id].problem(drafts[id], context);
}

export function operationToSettings<Id extends OperationId>(
  id: Id,
  drafts: OperationDrafts,
  context: DraftContext,
): OperationSettings[Id] {
  return OPERATIONS[id].toSettings(drafts[id], context);
}

export function operationToStep<Id extends OperationId>(
  id: Id,
  drafts: OperationDrafts,
  context: DraftContext,
): StepSettings[Id] | undefined {
  return OPERATIONS[id].toStep?.(drafts[id], context);
}

export function operationSummary(step: WorkflowStep, context: SummaryContext): string {
  switch (step.job_type) {
    case "auto_caption":
      return OPERATIONS.auto_caption.summary(step.settings, context);
    case "set_captions":
      return OPERATIONS.set_captions.summary(step.settings, context);
    case "replace_captions":
      return OPERATIONS.replace_captions.summary(step.settings, context);
    case "edit_captions":
      return OPERATIONS.edit_captions.summary(step.settings, context);
    case "check_caption_rules":
      return OPERATIONS.check_caption_rules.summary(step.settings, context);
    case "verify_captions":
      return OPERATIONS.verify_captions.summary(step.settings, context);
    case "batch_rename":
      return OPERATIONS.batch_rename.summary(step.settings, context);
    case "backup_captions":
      return OPERATIONS.backup_captions.summary(step.settings, context);
    case "restore_captions":
      return OPERATIONS.restore_captions.summary(step.settings, context);
    case "trim_video":
      return OPERATIONS.trim_video.summary(step.settings, context);
    default:
      return stepSummary(step, context.thinkingChoices);
  }
}
