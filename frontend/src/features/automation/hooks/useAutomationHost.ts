import { useCallback, useMemo, useState } from "react";
import type { BulkScopeKind } from "@/features/automation/lib/bulkScope";
import type { AutomationActions } from "@/features/automation/lib/automationActions";
import type { EmbeddedGenerateWorkflow } from "@/features/automation/types";
import type { ReviewScope } from "@/features/gallery/lib/reviewScope";
import { useAutomationDialogOverlays } from "@/features/automation/hooks/useAutomationDialogOverlays";
import type { useFolderAutomation } from "@/features/automation/hooks/useFolderAutomation";
import { useJobStartConfirmation } from "@/features/jobs/hooks/useJobStartConfirmation";
import { useWorkflowHost } from "@/features/workflows/hooks/useWorkflowHost";
import {
  isConfirmableJobType,
  jobStartBlock,
  type JobStartContext,
} from "@/features/jobs/lib/jobMeta";
import { isActiveJobStatus, jobTypeLabel } from "@/features/jobs/lib/jobs";
import { estimateSeconds, type JobEstimator } from "@/features/jobs/lib/jobEstimate";
import { quickActionRunJobId } from "@/features/quickAction/lib/buildQuickActionItems";
import { touchRecentAction } from "@/features/quickAction/lib/quickActionHistory";
import type { Breadcrumb, GalleryItem, Job, JobType } from "@/shared/types";
import type { DialogScopeInfo } from "@/shared/ui/DialogScope";
import type { InstructionKind } from "@/shared/api/folderInstructions";
import type { WorkspaceTransition } from "@/app/hooks/useWorkspaceTransitions";
import type { GalleryItemOpenOutcome } from "@/features/gallery/hooks/useGalleryItemDialog";

type FolderAutomation = ReturnType<typeof useFolderAutomation>;

