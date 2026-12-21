import { lazy, Suspense, useState } from "react";
import { CreateFolderDialog } from "@/features/folder/components/CreateFolderDialog";
import { FileImportOverwriteDialog } from "@/features/folder/components/FileImportOverwriteDialog";
import { QuickActionDialog } from "@/features/quickAction/components/QuickActionDialog";
import { FileRenameDialog } from "@/features/gallery/components/FileRenameDialog";
import { useGallerySelectionContext } from "@/features/gallery/context/GallerySelectionContext";
import { useJobs } from "@/features/jobs/context/JobsContext";
import { JOB_START_CONFIRM, jobTypeIconFor } from "@/features/jobs/lib/jobMeta";
import type { CurrentJobActions } from "@/features/jobs/lib/jobFollowUps";
import { SelectionActionOverlays } from "@/features/gallery/components/SelectionActionOverlays";
import { SidecarSweepDialog } from "@/features/gallery/components/SidecarSweepDialog";
import { SettleAllCandidatesDialog } from "@/features/gallery/components/SettleAllCandidatesDialog";
import { ConfirmDialog } from "@/shared/ui/ConfirmDialog";
import { RenameDialog } from "@/shared/ui/RenameDialog";
import type { AppOverlaysProps } from "./overlays";
import { trashName } from "@/shared/lib/platform";

const AutomationDialogOverlays = lazy(() =>
  import("@/features/automation/components/AutomationDialogOverlays").then((module) => ({
    default: module.AutomationDialogOverlays,
  })),
);
const WorkflowOverlays = lazy(() =>
  import("@/features/workflows/components/WorkflowOverlays").then((module) => ({
    default: module.WorkflowOverlays,
  })),
);
const GalleryItemDialog = lazy(() =>
  import("@/features/gallery/components/GalleryItemDialog").then((module) => ({
    default: module.GalleryItemDialog,
  })),
);
const IssueResolverDialog = lazy(() =>
  import("@/features/gallery/components/IssueResolverDialog").then((module) => ({
    default: module.IssueResolverDialog,
  })),
);
const JobsDialog = lazy(() =>
  import("@/features/jobs/components/JobsDialog").then((module) => ({
    default: module.JobsDialog,
  })),
);
const DuplicateResolverDialog = lazy(() =>
  import("@/features/gallery/components/DuplicateResolverDialog").then((module) => ({
    default: module.DuplicateResolverDialog,
  })),
);
const QualityReviewDialog = lazy(() =>
  import("@/features/gallery/components/QualityReviewDialog").then((module) => ({
    default: module.QualityReviewDialog,
  })),
);
const CandidateReviewDialog = lazy(() =>
  import("@/features/gallery/components/CandidateReviewDialog").then((module) => ({
    default: module.CandidateReviewDialog,
  })),
);
const FolderInstructionsDialog = lazy(() =>
  import("@/features/gallery/components/FolderInstructionsDialog").then((module) => ({
    default: module.FolderInstructionsDialog,
  })),
);
const StatsDialog = lazy(() =>
  import("@/features/gallery/components/StatsDialog").then((module) => ({
    default: module.StatsDialog,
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

/** Loads JobsDialog on first drawer open and keeps it mounted so its slide-out exit plays. */
function JobsDrawerHost({
  currentFolder,
  onOpenFolder,
  currentActions,
}: {
  currentFolder?: string;
  onOpenFolder: (folderPath: string) => void;
  currentActions?: Partial<CurrentJobActions>;
}) {
  const { drawerOpen } = useJobs();
  const [mounted, setMounted] = useState(drawerOpen);
  if (drawerOpen && !mounted) {
    setMounted(true);
  }
  if (!mounted) return null;
  return (
    <Suspense fallback={null}>
      <JobsDialog
        currentFolder={currentFolder}
        onOpenFolder={onOpenFolder}
        currentActions={currentActions}
      />
    </Suspense>
  );
}

export function AppOverlays({
  currentJobActions,
  currentFolder,
  itemFolder = currentFolder,
  onOpenFolder,
  quickAction,
  selectionActions,
  renameFile,
  sidecarSweep,
  settleAllCandidates,
  onCaptionSaved,
  gallery,
  issueResolver,
  instructions,
  stats,
  duplicateResolver,
  qualityReview,
  candidateReview,
  jobStart,
  automation,
  workflows,
  fileImport,
  createFolder,
  renameFolder,
  deleteFolder,
  settings,
  shortcuts,
}: AppOverlaysProps) {
  const { selectedPaths, toggleSelectedPath } = useGallerySelectionContext();
  // Keep StatsDialog mounted once opened so its slide-out exit animation finishes.
  const [statsMounted, setStatsMounted] = useState(stats.open);
  if (stats.open && !statsMounted) {
    setStatsMounted(true);
  }
  const hasOpenAutomationDialog = Object.values(automation).some((dialog) => dialog.open);
  const hasOpenWorkflowOverlay = Boolean(workflows.run || workflows.editor);

  return (
    <>
      <JobsDrawerHost
        currentFolder={currentFolder}
        onOpenFolder={onOpenFolder}
        currentActions={currentJobActions}
      />

      {statsMounted && (
        <Suspense fallback={null}>
          <StatsDialog {...stats} />
        </Suspense>
      )}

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

      <SidecarSweepDialog {...sidecarSweep} />

      <SettleAllCandidatesDialog {...settleAllCandidates} />

      {quickAction.open && (
        <QuickActionDialog
          items={quickAction.items}
          recentItems={quickAction.recentItems}
          onClose={quickAction.close}
          onSearchGallery={quickAction.searchGallery}
          onNavigateFolder={quickAction.navigateFolder}
        />
      )}

      {issueResolver.open && issueResolver.items.length > 0 && (
        <Suspense fallback={null}>
          <IssueResolverDialog {...issueResolver} onCaptionSaved={onCaptionSaved} />
        </Suspense>
      )}

      {duplicateResolver.open && duplicateResolver.groups.length > 0 && (
        <Suspense fallback={null}>
          <DuplicateResolverDialog {...duplicateResolver} />
        </Suspense>
      )}

      {qualityReview.open && qualityReview.items.length > 0 && (
        <Suspense fallback={null}>
          <QualityReviewDialog {...qualityReview} />
        </Suspense>
      )}

      {candidateReview.open && candidateReview.entries.length > 0 && (
        <Suspense fallback={null}>
          <CandidateReviewDialog {...candidateReview} />
        </Suspense>
      )}

      {gallery.selectedPath && gallery.index >= 0 && (
        <Suspense fallback={null}>
          <GalleryItemDialog
            {...gallery}
            suspended={instructions.open || gallery.suspended}
            currentFolder={itemFolder}
            onCaptionSaved={onCaptionSaved}
            selected={selectedPaths.has(gallery.selectedPath)}
            onToggleSelect={toggleSelectedPath}
          />
        </Suspense>
      )}

      {instructions.open && instructions.folderPath && (
        <Suspense fallback={null}>
          <FolderInstructionsDialog
            key={instructions.folderPath}
            folderPath={instructions.folderPath}
            initialTab={instructions.tab}
            onClose={instructions.onClose}
            onSaved={instructions.onSaved}
          />
        </Suspense>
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

      {hasOpenAutomationDialog && (
        <Suspense fallback={null}>
          <AutomationDialogOverlays dialogs={automation} />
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
          description={
            <>
              Give the empty folder <strong>{renameFolder.folderName}</strong> another name.
            </>
          }
          fieldLabel="Folder name"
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
              <strong>{deleteFolder.folderLabel}</strong> is empty. It goes to the {trashName()}.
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
