import type { WorkflowOverlaysState } from "@/features/workflows/hooks/useWorkflowHost";
import type { JobSheetProps } from "@/features/automation/components/jobSheet/JobSheet";
import type { ConfirmableJobType } from "@/features/jobs/lib/jobMeta";
import type { SelectionActionOverlaysProps } from "@/features/gallery/components/SelectionActionOverlays";
import type { SidecarSweepDialogProps } from "@/features/gallery/components/SidecarSweepDialog";
import type { DeleteFolderOverlayState } from "@/features/folder/hooks/useDeleteFolderDialog";
import type { RenameFolderOverlayState } from "@/features/folder/hooks/useRenameFolderDialog";
import type { SettleAllCandidatesDialogProps } from "@/features/gallery/components/SettleAllCandidatesDialog";
import type { QuickActionOverlayState } from "@/features/quickAction/hooks/useQuickActionHost";
import type { DialogScopeInfo } from "@/shared/ui/DialogScope";
import type { ComponentProps } from "react";
import type { CreateFolderDialog } from "@/features/folder/components/CreateFolderDialog";
import type { FileImportOverwriteDialog } from "@/features/folder/components/FileImportOverwriteDialog";
import type { useOpenState } from "@/shared/hooks/useOpenState";
import type { SettingsDialogState } from "@/features/settings/hooks/useSettingsDialogState";

type JobStartConfirmState = {
  pending: ConfirmableJobType | null;
  scope: DialogScopeInfo;
  onConfirm: () => void;
  onCancel: () => void;
};

type RenameFileOverlayState = {
  fileName: string;
  busy: boolean;
  error: string | null;
  onConfirm: (name: string) => Promise<void>;
  onCancel: () => void;
};

type OpenOverlayState = Pick<ReturnType<typeof useOpenState>, "open" | "close">;

export type AppOverlaysProps = {
  quickAction: QuickActionOverlayState;
  selectionActions: SelectionActionOverlaysProps;
  renameFile: RenameFileOverlayState | null;
  sidecarSweep: SidecarSweepDialogProps;
  settleAllCandidates: SettleAllCandidatesDialogProps;
  jobStart: JobStartConfirmState;
  jobSheet: JobSheetProps | null;
  workflows: WorkflowOverlaysState;
  fileImport: ComponentProps<typeof FileImportOverwriteDialog> | null;
  createFolder: ComponentProps<typeof CreateFolderDialog> | null;
  renameFolder: RenameFolderOverlayState | null;
  deleteFolder: DeleteFolderOverlayState | null;
  settings: SettingsDialogState;
  shortcuts: OpenOverlayState;
};
