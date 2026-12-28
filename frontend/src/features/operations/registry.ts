import {
  emptyAutomationSettings,
  type AutomationSettings,
} from "@/entities/operation/automationPreferences";
import type {
  DraftContext,
  OperationDrafts,
  OperationRegistry,
  OperationRunSource,
  OperationUi,
  SummaryContext,
} from "@/features/operations/defineOperation";
import { autoAdjustOperation } from "@/features/operations/forms/autoAdjust";
import { autoCaptionOperation } from "@/features/operations/forms/autoCaption";
import { backupCaptionsOperation } from "@/features/operations/forms/backupCaptions";
import { batchRenameOperation } from "@/features/operations/forms/batchRename";
import { checkCaptionRulesOperation } from "@/features/operations/forms/checkCaptionRules";
import { checkQualityOperation } from "@/features/operations/forms/checkQuality";
import { comfyRunOperation } from "@/features/operations/forms/comfyRun";
import { comfyDraftFromSaved } from "@/features/operations/forms/comfyRunHelpers";
import { comfyShowcaseOperation } from "@/features/operations/forms/comfyShowcase";
import { editCaptionsOperation } from "@/features/operations/forms/editCaptions";
import { findDuplicatesOperation } from "@/features/operations/forms/findDuplicates";
import { replaceCaptionsOperation } from "@/features/operations/forms/replaceCaptions";
import { resizeOperation } from "@/features/operations/forms/resize";
import { restoreCaptionsOperation } from "@/features/operations/forms/restoreCaptions";
import { setCaptionsOperation } from "@/features/operations/forms/setCaptions";
import { splitVideoOperation } from "@/features/operations/forms/splitVideo";
import { stripMetadataOperation } from "@/features/operations/forms/stripMetadata";
import { trimVideoOperation } from "@/features/operations/forms/trimVideo";
import { verifyCaptionsOperation } from "@/features/operations/forms/verifyCaptions";
import { watermarkOperation } from "@/features/operations/forms/watermark";
import {
  MAX_COMFY_GENERATE_COUNT,
  MAX_COMFY_GENERATE_PREFIX_LENGTH,
  MAX_SHOWCASE_ITEMS,
  MAX_SHOWCASE_SUBJECT_LORAS,
} from "@/shared/constants";
import type {
  GalleryItem,
  JobType,
  OperationId,
  OperationSettings,
  ServiceNeed,
  StepSettings,
  UndoKind,
  WorkflowStep,
} from "@/shared/types";

/** Exhaustive map of all 19 native operations. A missing `OperationId` is a compile error. */
export const OPERATIONS: OperationRegistry = {
  auto_caption: autoCaptionOperation,
  set_captions: setCaptionsOperation,
  replace_captions: replaceCaptionsOperation,
  edit_captions: editCaptionsOperation,
  check_caption_rules: checkCaptionRulesOperation,
  verify_captions: verifyCaptionsOperation,
  find_duplicates: findDuplicatesOperation,
  check_quality: checkQualityOperation,
  auto_adjust: autoAdjustOperation,
  resize: resizeOperation,
  trim_video: trimVideoOperation,
  split_video: splitVideoOperation,
  watermark: watermarkOperation,
  batch_rename: batchRenameOperation,
  strip_metadata: stripMetadataOperation,
  backup_captions: backupCaptionsOperation,
  restore_captions: restoreCaptionsOperation,
  comfy_run: comfyRunOperation,
  comfy_showcase: comfyShowcaseOperation,
};

interface OperationFallbackMeta {
  needs?: ServiceNeed;
  undoKind: UndoKind;
}

/** Frame-0 metadata fallback before `GET /api/operations/catalog` resolves. */
const OPERATION_FALLBACK_META: Record<OperationId, OperationFallbackMeta> = {
  auto_caption: { needs: "vision", undoKind: "undo" },
  set_captions: { undoKind: "undo" },
  replace_captions: { undoKind: "undo" },
  edit_captions: { needs: "vision", undoKind: "undo" },
  check_caption_rules: { undoKind: "none" },
  verify_captions: { needs: "vision", undoKind: "none" },
  find_duplicates: { undoKind: "none" },
  check_quality: { undoKind: "none" },
  auto_adjust: { undoKind: "originals" },
  resize: { undoKind: "originals" },
  trim_video: { undoKind: "originals" },
  split_video: { undoKind: "none" },
  watermark: { undoKind: "none" },
  batch_rename: { undoKind: "irreversible" },
  strip_metadata: { undoKind: "irreversible" },
  backup_captions: { undoKind: "none" },
  restore_captions: { undoKind: "undo" },
  comfy_run: { needs: "comfy", undoKind: "none" },
  comfy_showcase: { needs: "comfy", undoKind: "none" },
};

