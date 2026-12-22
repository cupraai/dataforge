import type { VisionLlmInfo } from "@/features/automation/api/visionLlm";
import {
  AutoCaptionForm,
  BackupCaptionsForm,
  BatchRenameForm,
  CheckCaptionRulesForm,
  EditCaptionsForm,
  FindDuplicatesForm,
  CheckQualityForm,
  ReplaceCaptionsForm,
  RestoreCaptionsForm,
  SetCaptionsForm,
  StripMetadataForm,
  VerifyCaptionsForm,
} from "@/features/automation/components/jobSheet/JobFormsGroupA";
import {
  AutoAdjustForm,
  ComfyRunForm,
  ComfyShowcaseForm,
  ResizeForm,
  SplitVideoForm,
  TrimVideoForm,
  WatermarkForm,
  type PickedWatermarkPng,
} from "@/features/automation/components/jobSheet/JobFormsGroupB";
import type { ShowcaseLoras } from "@/features/automation/hooks/useShowcaseLoras";
import type { JobDraftMap } from "@/features/automation/lib/jobSheetRegistry";
import type { EmbeddedGenerateWorkflow } from "@/features/automation/types";
import type { InstructionKind } from "@/shared/api/folderInstructions";
import type {
  ComfyPresetSummary,
  GalleryItem,
  JobType,
  RestoreCaptionsPreviewResponse,
  WatermarkImageInfo,
} from "@/shared/types";

export interface JobFormSwitchProps {
  jobType: JobType;
  drafts: JobDraftMap;
  onPatchDraft: <K extends JobType>(jobType: K, patch: Partial<JobDraftMap[K]>) => void;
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
  backupPreview: RestoreCaptionsPreviewResponse | undefined;
  replacePreviewError?: string | null;
  watermarkStoredImage: WatermarkImageInfo | undefined;
  pickedPng: PickedWatermarkPng | null;
  onPickPng: (file: File) => void;
  onClearPickedPng: () => void;
  comfyPresets: readonly ComfyPresetSummary[];
  selectedComfyPreset: ComfyPresetSummary | null;
  comfyPresetMissing: boolean;
  embedded?: EmbeddedGenerateWorkflow;
  showcaseLoras: ShowcaseLoras;
  editingStep?: boolean;
  disabled?: boolean;
  onOpenInstructions?: (kind: InstructionKind) => void;
}

