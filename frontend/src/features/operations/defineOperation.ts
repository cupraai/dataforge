import type { ComponentType } from "react";
import type { InstructionKind } from "@/entities/caption/folderInstructions";
import type { ShowcaseLoras } from "@/entities/comfy/useShowcaseLoras";
import type { JobGroup } from "@/entities/operation/jobMeta";
import type { EmbeddedGenerateWorkflow } from "@/entities/operation/types";
import type { VisionLlmInfo } from "@/entities/service/visionLlm";
import type { AppIcon } from "@/shared/icons";
import type {
  AutoAdjustRunSettings,
  AutoCaptionJobSettings,
  BatchRenameJobSettings,
  CheckQualityJobSettings,
  ComfyPresetSummary,
  ComfyRunMode,
  ComfyShowcaseJobSettings,
  EditCaptionsRunSettings,
  FindDuplicatesJobSettings,
  GalleryItem,
  OperationId,
  OperationSettings,
  RememberedSettings,
  ReplaceCaptionsRunSettings,
  ResizeRunSettings,
  RestoreCaptionsPreviewResponse,
  SetCaptionsRunSettings,
  SplitVideoJobSettings,
  StepSettings,
  Thinking,
  TrimVideoRunSettings,
  VerifyCaptionsJobSettings,
  WatermarkImageInfo,
  WatermarkJobSettings,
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
  count: number;
  name_prefix: string;
  caption_from_prompt: boolean;
}

export interface OperationDrafts {
  auto_caption: AutoCaptionJobSettings;
  set_captions: SetCaptionsRunSettings;
  replace_captions: ReplaceCaptionsRunSettings;
  edit_captions: EditCaptionsRunSettings;
  check_caption_rules: Record<string, never>;
  verify_captions: VerifyCaptionsJobSettings;
  find_duplicates: FindDuplicatesJobSettings;
  check_quality: CheckQualityJobSettings;
  auto_adjust: AutoAdjustRunSettings;
  resize: ResizeRunSettings;
  trim_video: TrimVideoRunSettings;
  split_video: SplitVideoJobSettings;
  watermark: WatermarkJobSettings;
  batch_rename: BatchRenameJobSettings;
  strip_metadata: Record<string, never>;
  backup_captions: Record<string, never>;
  restore_captions: Record<string, never>;
  comfy_run: ComfyRunSheetDraft;
  comfy_showcase: ComfyShowcaseJobSettings;
}

export interface SummaryContext {
  thinkingChoices: readonly Thinking[];
}

export interface DraftContext {
  /** Remembered folder settings so reset flags can preserve earlier parameters. */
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
  scopeItemCount: number;
  visionInfo: VisionLlmInfo | null;
  visionReady: boolean;
  syspromptReady: boolean;
  syspromptPath?: string | null;
  rulesReady: boolean;
  rulesText?: string | null;
  rulesPath?: string | null;
  hasCaptionBackup: boolean;
  backupPreview?: RestoreCaptionsPreviewResponse;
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
  value: OperationDrafts[Id];
  onChange: (patch: Partial<OperationDrafts[Id]>) => void;
  disabled?: boolean;
  context: OperationFormContext;
}

export interface OperationSampleProps<Id extends OperationId> {
  value: OperationDrafts[Id];
  activeItems: readonly GalleryItem[];
}

export interface OperationUi<Id extends OperationId> {
  id: Id;
  icon: AppIcon;
  group: OperationGroup;
  description: string;
  Form: ComponentType<OperationFormProps<Id>>;
  toDraft(saved: RememberedSettings[Id], context: DraftContext): OperationDrafts[Id];
  /** Rehydrates a draft from a past run's settings (Run again / Retry failed / workflow step). */
  fromRun(settings: OperationSettings[Id], context: DraftContext): OperationDrafts[Id];
  /** Form-only validation (ranges, empty fields, step rules); needs no folder or service. */
  problem(draft: OperationDrafts[Id], context: DraftContext): string | null;
  toSettings(draft: OperationDrafts[Id], context: DraftContext): OperationSettings[Id];
  toStep?(draft: OperationDrafts[Id], context: DraftContext): StepSettings[Id];
  /** One-line workflow step summary; reads the loaded model's thinking choices from `context`. */
  summary(settings: StepSettings[Id], context: SummaryContext): string;
  /** Optional right-column sample view shown beside the outcome strip. */
  Sample?: ComponentType<OperationSampleProps<Id>>;
  /** True once the operation's outcome plan comes from `POST /api/operations/{id}/plan`. */
  usesServerPlan?: boolean;
}

export type OperationRegistry = {
  readonly [Id in OperationId]: OperationUi<Id>;
};

export function defineOperation<Id extends OperationId>(
  definition: OperationUi<Id>,
): OperationUi<Id> {
  return definition;
}
