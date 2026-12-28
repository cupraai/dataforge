import {
  emptyAutomationSettings,
  type AutomationSettings,
} from "@/entities/operation/automationPreferences";
import {
  OPERATION_DEFINITIONS,
  OPERATION_IDS,
  operationStepSummary,
} from "@/entities/operation/definitions/registry";
import type {
  DraftContext,
  OperationDrafts,
  OperationRegistry,
  OperationRunSource,
  OperationUi,
  SummaryContext,
} from "@/features/operations/defineOperation";
import { autoAdjustOperation } from "@/features/operations/forms/AutoAdjustForm";
import { autoCaptionOperation } from "@/features/operations/forms/AutoCaptionForm";
import { backupCaptionsOperation } from "@/features/operations/forms/BackupCaptionsForm";
import { batchRenameOperation } from "@/features/operations/forms/BatchRenameForm";
import { checkCaptionRulesOperation } from "@/features/operations/forms/CheckCaptionRulesForm";
import { checkQualityOperation } from "@/features/operations/forms/CheckQualityForm";
import { comfyRunOperation } from "@/features/operations/forms/ComfyRunForm";
import { comfyDraftFromSaved } from "@/features/operations/forms/comfyRunHelpers";
import { comfyShowcaseOperation } from "@/features/operations/forms/ComfyShowcaseForm";
import { editCaptionsOperation } from "@/features/operations/forms/EditCaptionsForm";
import { findDuplicatesOperation } from "@/features/operations/forms/FindDuplicatesForm";
import { replaceCaptionsOperation } from "@/features/operations/forms/ReplaceCaptionsForm";
import { resizeOperation } from "@/features/operations/forms/ResizeForm";
import { restoreCaptionsOperation } from "@/features/operations/forms/RestoreCaptionsForm";
import { setCaptionsOperation } from "@/features/operations/forms/SetCaptionsForm";
import { splitVideoOperation } from "@/features/operations/forms/SplitVideoForm";
import { stripMetadataOperation } from "@/features/operations/forms/StripMetadataForm";
import { trimVideoOperation } from "@/features/operations/forms/TrimVideoForm";
import { verifyCaptionsOperation } from "@/features/operations/forms/VerifyCaptionsForm";
import { watermarkOperation } from "@/features/operations/forms/WatermarkForm";
import type {
  GalleryItem,
  JobType,
  OperationId,
  OperationSettings,
  RememberedSettings,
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

export function operationNeeds(id: OperationId): ServiceNeed | undefined {
  return OPERATION_DEFINITIONS[id].needs;
}

export function operationUndoKind(id: OperationId): UndoKind {
  return OPERATION_DEFINITIONS[id].undoKind;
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
  const settingsRecord: Record<string, unknown> = { ...defaults, ...rawSettings };
  const defaultsRecord = defaults as unknown as Record<string, unknown>;
  const rawRecord = rawSettings as unknown as Record<string, unknown>;

  for (const id of OPERATION_IDS) {
    const def = defaultsRecord[id];
    const raw = rawRecord[id];
    if (def && typeof def === "object") {
      settingsRecord[id] = {
        ...def,
        ...(raw && typeof raw === "object" ? raw : {}),
      };
    }
  }

  const settings = settingsRecord as unknown as AutomationSettings;
  const ctx: DraftContext = { saved: settings, folderItems };
  const draftsRecord: Record<string, unknown> = {};

  for (const id of OPERATION_IDS) {
    const op = OPERATIONS[id] as OperationUi<typeof id>;
    const saved = (settingsRecord[id] ?? {}) as RememberedSettings[typeof id];
    draftsRecord[id] = op.toDraft(saved, ctx);
  }

  const drafts = draftsRecord as unknown as OperationDrafts;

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
      draftsRecord[id] = op.fromRun(merged, ctx);
    }
  }

  return drafts;
}

/**
 * Whether `drafts[id]` breaks wire-schema numeric/length bounds that `/plan` rejects with 422.
 * Text/empty-field errors still go to `/plan` so the strip, legend, and file count stay live.
 */
export function blocksServerPlan<Id extends OperationId>(id: Id, drafts: OperationDrafts): boolean {
  const op = OPERATIONS[id] as OperationUi<Id>;
  return Boolean(op.blocksPlan?.(drafts[id]));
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
  return operationStepSummary(step, context.thinkingChoices);
}
