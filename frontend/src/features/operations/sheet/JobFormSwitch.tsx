import {
  CheckQualityForm,
  FindDuplicatesForm,
  StripMetadataForm,
} from "@/features/operations/sheet/JobFormsGroupA";
import {
  AutoAdjustForm,
  ComfyRunForm,
  ComfyShowcaseForm,
  ResizeForm,
  SplitVideoForm,
  WatermarkForm,
} from "@/features/operations/sheet/JobFormsGroupB";
import type { ShowcaseLoras } from "@/entities/comfy/useShowcaseLoras";
import type { OperationDrafts, PickedWatermarkPng } from "@/features/operations/defineOperation";
import type { LegacyOperationId } from "@/features/operations/jobSheetRegistry";
import type { EmbeddedGenerateWorkflow } from "@/entities/operation/types";
import type { ComfyPresetSummary, GalleryItem, WatermarkImageInfo } from "@/shared/types";

export interface JobFormSwitchProps {
  jobType: LegacyOperationId;
  drafts: OperationDrafts;
  onPatchDraft: <K extends LegacyOperationId>(
    jobType: K,
    patch: Partial<OperationDrafts[K]>,
  ) => void;
  folderItems: readonly GalleryItem[];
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
}

/** Renders the remaining legacy job forms until Part 2 ports them to `forms/`. */
export function JobFormSwitch({
  jobType,
  drafts,
  onPatchDraft,
  folderItems,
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
}: JobFormSwitchProps) {
  switch (jobType) {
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
    case "strip_metadata":
      return <StripMetadataForm />;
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
