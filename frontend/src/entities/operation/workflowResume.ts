import { isActiveJobStatus } from "@/entities/operation/jobs";
import type { Job } from "@/shared/types";

/**
 * The never-started steps a workflow step stopped, when the run can resume from it; else null.
 * The server checks the same against every stored job and answers 409 when this list is stale.
 */
export function stoppedWorkflowSteps(job: Job, jobs: readonly Job[]): Job[] | null {
  const run = job.workflow_run;
  if (!run || run.step >= run.steps || !job.settings) return null;
  if (isActiveJobStatus(job.status) || job.finished_cleanly) return null;
  const others = jobs.filter((other) => other.workflow_run?.id === run.id && other.id !== job.id);
  // Another attempt at this step means the run was resumed already.
  if (others.some((other) => other.workflow_run?.step === run.step)) return null;
  const later = others.filter((other) => (other.workflow_run?.step ?? 0) > run.step);
  const skipped = later.every((other) => other.status === "cancelled" && !other.started_at);
  return later.length > 0 && skipped ? later : null;
}
