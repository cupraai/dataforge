import { createElement, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { BulkScopeKind } from "@/shared/lib/bulkScope";
import type {
  AutomationActions,
  GalleryItemOpenOutcome,
} from "@/entities/operation/automationActions";
import {
  loadAutomationSettings,
  type AutomationSettings,
} from "@/entities/operation/automationPreferences";
import { jobEligibleItems } from "@/entities/asset/model/itemKind";
import type { JobSheetProps } from "@/features/operations/sheet/JobSheet";
import type { EmbeddedGenerateWorkflow } from "@/entities/operation/types";
import type { ReviewScope } from "@/entities/folder/reviewScope";
import type { useFolderAutomation } from "@/features/operations/useFolderAutomation";
import { useJobStartConfirmation } from "@/features/operations/useJobStartConfirmation";
import { useWorkflowHost } from "@/features/operations/workflows/useWorkflowHost";
import {
  JOB_START_CONFIRM,
  jobStartBlock,
  jobTypeIconFor,
  type ConfirmableJobType,
  type JobStartContext,
} from "@/entities/operation/jobMeta";
import { isActiveJobStatus, jobTypeLabel } from "@/entities/operation/jobs";
import { estimateSeconds, type JobEstimator } from "@/entities/operation/jobEstimate";
import type { SettingsPageTarget } from "@/entities/preferences/settingsPage";
import { quickActionRunJobId } from "@/shared/commands/commandIds";
import { touchRecentAction } from "@/entities/preferences/quickActionHistory";
import { formatApiError } from "@/shared/api/http";
import type { OperationStartSettings } from "@/entities/operation/api/operations";
import { useChanged } from "@/shared/hooks/useChanged";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import { useNotify } from "@/shared/notifications/notifications";
import type { OverlayComponentProps } from "@/shared/overlays/overlayStore";
import { useOverlaySlot } from "@/shared/overlays/useOverlaySlot";
import type { Breadcrumb, GalleryItem, Job, OperationId } from "@/shared/types";
import { ConfirmDialog } from "@/shared/ui/ConfirmDialog";
import type { DialogScopeInfo } from "@/shared/ui/DialogScope";
import type { InstructionKind } from "@/entities/caption/folderInstructions";
import type { WorkspaceTransition } from "@/shared/hooks/useWorkspaceTransitions";

const LazyJobSheet = lazy(() =>
  import("@/features/operations/sheet/JobSheet").then((module) => ({
    default: module.JobSheet,
  })),
);

interface JobStartConfirmOverlayProps extends OverlayComponentProps {
  pending: ConfirmableJobType;
  scope: DialogScopeInfo;
  onConfirm: () => void;
  onCancel: () => void;
}

function JobStartConfirmOverlay({
  onClose: _onClose,
  pending,
  scope,
  onConfirm,
  onCancel,
}: JobStartConfirmOverlayProps) {
  return createElement(ConfirmDialog, {
    title: JOB_START_CONFIRM[pending].title,
    icon: jobTypeIconFor(pending),
    scope,
    description: JOB_START_CONFIRM[pending].description(),
    confirmLabel: JOB_START_CONFIRM[pending].confirmLabel,
    onConfirm,
    onCancel,
  });
}

type FolderAutomation = ReturnType<typeof useFolderAutomation>;

type UseAutomationHostOptions = {
  folder: string | undefined;
  breadcrumbs: Breadcrumb[];
  items: GalleryItem[];
  /** Filtered media currently shown in the gallery, for the Job sheet's scope switcher. */
  viewItems?: readonly GalleryItem[];
  /** Selected media currently shown in the gallery, for the Job sheet's scope switcher. */
  selectedItems?: readonly GalleryItem[];
  syspromptApplies: boolean;
  hasCaptionBackup: boolean;
  comfyEditPresetsAvailable: boolean;
  comfyRunPresetsAvailable: boolean;
  comfyShowcasePresetsAvailable: boolean;
  getJobPaths: () => string[] | undefined;
  getScopeKind?: () => BulkScopeKind;
  jobScopeKind?: BulkScopeKind;
  requestTransition?: WorkspaceTransition;
  automation: FolderAutomation;
  onEditSysprompt: () => void;
  /** Opens Folder instructions from the Job sheet when a job needs them. */
  onEditInstructions?: (kind: InstructionKind) => void;
  /** Opens Settings on a specific page from the Job sheet. */
  onOpenSettingsPage?: (target: SettingsPageTarget) => void;
  /** What the review counts cover. */
  reviewScope?: ReviewScope;
  issueCount: number;
  onResolveIssues?: () => void;
  duplicateGroupCount: number;
  onResolveDuplicates?: () => void;
  qualityCount: number;
  onReviewQuality?: () => void;
  candidateCount: number;
  onReviewCandidates?: () => void;
  onOpenItem?: (path: string) => GalleryItemOpenOutcome;
  onRetryFailed?: (job: Job, paths: string[]) => void;
  onRunAgain?: (job: Job) => void;
};

export function useAutomationHost({
  folder,
  breadcrumbs,
  items,
  viewItems,
  selectedItems,
  syspromptApplies,
  hasCaptionBackup,
  comfyEditPresetsAvailable,
  comfyRunPresetsAvailable,
  comfyShowcasePresetsAvailable,
  getJobPaths,
  getScopeKind,
  jobScopeKind,
  requestTransition,
  automation,
  onEditSysprompt,
  onEditInstructions,
  onOpenSettingsPage,
  reviewScope,
  issueCount,
  onResolveIssues,
  duplicateGroupCount,
  onResolveDuplicates,
  qualityCount,
  onReviewQuality,
  candidateCount,
  onReviewCandidates,
  onOpenItem,
  onRetryFailed,
  onRunAgain,
}: UseAutomationHostOptions) {
  const { startJob } = automation;
  // The sheet counts every file and shows audio as skipped; no job is ever given any.
  const eligibleCount = useMemo(() => jobEligibleItems(items).length, [items]);
  const jobStart = useJobStartConfirmation(folder, breadcrumbs, startJob, getJobPaths);

  // Explicit paths distinguish matching results from the training folder exception.
  const jobPaths = getJobPaths();
  const scopeKind = jobScopeKind ?? (jobPaths !== undefined ? "selected" : "folder");
  const jobItemCount = jobPaths?.length ?? eligibleCount;
  const liveScope = useMemo<DialogScopeInfo>(
    () => ({ itemCount: jobItemCount, folderLabel: jobStart.folderLabel, kind: scopeKind }),
    [jobItemCount, jobStart.folderLabel, scopeKind],
  );

  const queuedAfter = queuedAfterLabel(automation.folderJob, automation.queuedJobs);
  const { getJobs, folderJob, queuedJobs } = automation;
  const estimate = useCallback<JobEstimator>(
    (key, files, ahead = true) => {
      const before = ahead ? [...(folderJob ? [folderJob] : []), ...queuedJobs] : [];
      return estimateSeconds(getJobs(), key, files, before);
    },
    [folderJob, getJobs, queuedJobs],
  );

  const workflowHost = useWorkflowHost({
    folder,
    folderLabel: jobStart.folderLabel,
    liveScope,
    scopeKind,
    folderItems: items,
    folderItemCount: eligibleCount,
    getJobPaths,
    getScopeKind,
    queuedAfter,
    estimate,
    comfyEditPresetsAvailable,
    runWorkflow: automation.runWorkflow,
    startingWorkflow: automation.startingWorkflow,
  });

  const { folderLabel, pendingJobStart, confirmPendingJobStart, cancelPendingJobStart } = jobStart;

  const startContext = useMemo<JobStartContext>(
    () => ({
      hasFolder: Boolean(folder),
      starting: automation.startingJobType !== null,
      itemCount: jobItemCount,
      availability: {
        syspromptApplies,
        hasCaptionBackup,
        comfyRunPresetsAvailable,
        comfyShowcasePresetsAvailable,
      },
    }),
    [
      automation.startingJobType,
      comfyRunPresetsAvailable,
      comfyShowcasePresetsAvailable,
      folder,
      hasCaptionBackup,
      jobItemCount,
      syspromptApplies,
    ],
  );

  const queryClient = useQueryClient();
  const notify = useNotify();
  const folderRef = useLatestRef(folder);
  const sheetRevisionRef = useRef(0);
  const [sheetSession, setSheetSession] = useState<{
    initialJob: OperationId | null;
    pinnedPaths?: readonly string[];
    initialSettings?: unknown;
    embedded?: EmbeddedGenerateWorkflow;
    settings: AutomationSettings;
  } | null>(null);

  if (useChanged(folder)) {
    setSheetSession(null);
  }
  useEffect(() => {
    sheetRevisionRef.current += 1;
  }, [folder]);

  const closeJobSheet = useCallback(() => {
    sheetRevisionRef.current += 1;
    setSheetSession(null);
  }, []);

  const launchJobSheet = useCallback(
    (options: {
      initialJob: OperationId | null;
      pinnedPaths?: readonly string[];
      initialSettings?: unknown;
      embedded?: EmbeddedGenerateWorkflow;
    }) => {
      if (!folder) return;
      const revision = ++sheetRevisionRef.current;
      void (async () => {
        let loaded: AutomationSettings;
        try {
          loaded = await loadAutomationSettings(folder, queryClient);
        } catch (error) {
          if (folderRef.current !== folder || revision !== sheetRevisionRef.current) return;
          notify({
            variant: "danger",
            message: `Could not load the job settings: ${formatApiError(error)}`,
          });
          return;
        }
        if (folderRef.current !== folder || revision !== sheetRevisionRef.current) return;
        setSheetSession({ ...options, settings: loaded });
      })();
    },
    [folder, folderRef, notify, queryClient],
  );

  const openJobSheet = useCallback(
    (jobType?: OperationId) => {
      if (!folder || automation.startingJobType !== null) return;
      const open = () => {
        if (jobType) touchRecentAction(quickActionRunJobId(jobType));
        launchJobSheet({ initialJob: jobType ?? null });
      };
      if (requestTransition) void requestTransition(open);
      else open();
    },
    [automation.startingJobType, folder, launchJobSheet, requestTransition],
  );

  const requestStart = useCallback(
    (
      jobType: OperationId,
      explicitPaths?: string[],
      _explicitKind?: BulkScopeKind,
      // A finished job's own settings, opened instead of the folder's remembered ones.
      initialSettings?: unknown,
    ) => {
      // Every trigger already disables blocked jobs; re-checked so a stale flag cannot start one.
      const paths = explicitPaths ?? getJobPaths();
      const itemCount = paths?.length ?? eligibleCount;
      if (jobStartBlock(jobType, { ...startContext, itemCount }).blocked) return;
      const open = () => {
        touchRecentAction(quickActionRunJobId(jobType));
        launchJobSheet({
          initialJob: jobType,
          pinnedPaths: explicitPaths ? [...explicitPaths] : undefined,
          initialSettings,
        });
      };
      if (requestTransition) void requestTransition(open);
      else open();
    },
    [eligibleCount, getJobPaths, launchJobSheet, requestTransition, startContext],
  );

  /** Generate with a file's own workflow: no preset is needed, so only the folder can block it. */
  const openEmbeddedGenerate = useCallback(
    (embedded: EmbeddedGenerateWorkflow) => {
      const block = jobStartBlock("comfy_run", {
        ...startContext,
        availability: { ...startContext.availability, comfyRunPresetsAvailable: true },
      });
      if (block.blocked) return;
      launchJobSheet({ initialJob: "comfy_run", embedded });
    },
    [launchJobSheet, startContext],
  );

  const startJobFromSheet = useCallback(
    async (
      jobType: OperationId,
      body: OperationStartSettings,
      paths: string[] | undefined,
    ): Promise<boolean> => {
      if (!folder) return false;
      try {
        const job = await startJob(jobType, folder, body, paths);
        return Boolean(job);
      } catch {
        return false;
      }
    },
    [folder, startJob],
  );

  const resolvedViewItems = useMemo(() => viewItems ?? items, [items, viewItems]);
  const resolvedSelectedItems = useMemo(() => {
    if (selectedItems) return selectedItems;
    if (scopeKind !== "selected" || !jobPaths) return [];
    const set = new Set(jobPaths);
    return items.filter((item) => set.has(item.file.path));
  }, [items, jobPaths, scopeKind, selectedItems]);

  const jobSheet = useMemo<Omit<JobSheetProps, "onClose"> | null>(() => {
    if (!sheetSession || !folder) return null;
    return {
      folderPath: folder,
      folderLabel,
      folderItems: items,
      viewItems: resolvedViewItems,
      selectedItems: resolvedSelectedItems,
      pinnedPaths: sheetSession.pinnedPaths,
      initialJob: sheetSession.initialJob,
      initialSettings: sheetSession.initialSettings,
      embedded: sheetSession.embedded,
      settings: sheetSession.settings,
      syspromptApplies,
      hasCaptionBackup,
      queuedAfter,
      startingJobType: automation.startingJobType,
      estimate,
      onStartJob: startJobFromSheet,
      onOpenInstructions: onEditInstructions,
      onOpenSettingsPage,
    };
  }, [
    automation.startingJobType,
    estimate,
    folder,
    folderLabel,
    hasCaptionBackup,
    items,
    onEditInstructions,
    onOpenSettingsPage,
    queuedAfter,
    resolvedSelectedItems,
    resolvedViewItems,
    sheetSession,
    startJobFromSheet,
    syspromptApplies,
  ]);

  const actions = useMemo<AutomationActions>(
    () => ({
      job: automation.folderJob,
      queuedJobs: automation.queuedJobs,
      workflows: workflowHost.actions,
      startContext,
      onEditSysprompt,
      onOpenJobSheet: openJobSheet,
      onRequestStart: requestStart,
      cancellingJob: automation.cancellingJob,
      onCancelJob: automation.cancelFolderJob,
      onShowJobs: automation.openJobsDrawer,
      reviewScope,
      issueCount,
      onResolveIssues,
      duplicateGroupCount,
      onResolveDuplicates,
      qualityCount,
      onReviewQuality,
      candidateCount,
      onReviewCandidates,
      onOpenItem,
      onRetryFailed,
      onRunAgain,
    }),
    [
      automation.cancelFolderJob,
      automation.cancellingJob,
      automation.folderJob,
      automation.openJobsDrawer,
      automation.queuedJobs,
      workflowHost.actions,
      startContext,
      reviewScope,
      issueCount,
      duplicateGroupCount,
      qualityCount,
      candidateCount,
      onEditSysprompt,
      onResolveIssues,
      onResolveDuplicates,
      onReviewQuality,
      onReviewCandidates,
      onOpenItem,
      onRetryFailed,
      onRunAgain,
      openJobSheet,
      requestStart,
    ],
  );

  const confirmScope = useMemo<DialogScopeInfo>(
    () => ({
      itemCount: jobItemCount,
      folderLabel,
      kind: scopeKind,
      queuedAfter,
    }),
    [folderLabel, jobItemCount, queuedAfter, scopeKind],
  );

  const jobStartOverlayProps = useMemo(
    () =>
      pendingJobStart
        ? {
            pending: pendingJobStart,
            scope: confirmScope,
            onConfirm: confirmPendingJobStart,
            onCancel: cancelPendingJobStart,
          }
        : null,
    [cancelPendingJobStart, confirmPendingJobStart, confirmScope, pendingJobStart],
  );
  useOverlaySlot(LazyJobSheet, jobSheet, {
    key: "job-sheet",
    onDismiss: closeJobSheet,
  });
  useOverlaySlot(JobStartConfirmOverlay, jobStartOverlayProps, {
    key: "job-start-confirm",
    onDismiss: cancelPendingJobStart,
  });

  return useMemo(
    () => ({
      actions,
      openJobSheet,
      requestStart,
      openEmbeddedGenerate,
    }),
    [actions, openEmbeddedGenerate, openJobSheet, requestStart],
  );
}

/** What a job started now waits for: the active job, or how many jobs are ahead of it. */
function queuedAfterLabel(job: Job | null, queuedJobs: readonly Job[]): string | undefined {
  const ahead = (job && isActiveJobStatus(job.status) ? 1 : 0) + queuedJobs.length;
  if (ahead === 0) return undefined;
  if (ahead === 1) return jobTypeLabel(job && isActiveJobStatus(job.status) ? job : queuedJobs[0]);
  return `${ahead} jobs`;
}