export function operationNeeds(id: OperationId): ServiceNeed | undefined {
  return OPERATION_FALLBACK_META[id].needs;
}

export function operationUndoKind(id: OperationId): UndoKind {
  return OPERATION_FALLBACK_META[id].undoKind;
}

export function undoKindNote(kind: UndoKind): string {
  switch (kind) {
    case "undo":
      return "Can be undone from Activity";
    case "originals":
      return "Originals are kept";
    case "irreversible":
      return "Cannot be undone";
    case "none":
      return "Captions and media stay as they are";
  }
}

export function getOperation<Id extends OperationId>(id: Id): OperationUi<Id> {
  return OPERATIONS[id];
}

export function isOperationId(value: string): value is OperationId {
  return Object.hasOwn(OPERATIONS, value);
}

/** Builds initial per-job drafts from folder preferences, respecting never-remembered defaults. */
export function createInitialJobDrafts(
  rawSettings: AutomationSettings,
  folderItems?: readonly GalleryItem[],
  override?: { jobType: JobType; initialSettings?: unknown },
): OperationDrafts {
  const defaults = emptyAutomationSettings(rawSettings.folder_path ?? "");
  const settings: AutomationSettings = {
    ...defaults,
    ...rawSettings,
    auto_caption: { ...defaults.auto_caption, ...rawSettings.auto_caption },
    set_captions: { ...defaults.set_captions, ...rawSettings.set_captions },
    replace_captions: { ...defaults.replace_captions, ...rawSettings.replace_captions },
    backup_captions: { ...defaults.backup_captions, ...rawSettings.backup_captions },
    verify_captions: { ...defaults.verify_captions, ...rawSettings.verify_captions },
    edit_captions: { ...defaults.edit_captions, ...rawSettings.edit_captions },
    batch_rename: { ...defaults.batch_rename, ...rawSettings.batch_rename },
    find_duplicates: { ...defaults.find_duplicates, ...rawSettings.find_duplicates },
    check_quality: { ...defaults.check_quality, ...rawSettings.check_quality },
    watermark: { ...defaults.watermark, ...rawSettings.watermark },
    resize: { ...defaults.resize, ...rawSettings.resize },
    split_video: { ...defaults.split_video, ...rawSettings.split_video },
    trim_video: { ...defaults.trim_video, ...rawSettings.trim_video },
    comfy_run: { ...defaults.comfy_run, ...rawSettings.comfy_run },
    comfy_showcase: { ...defaults.comfy_showcase, ...rawSettings.comfy_showcase },
  };
  const ctx: DraftContext = { saved: settings, folderItems };
  const drafts: OperationDrafts = {
    auto_caption: OPERATIONS.auto_caption.toDraft(settings.auto_caption, ctx),
    set_captions: OPERATIONS.set_captions.toDraft(settings.set_captions, ctx),
    replace_captions: OPERATIONS.replace_captions.toDraft(settings.replace_captions, ctx),
    edit_captions: OPERATIONS.edit_captions.toDraft(settings.edit_captions, ctx),
    check_caption_rules: OPERATIONS.check_caption_rules.toDraft({}, ctx),
    verify_captions: OPERATIONS.verify_captions.toDraft(settings.verify_captions, ctx),
    find_duplicates: OPERATIONS.find_duplicates.toDraft(settings.find_duplicates, ctx),
    check_quality: OPERATIONS.check_quality.toDraft(settings.check_quality, ctx),
    auto_adjust: OPERATIONS.auto_adjust.toDraft({}, ctx),
    resize: OPERATIONS.resize.toDraft(settings.resize, ctx),
    trim_video: OPERATIONS.trim_video.toDraft(settings.trim_video, ctx),
    split_video: OPERATIONS.split_video.toDraft(settings.split_video, ctx),
    watermark: OPERATIONS.watermark.toDraft(settings.watermark, ctx),
    batch_rename: OPERATIONS.batch_rename.toDraft(settings.batch_rename, ctx),
    strip_metadata: OPERATIONS.strip_metadata.toDraft({}, ctx),
    backup_captions: OPERATIONS.backup_captions.toDraft(settings.backup_captions, ctx),
    restore_captions: OPERATIONS.restore_captions.toDraft({}, ctx),
    comfy_run: OPERATIONS.comfy_run.toDraft(settings.comfy_run, ctx),
    comfy_showcase: OPERATIONS.comfy_showcase.toDraft(settings.comfy_showcase, ctx),
  };

  if (override?.initialSettings && typeof override.initialSettings === "object") {
    const patch = override.initialSettings as Record<string, unknown>;
    if (override.jobType === "comfy_run") {
      drafts.comfy_run =
        "by_preset" in patch
          ? comfyDraftFromSaved(
              patch as unknown as AutomationSettings["comfy_run"],
              undefined,
              folderItems,
            )
          : OPERATIONS.comfy_run.fromRun(patch, ctx);
    } else {
      const id = override.jobType;
      const op = OPERATIONS[id] as OperationUi<typeof id>;
      const merged = { ...drafts[id], ...patch } as OperationRunSource<typeof id>;
      (drafts as Record<OperationId, unknown>)[id] = op.fromRun(merged, ctx);
    }
  }

  return drafts;
}

