import type { WorkflowOverlaysState } from "@/features/operations/workflows/useWorkflowHost";
import type { JobSheetProps } from "@/features/operations/sheet/JobSheet";
import type { ConfirmableJobType } from "@/entities/operation/jobMeta";
import type { SelectionActionOverlaysProps } from "@/features/files/SelectionActionOverlays";
import type { SidecarSweepDialogProps } from "@/features/review/SidecarSweepDialog";
import type { DeleteFolderOverlayState } from "@/features/files/useDeleteFolderDialog";
import type { RenameFolderOverlayState } from "@/features/files/useRenameFolderDialog";
import type { SettleAllCandidatesDialogProps } from "@/features/review/SettleAllCandidatesDialog";
import type { QuickActionOverlayState } from "@/features/command-palette/useQuickActionHost";
import type { DialogScopeInfo } from "@/shared/ui/DialogScope";
import type { ComponentProps } from "react";
import type { CreateFolderDialog } from "@/features/files/CreateFolderDialog";
import type { FileImportOverwriteDialog } from "@/features/files/FileImportOverwriteDialog";
import type { useOpenState } from "@/shared/hooks/useOpenState";
import type { SettingsDialogState } from "@/features/settings/useSettingsDialogState";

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
