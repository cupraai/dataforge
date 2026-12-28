import { normalizeFolderPath } from "@/shared/lib/folderPath";
import type {
  AutomationSettingsResponse,
  JobType,
  OperationId,
  Thinking,
  WorkflowStep,
} from "@/shared/types";
import { autoAdjustDefinition } from "./autoAdjust";
import { autoCaptionDefinition } from "./autoCaption";
import { backupCaptionsDefinition } from "./backupCaptions";
import { batchRenameDefinition } from "./batchRename";
import { checkCaptionRulesDefinition } from "./checkCaptionRules";
import { checkQualityDefinition } from "./checkQuality";
import { comfyRunDefinition } from "./comfyRun";
import { comfyShowcaseDefinition } from "./comfyShowcase";
import { editCaptionsDefinition } from "./editCaptions";
import { findDuplicatesDefinition } from "./findDuplicates";
import { replaceCaptionsDefinition } from "./replaceCaptions";
import { resizeDefinition } from "./resize";
import { restoreCaptionsDefinition } from "./restoreCaptions";
import { setCaptionsDefinition } from "./setCaptions";
import { splitVideoDefinition } from "./splitVideo";
import { stripMetadataDefinition } from "./stripMetadata";
import { studioRenderDefinition } from "./studioRender";
import { trimVideoDefinition } from "./trimVideo";
import { NO_STEP_SETTINGS, type JobDefinition, type OperationDefinition } from "./types";
import { verifyCaptionsDefinition } from "./verifyCaptions";
import { watermarkDefinition } from "./watermark";

// Entry order is menu order: Tools, Quick actions, and the jobs filter all follow this order.
export const OPERATION_DEFINITIONS = {
  auto_caption: autoCaptionDefinition,
  set_captions: setCaptionsDefinition,
  replace_captions: replaceCaptionsDefinition,
  edit_captions: editCaptionsDefinition,
  check_caption_rules: checkCaptionRulesDefinition,
  verify_captions: verifyCaptionsDefinition,
  find_duplicates: findDuplicatesDefinition,
  check_quality: checkQualityDefinition,
  auto_adjust: autoAdjustDefinition,
  resize: resizeDefinition,
  trim_video: trimVideoDefinition,
  split_video: splitVideoDefinition,
  watermark: watermarkDefinition,
  batch_rename: batchRenameDefinition,
  strip_metadata: stripMetadataDefinition,
  backup_captions: backupCaptionsDefinition,
  restore_captions: restoreCaptionsDefinition,
  comfy_run: comfyRunDefinition,
  comfy_showcase: comfyShowcaseDefinition,
} satisfies { [Id in OperationId]: OperationDefinition<Id> };

export const OPERATION_IDS = Object.keys(OPERATION_DEFINITIONS) as OperationId[];

/** Every job Activity can show: the operations, and those a workspace starts itself. */
export const JOB_DEFINITIONS: Record<JobType, JobDefinition> = {
  ...OPERATION_DEFINITIONS,
  studio_render: studioRenderDefinition,
};

/**
 * One line saying what a step will do with its settings, for step cards and the run dialog.
 * Given the loaded model's thinking choices, it names the one the step gets from them.
 */
export function operationStepSummary(
  step: WorkflowStep,
  thinkingChoices: readonly Thinking[] = [],
): string {
  const def = OPERATION_DEFINITIONS[step.job_type] as {
    stepSummary?: (settings: WorkflowStep["settings"], choices: readonly Thinking[]) => string;
  };
  return def.stepSummary ? def.stepSummary(step.settings, thinkingChoices) : NO_STEP_SETTINGS;
}

/** Builds default remembered folder settings directly from each operation definition. */
export function defaultRememberedSettings(folderPath: string): AutomationSettingsResponse {
  const result: Record<string, unknown> = {
    folder_path: normalizeFolderPath(folderPath),
  };
  for (const id of OPERATION_IDS) {
    const def = OPERATION_DEFINITIONS[id] as { defaultRemembered?: unknown };
    if (def.defaultRemembered !== undefined) {
      result[id] = structuredClone(def.defaultRemembered);
    }
  }
  return result as unknown as AutomationSettingsResponse;
}
