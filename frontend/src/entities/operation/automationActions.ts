import type { ReviewScope } from "@/entities/folder/reviewScope";
import type { JobStartContext } from "@/entities/operation/jobMeta";
import type { Job, OperationId, Workflow } from "@/shared/types";

/** Whether opening a gallery item path succeeded or why it could not. */
export type GalleryItemOpenOutcome = "opened" | "hidden" | "missing";

/** Saved workflows for the toolbar menu and Quick actions. */
export interface WorkflowActions {
  workflows: readonly Workflow[];
  /** The workflow whose run is being queued in this folder. */
  startingWorkflow: string | null;
  onRunWorkflow: (name: string) => void;
  /** Opens the editor on `name`, or on a new workflow when null. */
  onEditWorkflows: (name: string | null) => void;
}

/** Folder automation state and handlers shared by the workspace actions and quick actions. */
export interface AutomationActions {
  /** The folder's running job, else its latest. */
  job: Job | null;
  /** Jobs waiting behind `job`, in the order they start. */
  queuedJobs: readonly Job[];
  /** Saved workflows, run on the current scope. */
  workflows: WorkflowActions;
  /** Everything that decides whether a job can start; read through `jobStartBlock`. */
  startContext: JobStartContext;
  onEditSysprompt: () => void;
  /** Opens the unified Job sheet (picker mode when omitted, focused mode for a specific job). */
  onOpenJobSheet?: (jobType?: OperationId) => void;
  onRequestStart: (jobType: OperationId) => void;
  /** Says why nothing opened, so the caller can tell the user. */
  onOpenItem?: (path: string) => GalleryItemOpenOutcome;
  onRetryFailed?: (job: Job, paths: string[]) => void;
  /** Opens a finished job's dialog again with the settings it ran with, on the current scope. */
  onRunAgain?: (job: Job) => void;
  onCancelJob: () => void;
  /** Opens the Jobs drawer, where a run's per-file results and retry live. */
  onShowJobs?: () => void;
  cancellingJob?: boolean;
  /** What the review counts below cover; shown wherever a review queue is offered. */
  reviewScope?: ReviewScope;
  issueCount?: number;
  onResolveIssues?: () => void;
  /** Groups, not files: the resolver steps through one group at a time. */
  duplicateGroupCount?: number;
  onResolveDuplicates?: () => void;
  /** Files with quality findings; the review walks one file at a time. */
  qualityCount?: number;
  onReviewQuality?: () => void;
  /** Files with a ComfyUI candidate waiting. The review queue walks one pair at a time. */
  candidateCount?: number;
  /** Opens the before/after queue for this folder's ComfyUI candidates. */
  onReviewCandidates?: () => void;
}