/** Renders the active job's form; shared identically by `JobSheet` and `WorkflowEditorDialog`. */
export function JobFormSwitch({
  jobType,
  drafts,
  onPatchDraft,
  folderPath,
  folderItems,
  scopeItemCount,
  visionInfo,
  visionReady,
  syspromptReady,
  syspromptPath,
  rulesReady,
  rulesText,
  rulesPath,
  hasCaptionBackup,
  backupPreview,
  replacePreviewError,
  watermarkStoredImage,
  pickedPng,
  onPickPng,
  onClearPickedPng,
  comfyPresets,
  selectedComfyPreset,
  comfyPresetMissing,
  embedded,
  showcaseLoras,
  editingStep = false,
  disabled = false,
  onOpenInstructions,
}: JobFormSwitchProps) {
  switch (jobType) {
    case "auto_caption":
      return (
        <AutoCaptionForm
          value={drafts.auto_caption}
          onChange={(patch) => onPatchDraft("auto_caption", patch)}
          visionInfo={visionInfo}
          visionReady={visionReady}
          syspromptReady={syspromptReady}
          syspromptPath={syspromptPath}
          editingStep={editingStep}
          disabled={disabled}
          onOpenInstructions={onOpenInstructions}
        />
      );
    case "set_captions":
      return (
        <SetCaptionsForm
          value={drafts.set_captions}
          onChange={(patch) => onPatchDraft("set_captions", patch)}
          disabled={disabled}
        />
      );
    case "replace_captions":
      return (
        <ReplaceCaptionsForm
          value={drafts.replace_captions}
          onChange={(patch) => onPatchDraft("replace_captions", patch)}
          previewError={replacePreviewError}
          disabled={disabled}
        />
      );
    case "edit_captions":
      return (
        <EditCaptionsForm
          value={drafts.edit_captions}
          onChange={(patch) => onPatchDraft("edit_captions", patch)}
          folderPath={folderPath}
          visionInfo={visionInfo}
          visionReady={visionReady}
          editingStep={editingStep}
          disabled={disabled}
        />
      );
    case "check_caption_rules":
      return (
        <CheckCaptionRulesForm
          rulesReady={rulesReady}
          rulesText={rulesText}
          rulesPath={rulesPath}
          editingStep={editingStep}
          onOpenInstructions={onOpenInstructions}
        />
      );
    case "verify_captions":
      return (
        <VerifyCaptionsForm
          value={drafts.verify_captions}
          onChange={(patch) => onPatchDraft("verify_captions", patch)}
          folderPath={folderPath}
          visionInfo={visionInfo}
          visionReady={visionReady}
          editingStep={editingStep}
          disabled={disabled}
        />
      );
    case "find_duplicates":
      return (
        <FindDuplicatesForm
          value={drafts.find_duplicates}
          onChange={(patch) => onPatchDraft("find_duplicates", patch)}
          disabled={disabled}
        />
      );
    case "check_quality":
      return (
        <CheckQualityForm
          value={drafts.check_quality}
          onChange={(patch) => onPatchDraft("check_quality", patch)}
          disabled={disabled}
        />
      );
    case "auto_adjust":
      return (
        <AutoAdjustForm
          value={drafts.auto_adjust}
          onChange={(patch) => onPatchDraft("auto_adjust", patch)}
          disabled={disabled}
        />
      );
    case "resize":
      return (
        <ResizeForm
          value={drafts.resize}
          onChange={(patch) => onPatchDraft("resize", patch)}
          disabled={disabled}
        />
      );
    case "trim_video":
      return (
        <TrimVideoForm
          value={drafts.trim_video}
          onChange={(patch) => onPatchDraft("trim_video", patch)}
          disabled={disabled}
        />
      );
    case "split_video":
      return (
        <SplitVideoForm
          value={drafts.split_video}
          onChange={(patch) => onPatchDraft("split_video", patch)}
          disabled={disabled}
        />
      );
    case "watermark":
      return (
        <WatermarkForm
          value={drafts.watermark}
          onChange={(patch) => onPatchDraft("watermark", patch)}
          storedImage={watermarkStoredImage}
          pickedPng={pickedPng}
          onPickPng={onPickPng}
          onClearPickedPng={onClearPickedPng}
          disabled={disabled}
        />
      );
    case "batch_rename":
      return (
        <BatchRenameForm
          value={drafts.batch_rename}
          onChange={(patch) => onPatchDraft("batch_rename", patch)}
          itemCount={scopeItemCount}
          disabled={disabled}
        />
      );
    case "strip_metadata":
      return <StripMetadataForm />;
    case "backup_captions":
      return (
        <BackupCaptionsForm
          hasCaptionBackup={hasCaptionBackup}
          backupPreview={backupPreview}
          editingStep={editingStep}
        />
      );
    case "restore_captions":
      return (
        <RestoreCaptionsForm
          hasCaptionBackup={hasCaptionBackup}
          preview={backupPreview}
          editingStep={editingStep}
        />
      );
    case "comfy_run":
      return (
        <ComfyRunForm
          value={drafts.comfy_run}
          onChange={(patch) => onPatchDraft("comfy_run", patch)}
          presets={comfyPresets}
          selectedPreset={selectedComfyPreset}
          presetMissing={comfyPresetMissing}
          embedded={embedded}
          editOnly={editingStep}
          folderItems={folderItems}
          disabled={disabled}
        />
      );
    case "comfy_showcase":
      return (
        <ComfyShowcaseForm
          value={drafts.comfy_showcase}
          onChange={(patch) => onPatchDraft("comfy_showcase", patch)}
          presets={comfyPresets}
          loras={showcaseLoras}
          folderItems={folderItems}
          disabled={disabled}
        />
      );
  }
}
