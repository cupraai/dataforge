import { describe, expect, it } from "vite-plus/test";
import { job } from "@/test/fixtures";
import {
  groupJobsForDrawer,
  jobHeadline,
  jobMix,
  jobOutcomeMix,
  jobOutcomeSentence,
  jobThroughputLabel,
  jobWhenLabel,
  jobWorkflow,
} from "./jobInsights";

const finished = (options: Parameters<typeof job>[0] = {}) =>
  job({
    status: "completed",
    started_at: "2026-03-10T10:00:00.000Z",
    finished_at: "2026-03-10T10:01:40.000Z",
    ...options,
  });

describe("jobOutcomeMix", () => {
  it("counts a clean run as all done", () => {
    expect(jobOutcomeMix(finished({ total: 5, processed: 5, stats: { success: 5 } }))).toEqual({
      done: 5,
      skipped: 0,
      failed: 0,
      notRun: 0,
    });
  });

  it("splits failures and skips out of the processed files", () => {
    const mixed = finished({
      total: 10,
      processed: 10,
      stats: { success: 6, skipped_long: 1, no_caption: 1, api_error: 2 },
    });

    expect(jobOutcomeMix(mixed)).toEqual({ done: 6, skipped: 2, failed: 2, notRun: 0 });
  });

  it("does not count sub-stats of success twice", () => {
    const adjusted = finished({
      job_type: "auto_adjust",
      total: 4,
      processed: 4,
      stats: { success: 4, image_success: 3, video_success: 1 },
    });

    expect(jobOutcomeMix(adjusted)?.done).toBe(4);
  });

  it("does not count the file a cancel interrupted as done", () => {
    // Four files finished; the fifth was interrupted and counted as processed.
    const cancelled = finished({
      status: "cancelled",
      total: 10,
      processed: 5,
      stats: { success: 4, cancelled: 6 },
    });

    expect(jobOutcomeMix(cancelled)).toEqual({ done: 4, skipped: 0, failed: 0, notRun: 6 });
  });

  it("reports nothing for a run that failed before reaching a file", () => {
    expect(jobOutcomeMix(finished({ status: "failed", total: 10, processed: 0 }))).toBeNull();
  });

  it("reports nothing for running jobs", () => {
    expect(jobOutcomeMix(job({ status: "running", total: 5, processed: 2 }))).toBeNull();
  });
});

describe("jobHeadline", () => {
  it("names the duplicates a scan found", () => {
    expect(
      jobHeadline(finished({ job_type: "find_duplicates", stats: { duplicate: 12, group: 5 } })),
    ).toBe("12 duplicates in 5 groups");
    expect(jobHeadline(finished({ job_type: "find_duplicates", stats: {} }))).toBe(
      "No duplicates found",
    );
  });

  it("names the files a quality check flagged", () => {
    expect(jobHeadline(finished({ job_type: "check_quality", stats: { flagged: 3 } }))).toBe(
      "3 files flagged",
    );
    expect(
      jobHeadline(finished({ job_type: "check_quality", stats: { flagged: 1, unusable: 1 } })),
    ).toBe("1 file flagged, 1 with errors");
    expect(jobHeadline(finished({ job_type: "check_quality", stats: {} }))).toBe(
      "No quality problems found",
    );
  });

  it("names the captions a check flagged", () => {
    expect(jobHeadline(finished({ job_type: "verify_captions", stats: { issues_found: 1 } }))).toBe(
      "1 caption flagged",
    );
    expect(jobHeadline(finished({ job_type: "check_caption_rules", stats: {} }))).toBe(
      "No caption issues found",
    );
  });

  it("claims a clean result only for a scan that completed", () => {
    for (const status of ["failed", "cancelled", "interrupted"] as const) {
      expect(jobHeadline(finished({ status, job_type: "find_duplicates", stats: {} }))).toBeNull();
      expect(jobHeadline(finished({ status, job_type: "verify_captions", stats: {} }))).toBeNull();
    }
    expect(
      jobHeadline(
        finished({ status: "cancelled", job_type: "verify_captions", stats: { issues_found: 2 } }),
      ),
    ).toBe("2 captions flagged");
  });

  it("says nothing for types whose mix already tells the story", () => {
    expect(jobHeadline(finished({ stats: { success: 3 } }))).toBeNull();
  });
});

describe("jobOutcomeSentence", () => {
  it("names what the job counts, then what it left out", () => {
    const run = { job_type: "resize" as const, total: 10, processed: 10 };
    expect(jobOutcomeSentence(finished({ ...run, stats: { success: 7, unchanged: 3 } }))).toBe(
      "7 files resized, 3 skipped",
    );
    expect(jobOutcomeSentence(finished({ ...run, stats: { unchanged: 10 } }))).toBe(
      "10 files skipped",
    );
    expect(
      jobOutcomeSentence(
        finished({ job_type: "backup_captions", total: 1, processed: 1, stats: { success: 1 } }),
      ),
    ).toBe("1 caption copied");
  });

  it("counts prompts for Studio, whose job makes files", () => {
    const render = { job_type: "studio_render" as const, generates: true, total: 5, processed: 5 };
    expect(jobOutcomeSentence(finished({ ...render, stats: { success: 4, comfy_error: 1 } }))).toBe(
      "4 prompts rendered, 1 failed",
    );
    expect(jobOutcomeSentence(finished({ ...render, stats: { comfy_error: 5 } }))).toBe(
      "5 prompts failed",
    );
    expect(jobThroughputLabel(finished(render))).toBe("20 s/prompt");
  });

  it("leads with what a check found", () => {
    expect(
      jobOutcomeSentence(
        finished({
          job_type: "verify_captions",
          total: 6,
          processed: 6,
          stats: { success: 5, issues_found: 4, api_error: 1 },
        }),
      ),
    ).toBe("4 captions flagged, 1 failed");
  });

  it("says so when a job stopped before its first file", () => {
    expect(jobOutcomeSentence(finished({ status: "failed", total: 10, processed: 0 }))).toBe(
      "Nothing was changed",
    );
  });
});