type UseAutomationHostOptions = {
  folder: string | undefined;
  breadcrumbs: Breadcrumb[];
  items: GalleryItem[];
  syspromptApplies: boolean;
  hasCaptionBackup: boolean;
  comfyEditPresetsAvailable: boolean;
  comfyRunPresetsAvailable: boolean;
  comfyShowcasePresetsAvailable: boolean;
  getJobPaths: () => string[] | undefined;
  jobScopeKind?: BulkScopeKind;
  requestTransition?: WorkspaceTransition;
  automation: FolderAutomation;
  onEditSysprompt: () => void;
  /** Opens Folder instructions from a job dialog that needs them. */
  onEditInstructions?: (kind: InstructionKind) => void;
  instructionsOpen?: boolean;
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
  syspromptApplies,
  hasCaptionBackup,
  comfyEditPresetsAvailable,
  comfyRunPresetsAvailable,
  comfyShowcasePresetsAvailable,
  getJobPaths,
  jobScopeKind,
  requestTransition,
  automation,
  onEditSysprompt,
  onEditInstructions,
  instructionsOpen,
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
  const jobStart = useJobStartConfirmation(folder, breadcrumbs, startJob, getJobPaths);

  // Explicit paths distinguish matching results from the training folder exception.
  const jobPaths = getJobPaths();
  const scopeKind = jobScopeKind ?? (jobPaths !== undefined ? "selected" : "folder");
  const jobItemCount = jobPaths?.length ?? items.length;
  const liveScope = useMemo<DialogScopeInfo>(
    () => ({ itemCount: jobItemCount, folderLabel: jobStart.folderLabel, kind: scopeKind }),
    [jobItemCount, jobStart.folderLabel, scopeKind],
  );
  const [pendingScope, setPendingScope] = useState<DialogScopeInfo | null>(null);

  const queuedAfter = queuedAfterLabel(automation.folderJob, automation.queuedJobs);
  const { jobs: knownJobs, folderJob, queuedJobs } = automation;
  const estimate = useCallback<JobEstimator>(
    (key, files, ahead = true) => {
      const before = ahead ? [...(folderJob ? [folderJob] : []), ...queuedJobs] : [];
      return estimateSeconds(knownJobs, key, files, before);
    },
    [folderJob, knownJobs, queuedJobs],
  );

  const workflowHost = useWorkflowHost({
    folder,
    folderLabel: jobStart.folderLabel,
    liveScope,
    scopeKind,
    folderItemCount: items.length,
    getJobPaths,
    queuedAfter,
    estimate,
    comfyEditPresetsAvailable,
    runWorkflow: automation.runWorkflow,
    startingWorkflow: automation.startingWorkflow,
  });

  const dialogs = useAutomationDialogOverlays({
    folderPath: folder,
    folderLabel: jobStart.folderLabel,
    queuedAfter,
    startingJobType: automation.startingJobType,
    itemCount: jobItemCount,
    folderItemCount: items.length,
    folderItems: items,
    scopeKind,
    startJob,
    getJobPaths,
    estimate,
    onEditInstructions,
    instructionsOpen,
  });

  const {
    requestJobStart,
    folderLabel,
    pendingJobStart,
    confirmPendingJobStart,
    cancelPendingJobStart,
  } = jobStart;
  const { openDialogForJobType, dialogs: automationDialogs } = dialogs;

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

  const requestStart = useCallback(
    (
      jobType: JobType,
      explicitPaths?: string[],
      explicitKind?: BulkScopeKind,
      // A finished job's own settings, opened instead of the folder's remembered ones.
      initialSettings?: unknown,
    ) => {
      // Every trigger already disables blocked jobs; re-checked so a stale flag cannot start one.
      const paths = explicitPaths ?? getJobPaths();
      const itemCount = paths?.length ?? items.length;
      if (jobStartBlock(jobType, { ...startContext, itemCount }).blocked) return;
      const targetScope = {
        ...liveScope,
        itemCount: paths?.length ?? liveScope.itemCount,
        kind: explicitKind ?? liveScope.kind,
      };
      const open = () => {
        touchRecentAction(quickActionRunJobId(jobType));
        if (isConfirmableJobType(jobType)) {
          setPendingScope(targetScope);
          requestJobStart(jobType, paths);
          return;
        }
        openDialogForJobType(jobType, { scope: targetScope, paths, initialSettings });
      };
      if (requestTransition) void requestTransition(open);
      else open();
    },
    [
      getJobPaths,
      items.length,
      liveScope,
      openDialogForJobType,
      requestJobStart,
      requestTransition,
      startContext,
    ],
  );

  /** Generate with a file's own workflow: no preset is needed, so only the folder can block it. */
  const openEmbeddedGenerate = useCallback(
    (embedded: EmbeddedGenerateWorkflow) => {
      const block = jobStartBlock("comfy_run", {
        ...startContext,
        availability: { ...startContext.availability, comfyRunPresetsAvailable: true },
      });
      if (block.blocked) return;
      openDialogForJobType("comfy_run", { embedded });
    },
    [openDialogForJobType, startContext],
  );

  const actions = useMemo<AutomationActions>(
    () => ({
      job: automation.folderJob,
      queuedJobs: automation.queuedJobs,
      workflows: workflowHost.actions,
      startContext,
      onEditSysprompt,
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
      requestStart,
    ],
  );

  const confirmScope = useMemo<DialogScopeInfo>(
    () => ({
      ...(pendingScope ?? { itemCount: jobItemCount, folderLabel, kind: scopeKind }),
      queuedAfter,
    }),
    [folderLabel, jobItemCount, pendingScope, queuedAfter, scopeKind],
  );

  return {
    actions,
    requestStart,
    openEmbeddedGenerate,
    dialogs: automationDialogs,
    workflowOverlays: workflowHost.overlays,
    jobStartConfirm: {
      pending: pendingJobStart,
      scope: confirmScope,
      onConfirm: confirmPendingJobStart,
      onCancel: cancelPendingJobStart,
    },
  };
}

/** What a job started now waits for: the active job, or how many jobs are ahead of it. */
function queuedAfterLabel(job: Job | null, queuedJobs: readonly Job[]): string | undefined {
  const ahead = (job && isActiveJobStatus(job.status) ? 1 : 0) + queuedJobs.length;
  if (ahead === 0) return undefined;
  if (ahead === 1) return jobTypeLabel(job && isActiveJobStatus(job.status) ? job : queuedJobs[0]);
  return `${ahead} jobs`;
}
