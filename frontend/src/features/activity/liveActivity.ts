import { isActiveJobStatus } from "@/entities/operation/jobs";
import { externalJobKey } from "@/entities/operation/externalJobs";
import type { ExternalJob, Job, VideoProjectExportState } from "@/shared/types";

export type ActivityItem =
  | {
      kind: "job";
      id: string;
      active: boolean;
      timestamp: string;
      job: Job;
    }
  | {
      kind: "export";
      id: string;
      active: boolean;
      timestamp: string;
      exportState: VideoProjectExportState;
    }
  | {
      kind: "external";
      id: string;
      active: boolean;
      timestamp: string;
      externalJob: ExternalJob;
    };

function timestampMs(value: string): number {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Merges queued/history jobs, running timeline exports, and external training runs into one
 * live list ordered active-first, then newest-first.
 */
export function buildLiveActivityItems(
  jobs: readonly Job[],
  videoExports: readonly VideoProjectExportState[],
  externalJobs: readonly ExternalJob[],
): ActivityItem[] {
  const items: ActivityItem[] = [
    ...videoExports.map((exportState): ActivityItem => ({
      kind: "export",
      id: `export:${exportState.id}`,
      active: exportState.status === "running",
      timestamp: exportState.started_at,
      exportState,
    })),
    ...externalJobs.map((externalJob): ActivityItem => ({
      kind: "external",
      id: `external:${externalJobKey(externalJob)}`,
      active: true,
      timestamp: "",
      externalJob,
    })),
    ...jobs.map((job): ActivityItem => ({
      kind: "job",
      id: `job:${job.id}`,
      active: isActiveJobStatus(job.status),
      timestamp: job.created_at,
      job,
    })),
  ];

  return items.sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    return timestampMs(b.timestamp) - timestampMs(a.timestamp);
  });
}

export function activeActivityCount(items: readonly ActivityItem[]): number {
  let count = 0;
  for (const item of items) {
    if (item.active) count += 1;
  }
  return count;
}