describe("jobMix", () => {
  it("counts a running job's files so far, with the rest to come", () => {
    const running = job({
      status: "running",
      total: 10,
      processed: 4,
      stats: { success: 2, skipped: 1, write_error: 1 },
    });
    expect(jobMix(running)).toEqual({ done: 2, skipped: 1, failed: 1, notRun: 6 });
    expect(jobMix(job({ status: "queued", total: 10 }))).toBeNull();
  });
});

describe("jobThroughputLabel", () => {
  it("divides the wall clock by the files processed", () => {
    expect(jobThroughputLabel(finished({ processed: 40 }))).toBe("2.5 s/file");
    expect(jobThroughputLabel(finished({ processed: 4 }))).toBe("25 s/file");
    expect(jobThroughputLabel(finished({ processed: 400 }))).toBe("4 files/s");
  });

  it("counts a ComfyUI run by what it did: files edited, or generations made", () => {
    const run = { job_type: "comfy_run" as const, processed: 4 };
    expect(jobThroughputLabel(finished(run))).toBe("25 s/file");
    expect(jobThroughputLabel(finished({ ...run, generates: true }))).toBe("25 s/generation");
  });

  it("stays quiet for a single file or a running job", () => {
    expect(jobThroughputLabel(finished({ processed: 1 }))).toBeNull();
    expect(jobThroughputLabel(job({ status: "running", processed: 40 }))).toBeNull();
  });
});

describe("jobWorkflow", () => {
  it("names the ComfyUI preset a run used", () => {
    expect(jobWorkflow(job({ job_type: "comfy_run", workflow: "upscale_2x" }))).toBe("upscale_2x");
  });

  it("says nothing for runs from before the field existed or other job types", () => {
    expect(jobWorkflow(job({ job_type: "comfy_run" }))).toBeNull();
    expect(jobWorkflow(job({ workflow: "stray" }))).toBeNull();
  });
});

describe("jobWhenLabel", () => {
  const now = Date.parse("2026-03-10T10:05:00.000Z");

  it("says when a finished job finished, and when a running one started", () => {
    expect(jobWhenLabel(finished(), now)?.label).toBe("3 minutes ago");
    expect(
      jobWhenLabel(job({ status: "running", started_at: "2026-03-10T10:04:30.000Z" }), now)?.label,
    ).toBe("started just now");
    expect(jobWhenLabel(job({ created_at: "2026-03-10T09:05:00.000Z" }), now)?.label).toBe(
      "queued 1 hour ago",
    );
  });
});

describe("groupJobsForDrawer", () => {
  const now = new Date(2026, 2, 10, 15, 0).getTime();
  const at = (day: number, hour: number) => new Date(2026, 2, day, hour, 0).toISOString();

  it("puts running, then new, then finished jobs by how long ago", () => {
    const running = job({ id: "running", status: "running" });
    const unseen = finished({ id: "unseen", finished_at: at(10, 14) });
    const today = finished({ id: "today", finished_at: at(10, 9) });
    const lateYesterday = finished({ id: "yesterday", finished_at: at(9, 23) });
    const weekAgo = finished({ id: "week", finished_at: at(3, 0) });
    const pastWeek = finished({ id: "month", finished_at: at(2, 23) });
    const monthAgo = finished({
      id: "month-edge",
      finished_at: new Date(2026, 1, 10).toISOString(),
    });
    const earlier = finished({
      id: "earlier",
      finished_at: new Date(2026, 1, 9, 23).toISOString(),
    });
    const seenAt = new Date(2026, 2, 10, 12, 0).getTime();

    const sections = groupJobsForDrawer(
      [unseen, running, earlier, monthAgo, pastWeek, weekAgo, today, lateYesterday],
      seenAt,
      now,
    );

    expect(sections.map((section) => [section.label, section.jobs.map((item) => item.id)])).toEqual(
      [
        ["Running", ["running"]],
        ["New", ["unseen"]],
        ["Today", ["today"]],
        ["Yesterday", ["yesterday"]],
        ["Last week", ["week"]],
        ["Last month", ["month-edge", "month"]],
        ["Earlier", ["earlier"]],
      ],
    );
  });

  it("dates a job without a finish time by when it was created", () => {
    const interrupted = job({ status: "interrupted", created_at: at(9, 8), finished_at: null });

    expect(groupJobsForDrawer([interrupted], now, now).map((section) => section.id)).toEqual([
      "yesterday",
    ]);
  });
});
