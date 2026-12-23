import type { AutomationActions } from "@/features/automation/lib/automationActions";
import { reviewScopeSuffix } from "@/features/gallery/lib/reviewScope";
import { isActiveJobStatus } from "@/features/jobs/lib/jobs";
import {
  iconOctagonAlert,
  iconCopyCheck,
  iconMessageSquareWarning,
  iconSquareSplitHorizontal,
  type AppIcon,
} from "@/shared/icons";
import type { Job } from "@/shared/types";

/** Something to do about a finished job, such as reviewing the issues it found. */
export interface JobFollowUp {
  label: string;
  icon: AppIcon;
  onClick: () => void;
}

/** The jobs that flag caption issues for the resolver. */
const ISSUE_JOB_TYPES: ReadonlySet<string> = new Set(["verify_captions", "check_caption_rules"]);

/** The open folder's automation handlers; cards for other folders get none. */
export type CurrentJobActions = Pick<
  AutomationActions,
  | "job"
  | "onOpenItem"
  | "onRetryFailed"
  | "onRunAgain"
  | "reviewScope"
  | "issueCount"
  | "onResolveIssues"
  | "duplicateGroupCount"
  | "onResolveDuplicates"
  | "qualityCount"
  | "onReviewQuality"
  | "candidateCount"
  | "onReviewCandidates"
>;

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** The folder's review queues, offered on the job that filled them: its latest run. */
export function jobReviewFollowUps(
  job: Job,
  actions: Partial<CurrentJobActions> | undefined,
): JobFollowUp[] {
  if (!actions?.job || actions.job.id !== job.id || isActiveJobStatus(job.status)) return [];

  const followUps: JobFollowUp[] = [];
  const { issueCount = 0, duplicateGroupCount = 0, qualityCount = 0, candidateCount = 0 } = actions;
  const within = reviewScopeSuffix(actions.reviewScope);

  if (issueCount > 0 && actions.onResolveIssues && ISSUE_JOB_TYPES.has(job.job_type)) {
    followUps.push({
      label: `Review ${plural(issueCount, "issue")}${within}`,
      icon: iconMessageSquareWarning,
      onClick: actions.onResolveIssues,
    });
  }
  if (
    duplicateGroupCount > 0 &&
    actions.onResolveDuplicates &&
    job.job_type === "find_duplicates"
  ) {
    followUps.push({
      label: `Resolve ${plural(duplicateGroupCount, "duplicate group")}${within}`,
      icon: iconCopyCheck,
      onClick: actions.onResolveDuplicates,
    });
  }
  if (qualityCount > 0 && actions.onReviewQuality && job.job_type === "check_quality") {
    followUps.push({
      label: `Review ${plural(qualityCount, "flagged file")}${within}`,
      icon: iconOctagonAlert,
      onClick: actions.onReviewQuality,
    });
  }
  if (
    candidateCount > 0 &&
    actions.onReviewCandidates &&
    job.job_type === "comfy_run" &&
    !job.generates
  ) {
    followUps.push({
      label: `Review ${plural(candidateCount, "candidate")}${within}`,
      icon: iconSquareSplitHorizontal,
      onClick: actions.onReviewCandidates,
    });
  }
  return followUps;
}