/**
 * Whether `drafts[id]` breaks wire-schema numeric/length bounds that `/plan` rejects with 422.
 * Text/empty-field errors still go to `/plan` so the strip, legend, and file count stay live.
 */
export function blocksServerPlan<Id extends OperationId>(id: Id, drafts: OperationDrafts): boolean {
  switch (id) {
    case "trim_video":
      return (
        !drafts.trim_video.reset_trim &&
        OPERATIONS.trim_video.problem(drafts.trim_video, {}) !== null
      );
    case "batch_rename": {
      const start = drafts.batch_rename.start_number;
      return !Number.isInteger(start) || start < 0;
    }
    case "check_quality":
      return OPERATIONS.check_quality.problem(drafts.check_quality, {}) !== null;
    case "resize":
      return !drafts.resize.reset_size && OPERATIONS.resize.problem(drafts.resize, {}) !== null;
    case "split_video":
      return OPERATIONS.split_video.problem(drafts.split_video, {}) !== null;
    case "comfy_run": {
      const draft = drafts.comfy_run;
      return (
        !Number.isInteger(draft.count) ||
        draft.count < 1 ||
        draft.count > MAX_COMFY_GENERATE_COUNT ||
        draft.name_prefix.trim().length > MAX_COMFY_GENERATE_PREFIX_LENGTH
      );
    }
    case "comfy_showcase": {
      const draft = drafts.comfy_showcase;
      return (
        draft.name_prefix.trim().length > MAX_COMFY_GENERATE_PREFIX_LENGTH ||
        draft.subject_loras.length > MAX_SHOWCASE_SUBJECT_LORAS ||
        draft.items.length > MAX_SHOWCASE_ITEMS
      );
    }
    default:
      return false;
  }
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
    case "find_duplicates":
      return OPERATIONS.find_duplicates.summary(step.settings, context);
    case "check_quality":
      return OPERATIONS.check_quality.summary(step.settings, context);
    case "auto_adjust":
      return OPERATIONS.auto_adjust.summary(step.settings, context);
    case "resize":
      return OPERATIONS.resize.summary(step.settings, context);
    case "trim_video":
      return OPERATIONS.trim_video.summary(step.settings, context);
    case "split_video":
      return OPERATIONS.split_video.summary(step.settings, context);
    case "watermark":
      return OPERATIONS.watermark.summary(step.settings, context);
    case "batch_rename":
      return OPERATIONS.batch_rename.summary(step.settings, context);
    case "strip_metadata":
      return OPERATIONS.strip_metadata.summary(step.settings, context);
    case "backup_captions":
      return OPERATIONS.backup_captions.summary(step.settings, context);
    case "restore_captions":
      return OPERATIONS.restore_captions.summary(step.settings, context);
    case "comfy_run":
      return OPERATIONS.comfy_run.summary(step.settings, context);
  }
}
