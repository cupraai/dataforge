import { lazy, Suspense } from "react";
import { CreateFolderDialog } from "@/features/folder/components/CreateFolderDialog";
import { FileImportOverwriteDialog } from "@/features/folder/components/FileImportOverwriteDialog";
import { QuickActionDialog } from "@/features/quickAction/components/QuickActionDialog";
import { FileRenameDialog } from "@/features/gallery/components/FileRenameDialog";
import { JOB_START_CONFIRM, jobTypeIconFor } from "@/features/jobs/lib/jobMeta";
import { SelectionActionOverlays } from "@/features/gallery/components/SelectionActionOverlays";
import { TrashNote } from "@/features/folder/components/TrashNote";
import { SidecarSweepDialog } from "@/features/gallery/components/SidecarSweepDialog";
import { SettleAllCandidatesDialog } from "@/features/gallery/components/SettleAllCandidatesDialog";
import { ConfirmDialog } from "@/shared/ui/ConfirmDialog";
import { RenameDialog } from "@/shared/ui/RenameDialog";
import type { AppOverlaysProps } from "./overlays";
import { trashName } from "@/shared/lib/platform";

const JobSheet = lazy(() =>
  import("@/features/automation/components/jobSheet/JobSheet").then((module) => ({
    default: module.JobSheet,
  })),
);
const WorkflowOverlays = lazy(() =>
  import("@/features/workflows/components/WorkflowOverlays").then((module) => ({
    default: module.WorkflowOverlays,
  })),
);
const SettingsDialog = lazy(() =>
  import("@/features/settings/components/SettingsDialog").then((module) => ({
    default: module.SettingsDialog,
  })),
);
const ShortcutsDialog = lazy(() =>
  import("@/features/shortcuts/components/ShortcutsDialog").then((module) => ({
    default: module.ShortcutsDialog,
  })),
);

export function AppOverlays({
  quickAction,
  selectionActions,
  renameFile,
  sidecarSweep,
  settleAllCandidates,
  jobStart,
  jobSheet,
  workflows,
  fileImport,
  createFolder,
  renameFolder,
  deleteFolder,
  settings,
  shortcuts,
}: AppOverlaysProps) {
  const hasOpenWorkflowOverlay = Boolean(workflows.run || workflows.editor);

  return (
    <>
      <SelectionActionOverlays {...selectionActions} />

      {renameFile && (
        <FileRenameDialog
          fileName={renameFile.fileName}
          busy={renameFile.busy}
          error={renameFile.error}
          onConfirm={(name) => {
            void renameFile.onConfirm(name);
          }}
          onCancel={renameFile.onCancel}
        />
      )}

      <SidecarSweepDialog {...sidecarSweep} folderPath={selectionActions.currentFolder} />

      <SettleAllCandidatesDialog
        {...settleAllCandidates}
        folderPath={selectionActions.currentFolder}
      />

      {quickAction.open && (
        <QuickActionDialog
          items={quickAction.items}
          recentItems={quickAction.recentItems}
          onClose={quickAction.close}
          onSearchGallery={quickAction.searchGallery}
          onNavigateFolder={quickAction.navigateFolder}
        />
      )}

      {jobStart.pending && (
        <ConfirmDialog
          title={JOB_START_CONFIRM[jobStart.pending].title}
          icon={jobTypeIconFor(jobStart.pending)}
          scope={jobStart.scope}
          description={JOB_START_CONFIRM[jobStart.pending].description()}
          confirmLabel={JOB_START_CONFIRM[jobStart.pending].confirmLabel}
          onConfirm={jobStart.onConfirm}
          onCancel={jobStart.onCancel}
        />
      )}

      {jobSheet && (
        <Suspense fallback={null}>
          <JobSheet {...jobSheet} onOpenSettingsPage={settings.showPage} />
        </Suspense>
      )}

      {hasOpenWorkflowOverlay && (
        <Suspense fallback={null}>
          <WorkflowOverlays state={workflows} />
        </Suspense>
      )}

      {fileImport && <FileImportOverwriteDialog {...fileImport} />}

      {createFolder && <CreateFolderDialog {...createFolder} />}

      {renameFolder && (
        <RenameDialog
          title="Rename folder"
          initialName={renameFolder.folderName}
          busy={renameFolder.busy}
          error={renameFolder.error}
          onConfirm={renameFolder.onConfirm}
          onCancel={renameFolder.onCancel}
        />
      )}

      {deleteFolder && (
        <ConfirmDialog
          title="Delete this folder?"
          description={
            <>
              <strong>{deleteFolder.folderLabel}</strong> is empty.{" "}
              <TrashNote folders={[selectionActions.currentFolder]}>
                It goes to the {trashName()}.
              </TrashNote>
            </>
          }
          confirmLabel={deleteFolder.busy ? "Deleting..." : "Delete"}
          confirmVariant="danger"
          busy={deleteFolder.busy}
          onConfirm={() => {
            void deleteFolder.onConfirm();
          }}
          onCancel={deleteFolder.onCancel}
        />
      )}

      {settings.open && (
        <Suspense fallback={null}>
          <SettingsDialog onClose={settings.close} initialPage={settings.target} />
        </Suspense>
      )}
      {shortcuts.open && (
        <Suspense fallback={null}>
          <ShortcutsDialog onClose={shortcuts.close} />
        </Suspense>
      )}
    </>
  );
}
