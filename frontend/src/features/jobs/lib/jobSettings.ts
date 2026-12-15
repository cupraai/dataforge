import { NO_STEP_SETTINGS, stepSummary } from "@/features/workflows/lib/stepSummary";
import { isWorkflowJobType } from "@/features/workflows/lib/workflowSteps";
import type { Job, WorkflowStep } from "@/shared/types";

/**
 * The settings a job ran with, as the workflow step that would run it. ComfyUI runs are left
 * out: their dialog remembers every setting per preset, and a generation is no step.
 */
function jobAsStep(job: Job): WorkflowStep | null {
  if (!job.settings || !isWorkflowJobType(job.job_type) || job.job_type === "comfy_run") {
    return null;
  }
  return {
    job_type: job.job_type,
    settings: job.settings,
    on_failed_files: "stop",
  } as WorkflowStep;
}

/** What the job ran with, for its card; `null` when there is nothing worth naming. */
export function jobSettingsSummary(job: Job): string | null {
  const step = jobAsStep(job);
  if (!step) return null;
  const summary = stepSummary(step);
  return summary === NO_STEP_SETTINGS ? null : summary;
}

/** What Retry and Run again open the job's dialog with; `undefined` keeps the folder's own. */
export function jobDialogSettings(job: Job): unknown {
  return jobAsStep(job)?.settings;
}
