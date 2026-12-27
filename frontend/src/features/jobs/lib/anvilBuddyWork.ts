import type { AnvilBuddyAnimation } from "@/shared/anvilBuddy/plays";
import type { ExternalJob, Job, JobType } from "@/shared/types";

const CAPTION_JOBS: ReadonlySet<JobType> = new Set([
  "auto_caption",
  "edit_captions",
  "verify_captions",
]);
const NO_WORK: readonly AnvilBuddyAnimation[] = [];
const HAMMERING: readonly AnvilBuddyAnimation[] = ["shift"];
const CAPTIONING: readonly AnvilBuddyAnimation[] = ["shift", "scribe"];

/** What the sidebar's anvil buddy joins in on: it hammers for any run and writes for captions. */
export function anvilBuddyWork(
  jobs: readonly Job[],
  externalJobs: readonly ExternalJob[],
): readonly AnvilBuddyAnimation[] {
  const running = jobs.filter((job) => job.status === "running");
  if (running.some((job) => CAPTION_JOBS.has(job.job_type))) return CAPTIONING;
  return running.length + externalJobs.length > 0 ? HAMMERING : NO_WORK;
}
