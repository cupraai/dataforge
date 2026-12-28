import { describe, expect, it } from "vite-plus/test";
import { jobKeys } from "@/entities/operation/jobQueries";
import type { LiveJobs } from "@/entities/operation/jobsCache";
import { VIDEO_EXPORTS_QUERY_KEY } from "@/entities/project/useVideoExports";
import { activeActivityCount, buildLiveActivityItems } from "@/features/activity/liveActivity";
import { applyActivityServerEvent } from "@/features/activity/useActivityEvents";
import type { Job, RunProgressEvent, VideoProjectExportState } from "@/shared/types";
import { externalJob, externalJobsListing, job } from "@/test/fixtures";
import { queryWrapper } from "@/test/queryClient";

const EXPORT_RUNNING: VideoProjectExportState = {
  id: "exp-1",
  project_name: "Trailer",
  folder: "C:/data",
  output_name: "trailer.mp4",
  output_path: "C:/data/trailer.mp4",
  status: "running",
  progress: 0.4,
  error: null,
  started_at: "2026-03-10T12:00:00.000Z",
  finished_at: null,
};

function jobEvent(entry: Job): RunProgressEvent {
  return {
    type: "run_progress",
    kind: "job",
    id: entry.id,
    operation: entry.job_type,
    revision: entry.revision,
    status: entry.status,
    folder: entry.folder,
    job: entry,
  };
}

function exportEvent(entry: VideoProjectExportState): RunProgressEvent {
  return {
    type: "run_progress",
    kind: "export",
    id: entry.id,
    operation: "timeline_export",
    revision: 1,
    status: "running",
    folder: entry.folder,
    progress: entry.progress,
    export: entry,
  };
}

describe("liveActivity", () => {
  it("combines jobs, exports, and external training active-first and newest-first", () => {
    const running = job({
      id: "run-1",
      status: "running",
      created_at: "2026-03-10T11:30:00.000Z",
    });
    const finished = job({
      id: "done-1",
      status: "completed",
      created_at: "2026-03-10T12:30:00.000Z",
    });
    const ext = externalJob();

    const items = buildLiveActivityItems([finished, running], [EXPORT_RUNNING], [ext]);

    expect(items.map((item) => item.id)).toEqual([
      "export:exp-1",
      "job:run-1",
      `external:${ext.provider}:${ext.id}`,
      "job:done-1",
    ]);
    expect(activeActivityCount(items)).toBe(3);
  });

  it("dispatches job, external, and export SSE events by revision through one helper", () => {
    const { client } = queryWrapper();
    const initial = job({ id: "j1", status: "running", processed: 2, revision: 5 });
    const newer = { ...initial, processed: 7, status: "completed" as const, revision: 9 };
    const stale = { ...initial, processed: 1, status: "running" as const, revision: 4 };

    expect(applyActivityServerEvent(client, jobEvent(initial))).toBe(true);
    expect(applyActivityServerEvent(client, jobEvent(newer))).toBe(true);
    expect(applyActivityServerEvent(client, jobEvent(stale))).toBe(true);
    expect(client.getQueryData<LiveJobs>(jobKeys.live)?.jobs[0]?.processed).toBe(7);

    expect(
      applyActivityServerEvent(client, {
        type: "external_jobs",
        ...externalJobsListing([externalJob()], { revision: 3 }),
      }),
    ).toBe(true);
    expect(applyActivityServerEvent(client, exportEvent(EXPORT_RUNNING))).toBe(true);
    expect(
      applyActivityServerEvent(client, exportEvent({ ...EXPORT_RUNNING, progress: 0.1 })),
    ).toBe(true);
    expect(
      client.getQueryData<VideoProjectExportState[]>(VIDEO_EXPORTS_QUERY_KEY)?.[0]?.progress,
    ).toBe(0.4);

    expect(applyActivityServerEvent(client, { type: "heartbeat" })).toBe(false);
  });
});
