import type { ComponentType } from "react";
import type { InstructionKind } from "@/entities/caption/folderInstructions";
import type { ShowcaseLoras } from "@/entities/comfy/useShowcaseLoras";
import { OPERATION_DEFINITIONS } from "@/entities/operation/definitions/registry";
import type { JobGroup } from "@/entities/operation/jobMeta";
import type { EmbeddedGenerateWorkflow } from "@/entities/operation/types";
import type { VisionLlmInfo } from "@/entities/service/visionLlm";
import type { JobOutcomePlan } from "@/features/operations/operationPlan";
import type { AppIcon } from "@/shared/icons";
import type {
  CaptionBackupSummaryResponse,
  ComfyPresetSummary,
  ComfyRunMode,
  GalleryItem,
  OperationId,
  OperationSettings,
  RememberedSettings,
  StepSettings,
  Thinking,
  WatermarkImageInfo,
} from "@/shared/types";

export type OperationGroup = JobGroup;

export interface PickedWatermarkPng {
  file: File;
  url: string;
  width: number;
  height: number;
}

export interface ComfyRunSheetDraft {
  preset: string;
  mode: ComfyRunMode | null;
  prompt_text: string;
  seed: string;
  inputs: Record<string, string>;
  overwrite_candidates: boolean;
  start_path: string | null;
  /** Chosen files by reference name, also ones another preset names. */
  references: Record<string, string>;
  count: number;
  name_prefix: string;
  caption_from_prompt: boolean;
}

/**
 * Operations whose in-form draft shape differs from their wire `OperationSettings`.
 * Any operation not listed here defaults its draft directly to `OperationSettings[Id]`.
 */
export interface OperationDraftOverrides {
  comfy_run: ComfyRunSheetDraft;
}

export type OperationDrafts = {
  [Id in OperationId]: Id extends keyof OperationDraftOverrides
    ? OperationDraftOverrides[Id]
    : OperationSettings[Id];
};

export type OperationDraft<Id extends OperationId> = OperationDrafts[Id];

/** Settings sources accepted by `fromRun`: a past run, a workflow step, or a partial override. */
export type OperationRunSource<Id extends OperationId> =
  | OperationSettings[Id]
  | StepSettings[Id]
  | Partial<OperationSettings[Id]>;

export interface SummaryContext {
  thinkingChoices: readonly Thinking[];
}

export interface DraftContext {
  /** Remembered folder settings so reset flags and preset switches preserve earlier values. */
  saved?: Partial<RememberedSettings>;
  thinkingChoices?: readonly Thinking[];
  folderItems?: readonly GalleryItem[];
  comfyPreset?: ComfyPresetSummary | null;
  comfyEmbedded?: EmbeddedGenerateWorkflow;
  comfyGenerating?: boolean;
  comfyPresetMissing?: boolean;
  showcasePreset?: ComfyPresetSummary | null;
  watermarkImageReady?: boolean;
  editingStep?: boolean;
}

export interface OperationFormContext {
  folderPath: string;
  folderItems: readonly GalleryItem[];
  /** Items currently in the active sheet scope (selected, in view, or whole folder). */
  scopedItems?: readonly GalleryItem[];
  /** Explicit scoped media paths, or `undefined` when operating on the whole folder. */
  paths: string[] | undefined;
  scopeItemCount: number;
  /** Remembered folder settings, e.g. for per-preset switching inside forms. */
  saved?: Partial<RememberedSettings>;
  visionInfo: VisionLlmInfo | null;
  visionReady: boolean;
  visionUnreachable: boolean;
  syspromptReady: boolean;
  syspromptPath?: string | null;
  rulesReady: boolean;
  rulesText?: string | null;
  rulesPath?: string | null;
  hasCaptionBackup: boolean;
  backupSummary?: CaptionBackupSummaryResponse;
  /** Differing backed-up captions in scope from the server plan; undefined while pending. */
  restoreDiffCount?: number;
  /** Opens the wide master-detail caption backup comparison dialog. */
  onCompareCaptionBackup?: () => void;
  replacePreviewError?: string | null;
  watermarkStoredImage?: WatermarkImageInfo;
  pickedPng: PickedWatermarkPng | null;
  onPickPng: (file: File) => void;
  onClearPickedPng: () => void;
  comfyPresets: readonly ComfyPresetSummary[];
  selectedComfyPreset: ComfyPresetSummary | null;
  comfyPresetMissing: boolean;
  embedded?: EmbeddedGenerateWorkflow;
  showcaseLoras: ShowcaseLoras;
  editingStep?: boolean;
  onOpenInstructions?: (kind: InstructionKind) => void;
}

export interface OperationFormProps<Id extends OperationId> {
  value: OperationDraft<Id>;
  onChange: (patch: Partial<OperationDraft<Id>>) => void;
  disabled?: boolean;
  context: OperationFormContext;
}

export interface OperationSampleProps<Id extends OperationId> {
  value: OperationDraft<Id>;
  activeItems: readonly GalleryItem[];
  context: OperationFormContext;
  plan: JobOutcomePlan;
  disabled?: boolean;
}

export interface OperationUi<Id extends OperationId> {
  id: Id;
  icon: AppIcon;
  group: OperationGroup;
  description: string;
  Form: ComponentType<OperationFormProps<Id>>;
  toDraft(saved: RememberedSettings[Id], context: DraftContext): OperationDraft<Id>;
  /** Rehydrates a draft from a past run, workflow step, or partial override. */
  fromRun(settings: OperationRunSource<Id>, context: DraftContext): OperationDraft<Id>;
  /** Form-only validation (ranges, empty fields, step rules); needs no folder or service. */
  problem(draft: OperationDraft<Id>, context: DraftContext): string | null;
  toSettings(draft: OperationDraft<Id>, context: DraftContext): OperationSettings[Id];
  toStep?(draft: OperationDraft<Id>, context: DraftContext): StepSettings[Id];
  /**
   * Whether `draft` breaks wire-schema numeric/length bounds that `/plan` rejects with 422.
   * Text/empty-field errors still go to `/plan` so the strip, legend, and file count stay live.
   */
  blocksPlan?(draft: OperationDraft<Id>): boolean;
  /** Optional right-column sample view shown beside the outcome strip; returns `null` when empty. */
  Sample?: ComponentType<OperationSampleProps<Id>>;
}

export type OperationRegistry = {
  readonly [Id in OperationId]: OperationUi<Id>;
};

export function defineOperation<Id extends OperationId>(
  definition: Omit<OperationUi<Id>, "icon" | "group">,
): OperationUi<Id> {
  const meta = OPERATION_DEFINITIONS[definition.id];
  return {
    ...definition,
    icon: meta.icon,
    group: meta.group,
  };
}
