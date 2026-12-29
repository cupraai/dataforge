import { describe, expect, it } from "vite-plus/test";
import type { Job } from "@/shared/types";
import {
  classifyProcessedBatch,
  createJobTimingTracker,
  jobTimingCounts,
  formatDuration,
  formatElapsed,
  jobElapsedSeconds,
  jobErrorMessage,
  jobIcon,
  jobRemainingSeconds,
  jobRemainingTimeLabel,
  jobShowsErrorState,
  jobShowsWarningState,
  jobTimeLabel,
  jobTypeLabel,
  jobWarningMessage,
  progressPercent,
  queuedFolderJobs,
  queueSpot,
  selectFolderJob,
  stepRemainingSeconds,
  stepShare,
  updateJobTimingTracker,
  upsertJob,
} from "./jobs";
import { job } from "@/test/fixtures";
import {
  iconComfyUi,
  iconMessageSquareSparkle,
  iconMessageSquareSquiggle,
  iconMessageSquareText,
  iconMessageSquareWarning,
} from "@/shared/icons";

function makeJob(overrides: Partial<Job> = {}): Job {
  return job({
    status: "running",
    total: 10,
    current_name: null,
    error: null,
    created_at: "2026-01-01T12:00:00.000Z",
    ...overrides,
  });
}

describe("upsertJob", () => {
  it("replaces a known job in place so the server's ordering survives", () => {
    const first = makeJob({ id: "job-1" });
    const second = makeJob({ id: "job-2", folder: "C:\\Other" });
    const updated = makeJob({ id: "job-2", folder: "C:\\Other", processed: 7 });

    const merged = upsertJob([first, second], updated);

    expect(merged.map((job) => job.id)).toEqual(["job-1", "job-2"]);
    expect(merged[1].processed).toBe(7);
  });

  it("puts an unseen job at the front", () => {
    const existing = makeJob({ id: "job-1", folder: "C:\\Other" });
    const fresh = makeJob({ id: "job-2" });

    expect(upsertJob([existing], fresh).map((job) => job.id)).toEqual(["job-2", "job-1"]);
  });

  it("keeps the previous run for the same folder and type, as the server does", () => {
    const previous = makeJob({ id: "job-1", job_type: "auto_caption", status: "completed" });
    const other = makeJob({ id: "job-2", job_type: "strip_metadata" });
    const rerun = makeJob({ id: "job-3", job_type: "auto_caption" });

    const merged = upsertJob([previous, other], rerun);

    expect(merged.map((job) => job.id)).toEqual(["job-3", "job-1", "job-2"]);
  });
});

describe("job type display", () => {
  it("uses registry metadata for known job types", () => {
    const job = makeJob({ job_type: "auto_caption" });
    expect(jobTypeLabel(job)).toBe("Auto-caption");
    expect(jobIcon(job)).toBe(iconMessageSquareSparkle);
    expect(jobIcon(makeJob({ job_type: "set_captions" }))).toBe(iconMessageSquareText);
    expect(jobIcon(makeJob({ job_type: "check_caption_rules" }))).toBe(iconMessageSquareSquiggle);
    expect(jobIcon(makeJob({ job_type: "verify_captions" }))).toBe(iconMessageSquareWarning);
    expect(jobIcon(makeJob({ job_type: "comfy_run" }))).toBe(iconComfyUi);
    expect(jobIcon(makeJob({ job_type: "comfy_showcase" }))).toBe(iconComfyUi);
  });
});

describe("progressPercent", () => {
  it("reflects partial progress for cancelled jobs", () => {
    const job = makeJob({ status: "cancelled", processed: 3, total: 10 });
    expect(progressPercent(job)).toBe(30);
  });

  it("returns 100 for completed jobs when all items were processed", () => {
    const job = makeJob({ status: "completed", processed: 10, total: 10 });
    expect(progressPercent(job)).toBe(100);
  });

  it("reflects partial progress for failed jobs", () => {
    const job = makeJob({ status: "failed", processed: 2, total: 8 });
    expect(progressPercent(job)).toBe(25);
  });

  it("includes live ComfyUI step share while a job is running", () => {
    expect(
      progressPercent(makeJob({ status: "running", processed: 0, total: 1, step: 10, steps: 20 })),
    ).toBe(50);
    expect(
      progressPercent(makeJob({ status: "running", processed: 1, total: 4, step: 10, steps: 20 })),
    ).toBe(38);
    expect(
      progressPercent(
        makeJob({ status: "cancelled", processed: 1, total: 4, step: 10, steps: 20 }),
      ),
    ).toBe(25);
  });
});

describe("step progress helpers", () => {
  it("computes clamped share and smooth inter-step countdown without dropping past full steps", () => {
    expect(stepShare({ step: null, steps: 20 })).toBeNull();
    expect(stepShare({ step: 5, steps: 20 })).toBe(0.25);
    expect(stepShare({ step: 25, steps: 20 })).toBe(1);

    const updatedAt = "2026-01-01T12:00:10.000Z";
    const base = { step: 5, steps: 20, seconds_per_step: 2, step_updated_at: updatedAt };
    expect(stepRemainingSeconds(base, Date.parse(updatedAt))).toBe(30);
    expect(stepRemainingSeconds(base, Date.parse("2026-01-01T12:00:11.000Z"))).toBe(29);
    // Clamps to 1 step duration if the next step stalls so remaining never falsely hits zero.
    expect(stepRemainingSeconds(base, Date.parse("2026-01-01T12:00:25.000Z"))).toBe(28);
    expect(stepRemainingSeconds({ ...base, step: 20 }, Date.parse(updatedAt))).toBe(0);
    expect(stepRemainingSeconds({ step: 1, steps: 20, seconds_per_step: null })).toBeNull();
  });
});

describe("remaining time", () => {
  it("formats durations for display", () => {
    expect(formatDuration(45)).toBe("45s");
    expect(formatDuration(90)).toBe("2 min");
    expect(formatDuration(3720)).toBe("1 hr 2 min");
  });

  it("carries rounded-up minutes into hours instead of reporting 60 min", () => {
    expect(formatDuration(3540)).toBe("59 min");
    expect(formatDuration(3599)).toBe("1 hr");
    expect(formatDuration(3600)).toBe("1 hr");
    expect(formatDuration(7199)).toBe("2 hr");
  });

  it("estimates remaining seconds from processed items and elapsed time", () => {
    const startedAt = new Date("2026-01-01T12:00:00.000Z").toISOString();
    const job = makeJob({
      status: "running",
      processed: 2,
      total: 10,
      started_at: startedAt,
      stats: { success: 2 },
    });

    const nowMs = Date.parse("2026-01-01T12:01:00.000Z");
    expect(jobRemainingSeconds(job, nowMs)).toBe(240);
    expect(jobRemainingTimeLabel(job, nowMs)).toBe("~4 min left");
  });

  it.each([
    "check_caption_rules",
    "backup_captions",
    "restore_captions",
    "set_captions",
    "batch_rename",
    "replace_captions",
    "find_duplicates",
  ] as const)("estimates %s from its steady per-file rate", (jobType) => {
    const job = makeJob({
      job_type: jobType,
      processed: 4,
      total: 10,
      started_at: "2026-01-01T12:00:00.000Z",
      stats: { success: 4, issues_found: 1 },
    });
    const tracker = { ...createJobTimingTracker(job.id), slowItems: 0, recentFastStreak: 4 };
    const nowMs = Date.parse("2026-01-01T12:00:20.000Z");

    expect(jobRemainingSeconds(job, nowMs)).toBe(30);
    expect(jobRemainingSeconds(job, nowMs, tracker)).toBe(30);
    expect(jobRemainingTimeLabel(job, nowMs)).toBe("~30s left");
  });

  it.each([
    [
      "strip_metadata",
      { success: 3, image_success: 2, video_success: 1, read_error: 1, cancelled: 4 },
      { slow: 1, fast: 3 },
    ],
    [
      "watermark",
      { success: 3, image_success: 2, video_success: 1, ffmpeg_error: 1, write_error: 1 },
      { slow: 2, fast: 3 },
    ],
    [
      "auto_adjust",
      { success: 2, image_success: 1, video_success: 1, unchanged: 2, ffmpeg_error: 1 },
      { slow: 2, fast: 3 },
    ],
    [
      "comfy_run",
      { success: 2, comfy_error: 1, write_error: 1, skipped: 3, read_error: 1 },
      { slow: 4, fast: 4 },
    ],
    [
      "verify_captions",
      { success: 2, issues_found: 1, api_error: 1, parse_error: 1, no_caption: 2 },
      { slow: 4, fast: 2 },
    ],
    [
      "auto_caption",
      { success: 2, too_short: 1, frame_error: 1, skipped_long: 1, no_caption: 1 },
      { slow: 4, fast: 2 },
    ],
    [
      "edit_captions",
      { success: 1, unchanged: 1, rejected: 1, api_error: 1, no_caption: 2 },
      { slow: 4, fast: 2 },
    ],
  ] as const)("splits %s into slow and fast files", (jobType, stats, expected) => {
    expect(jobTimingCounts(makeJob({ job_type: jobType, stats }))).toEqual(expected);
  });

  it("estimates an images-only watermark before any video has finished", () => {
    const job = makeJob({
      job_type: "watermark",
      processed: 4,
      total: 10,
      started_at: "2026-01-01T12:00:00.000Z",
      stats: { success: 4, image_success: 4 },
    });

    expect(jobRemainingSeconds(job, Date.parse("2026-01-01T12:00:08.000Z"))).toBe(12);
  });

  it("keeps estimating while a model job has only skipped files behind it", () => {
    const job = makeJob({
      job_type: "auto_caption",
      processed: 4,
      total: 10,
      started_at: "2026-01-01T12:00:00.000Z",
      stats: { skipped_long: 4 },
    });

    expect(jobRemainingTimeLabel(job, Date.parse("2026-01-01T12:00:08.000Z"))).toBe(
      "Estimating...",
    );
  });

  it("does not let skipped images drag the estimate down", () => {
    const startedAt = new Date("2026-01-01T12:00:00.000Z").toISOString();
    const job = makeJob({
      status: "running",
      processed: 9,
      total: 10,
      started_at: startedAt,
      stats: {
        skipped_long: 8,
        success: 1,
      },
    });

    const nowMs = Date.parse("2026-01-01T12:01:02.000Z");
    expect(jobRemainingSeconds(job, nowMs)).toBe(60);
    expect(jobRemainingTimeLabel(job, nowMs)).toBe("~1 min left");
  });

  it("classifies quick batches as skipped work", () => {
    expect(classifyProcessedBatch(8, 1200)).toEqual({ slow: 0, fast: 8 });
    expect(classifyProcessedBatch(1, 45000)).toEqual({ slow: 1, fast: 0 });
  });

  it("uses tracker samples when live stats are not available yet", () => {
    const startedAt = new Date("2026-01-01T12:00:00.000Z").toISOString();
    const job = makeJob({
      status: "running",
      processed: 9,
      total: 10,
      started_at: startedAt,
      stats: {},
    });

    let tracker = createJobTimingTracker(job.id);
    tracker = updateJobTimingTracker(
      tracker,
      makeJob({ ...job, processed: 8 }),
      Date.parse("2026-01-01T12:00:02.000Z"),
    );
    tracker = updateJobTimingTracker(tracker, job, Date.parse("2026-01-01T12:01:02.000Z"));

    const nowMs = Date.parse("2026-01-01T12:01:02.000Z");
    expect(jobRemainingSeconds(job, nowMs, tracker)).toBe(60);
  });

  it("shows estimating while the first file is still processing", () => {
    const job = makeJob({
      status: "running",
      processed: 0,
      total: 10,
      started_at: new Date("2026-01-01T12:00:00.000Z").toISOString(),
    });

    expect(jobRemainingTimeLabel(job, Date.parse("2026-01-01T12:00:30.000Z"))).toBe(
      "Estimating...",
    );
  });

  it("returns null for completed jobs", () => {
    expect(
      jobRemainingTimeLabel(makeJob({ status: "completed", processed: 10, total: 10 })),
    ).toBeNull();
  });

  it("estimates single-item and first-item ComfyUI runs from live WebSocket step pace", () => {
    const updatedAt = "2026-01-01T12:00:30.000Z";
    const single = makeJob({
      job_type: "comfy_run",
      generates: true,
      processed: 0,
      total: 1,
      started_at: "2026-01-01T12:00:00.000Z",
      step: 2,
      steps: 20,
      seconds_per_step: 2,
      step_updated_at: updatedAt,
    });
    expect(jobRemainingSeconds(single, Date.parse(updatedAt))).toBe(36);
    expect(jobRemainingTimeLabel(single, Date.parse("2026-01-01T12:00:31.000Z"))).toBe("~35s left");

    // On step 1 before pace is measured, stays in Estimating instead of counting model load.
    expect(
      jobRemainingTimeLabel(
        makeJob({ ...single, step: 1, seconds_per_step: null }),
        Date.parse(updatedAt),
      ),
    ).toBe("Estimating...");

    // Multi-item batch on item 1 projects the remaining 4 items at steps * seconds_per_step.
    const batch = makeJob({ ...single, total: 5 });
    expect(jobRemainingSeconds(batch, Date.parse(updatedAt))).toBe(36 + 4 * 40);
  });

  it("counts down smoothly during items 2..N without inflating upward between steps", () => {
    const job = makeJob({
      job_type: "comfy_run",
      generates: true,
      processed: 1,
      total: 5,
      stats: { success: 1 },
      started_at: "2026-01-01T12:00:00.000Z",
      step: 10,
      steps: 20,
      seconds_per_step: 2,
      step_updated_at: "2026-01-01T12:01:30.000Z",
    });

    // 90s elapsed across 1.5 effective items => 60s/item => 30s left on item 2 + 3 * 60s = 210s.
    const atStep = jobRemainingSeconds(job, Date.parse("2026-01-01T12:01:30.000Z"));
    const oneSecLater = jobRemainingSeconds(job, Date.parse("2026-01-01T12:01:31.000Z"));
    expect(atStep).toBe(210);
    expect(oneSecLater).toBe(209);
  });

  it("keeps live step pace as a floor when an earlier item failed quickly", () => {
    const job = makeJob({
      job_type: "comfy_run",
      processed: 1,
      total: 3,
      stats: { comfy_error: 1 },
      started_at: "2026-01-01T12:00:00.000Z",
      step: 2,
      steps: 20,
      seconds_per_step: 2,
      step_updated_at: "2026-01-01T12:00:06.000Z",
    });

    // Current item has 36s left + 1 future item at 40s = 76s, not dragged down by the 2s failure.
    expect(jobRemainingSeconds(job, Date.parse("2026-01-01T12:00:06.000Z"))).toBe(76);
  });

  it("uses pass-aware remaining and item durations for different-speed multi-pass workflows", () => {
    // Pass 1 = 20 steps @ 0.5s (10s), Pass 2 = 10 steps @ 3.0s (30s) -> total 30 steps, 40s/item.
    // On item 1 pass 2 step 2 (22/30), remaining is 24s and each future item is 40s (not 90s).
    const item1 = makeJob({
      job_type: "comfy_run",
      processed: 0,
      total: 3,
      started_at: "2026-01-01T12:00:00.000Z",
      step: 22,
      steps: 30,
      seconds_per_step: 3.0,
      step_updated_at: "2026-01-01T12:00:16.000Z",
      step_remaining_seconds: 24.0,
      step_item_seconds: 40.0,
    });
    expect(jobRemainingSeconds(item1, Date.parse("2026-01-01T12:00:16.000Z"))).toBe(104);
    // Smoothly ticks down 2s during the 3s step in flight.
    expect(jobRemainingSeconds(item1, Date.parse("2026-01-01T12:00:18.000Z"))).toBe(102);

    // Slow-then-fast on item 2: Pass 1 = 40 steps @ 2s (80s), Pass 2 = 40 steps @ 0.25s (10s),
    // plus 4s overhead (94s/item). At item 2 pass 1 step 20 (step 20/80, 40s into item 2):
    // timeShare = 40/90 -> wallSlowRate ~= 92.8s -> ~52s left on item 2 + 1 * 93s ~= 145s
    // (rather than naive 60 * 2s + 80 * 2s = 280s).
    const item2 = makeJob({
      job_type: "comfy_run",
      processed: 1,
      total: 3,
      stats: { success: 1 },
      started_at: "2026-01-01T12:00:00.000Z",
      step: 20,
      steps: 80,
      seconds_per_step: 2.0,
      step_updated_at: "2026-01-01T12:02:14.000Z",
      step_remaining_seconds: 50.0,
      step_item_seconds: 90.0,
    });
    const remaining = jobRemainingSeconds(item2, Date.parse("2026-01-01T12:02:14.000Z"));
    expect(remaining).toBeGreaterThanOrEqual(140);
    expect(remaining).toBeLessThanOrEqual(150);
  });
});

describe("elapsed time", () => {
  it("formats elapsed durations without rounding a run up to the next minute", () => {
    expect(formatElapsed(0.2)).toBe("<1s");
    expect(formatElapsed(45)).toBe("45s");
    expect(formatElapsed(65)).toBe("1 min 5s");
    expect(formatElapsed(120)).toBe("2 min");
    expect(formatElapsed(3599)).toBe("59 min 59s");
    expect(formatElapsed(3600)).toBe("1 hr");
    expect(formatElapsed(3720)).toBe("1 hr 2 min");
  });

  it("reports how long a completed job took", () => {
    const job = makeJob({
      status: "completed",
      processed: 10,
      total: 10,
      started_at: "2026-01-01T12:00:00.000Z",
      finished_at: "2026-01-01T12:02:30.000Z",
    });

    expect(jobElapsedSeconds(job)).toBe(150);
    expect(jobTimeLabel(job)).toBe("Took 2 min 30s");
  });

  it("reports elapsed time for cancelled and failed jobs too", () => {
    const cancelled = makeJob({
      status: "cancelled",
      processed: 4,
      started_at: "2026-01-01T12:00:00.000Z",
      finished_at: "2026-01-01T12:00:20.000Z",
    });
    const failed = makeJob({
      status: "failed",
      processed: 1,
      error: "boom",
      started_at: "2026-01-01T12:00:00.000Z",
      finished_at: "2026-01-01T12:00:05.000Z",
    });

    expect(jobTimeLabel(cancelled)).toBe("Took 20s");
    expect(jobTimeLabel(failed)).toBe("Took 5s");
  });

  it("falls back to created_at when a job was cancelled before it started", () => {
    const job = makeJob({
      status: "cancelled",
      processed: 0,
      created_at: "2026-01-01T12:00:00.000Z",
      started_at: null,
      finished_at: "2026-01-01T12:00:03.000Z",
    });

    expect(jobTimeLabel(job)).toBe("Took 3s");
  });

  it("reads zone-less timestamps written by the interrupted-job fallback as UTC", () => {
    const job = makeJob({
      status: "interrupted",
      processed: 2,
      started_at: "2026-01-01 12:00:00",
      finished_at: "2026-01-01 12:00:42",
    });

    expect(jobTimeLabel(job)).toBe("Took 42s");
  });

  it("shows nothing when a finished job has no timestamps to measure", () => {
    expect(jobTimeLabel(makeJob({ status: "completed", finished_at: null }))).toBeNull();
  });

  it("keeps showing the estimate while a job is still running", () => {
    const job = makeJob({
      status: "running",
      processed: 2,
      total: 10,
      started_at: "2026-01-01T12:00:00.000Z",
      stats: { success: 2 },
    });

    expect(jobTimeLabel(job, Date.parse("2026-01-01T12:01:00.000Z"))).toBe("~4 min left");
  });
});

describe("queuedFolderJobs", () => {
  it("lists the folder's queued jobs in the order they start", () => {
    const folder = "C:\\Photos";
    const later = makeJob({
      id: "later",
      folder,
      status: "queued",
      created_at: "2026-01-01T12:05:00.000Z",
    });
    const sooner = makeJob({
      id: "sooner",
      folder,
      status: "queued",
      created_at: "2026-01-01T12:00:00.000Z",
    });
    const running = makeJob({ id: "running", folder, status: "running" });
    const elsewhere = makeJob({ id: "elsewhere", folder: "C:\\Other", status: "queued" });

    expect(
      queuedFolderJobs([later, running, elsewhere, sooner], folder).map((entry) => entry.id),
    ).toEqual(["sooner", "later"]);
  });
});

describe("queueSpot", () => {
  it("returns null for non-queued jobs", () => {
    const running = makeJob({ id: "running", status: "running" });
    const completed = makeJob({ id: "done", status: "completed" });

    expect(queueSpot(running, [running, completed])).toBeNull();
    expect(queueSpot(completed, [running, completed])).toBeNull();
  });

  it("scopes positions to the same folder and links each queued job to the one ahead", () => {
    const folder = "C:\\Photos";
    const other = "C:\\Other";
    const running = makeJob({
      id: "running",
      folder,
      status: "running",
      created_at: "2026-01-01T12:00:00.000Z",
    });
    const first = makeJob({
      id: "first",
      folder,
      status: "queued",
      created_at: "2026-01-01T12:02:00.000Z",
    });
    const second = makeJob({
      id: "second",
      folder,
      status: "queued",
      created_at: "2026-01-01T12:03:00.000Z",
    });
    const otherRunning = makeJob({
      id: "other-running",
      folder: other,
      status: "running",
      created_at: "2026-01-01T11:55:00.000Z",
    });
    const otherQueued = makeJob({
      id: "other-queued",
      folder: other,
      status: "queued",
      created_at: "2026-01-01T12:01:00.000Z",
    });
    const jobs = [second, otherQueued, running, otherRunning, first];

    expect(queueSpot(first, jobs)).toEqual({ position: 1, waitsFor: running });
    expect(queueSpot(second, jobs)).toEqual({ position: 2, waitsFor: first });
    expect(queueSpot(otherQueued, jobs)).toEqual({ position: 1, waitsFor: otherRunning });
  });

  it("leaves waitsFor null for the first queued job when nothing is running in its folder", () => {
    const folder = "C:\\Photos";
    const otherRunning = makeJob({ id: "other-running", folder: "C:\\Other", status: "running" });
    const first = makeJob({
      id: "first",
      folder,
      status: "queued",
      created_at: "2026-01-01T12:00:00.000Z",
    });
    const second = makeJob({
      id: "second",
      folder,
      status: "queued",
      created_at: "2026-01-01T12:05:00.000Z",
    });
    const jobs = [second, otherRunning, first];

    expect(queueSpot(first, jobs)).toEqual({ position: 1, waitsFor: null });
    expect(queueSpot(second, jobs)).toEqual({ position: 2, waitsFor: first });
  });
});

describe("selectFolderJob", () => {
  it("shows the running job, not the newer job queued behind it", () => {
    const folder = "C:\\Photos\\Dataset";
    const running = makeJob({
      id: "running",
      folder,
      status: "running",
      created_at: "2026-01-01T12:00:00.000Z",
    });
    const queued = makeJob({
      id: "queued",
      folder,
      status: "queued",
      created_at: "2026-01-01T12:05:00.000Z",
    });

    expect(selectFolderJob([queued, running], folder)).toBe(running);
  });

  it("between two queued jobs, shows the one that starts next", () => {
    const folder = "C:\\Photos\\Dataset";
    const first = makeJob({
      id: "first",
      folder,
      status: "queued",
      created_at: "2026-01-01T12:00:00.000Z",
    });
    const second = makeJob({
      id: "second",
      folder,
      status: "queued",
      created_at: "2026-01-01T12:05:00.000Z",
    });

    expect(selectFolderJob([second, first], folder)).toBe(first);
  });

  it("prefers an active job over an older cancelled job for the same folder", () => {
    const folder = "C:\\Photos\\Dataset";
    const cancelled = makeJob({
      id: "job-cancelled",
      folder,
      status: "cancelled",
      processed: 5,
      total: 10,
      created_at: "2026-01-01T12:00:00.000Z",
    });
    const running = makeJob({
      id: "job-running",
      folder,
      status: "running",
      processed: 0,
      total: 10,
      created_at: "2026-01-01T12:05:00.000Z",
    });

    expect(selectFolderJob([cancelled, running], folder)).toBe(running);
    expect(selectFolderJob([running, cancelled], folder)).toBe(running);
  });

  it("returns the newest terminal job when no active job exists", () => {
    const folder = "C:\\Photos\\Dataset";
    const older = makeJob({
      id: "job-old",
      folder,
      status: "cancelled",
      processed: 2,
      total: 8,
      created_at: "2026-01-01T12:00:00.000Z",
    });
    const newer = makeJob({
      id: "job-new",
      folder,
      status: "completed",
      processed: 8,
      total: 8,
      created_at: "2026-01-01T13:00:00.000Z",
    });

    expect(selectFolderJob([older, newer], folder)).toBe(newer);
  });
});

describe("job severity presentation", () => {
  it("reads the warning the server composed rather than re-deriving one", () => {
    const job = makeJob({
      status: "completed",
      effective_status: "completed",
      warning: "1 file had no caption sidecar (.txt) and was skipped.",
    });

    expect(jobShowsWarningState(job)).toBe(true);
    expect(jobWarningMessage(job)).toBe("1 file had no caption sidecar (.txt) and was skipped.");
  });

  it("reads a clean completion as a success", () => {
    const job = makeJob({ status: "completed", effective_status: "completed" });

    expect(jobShowsWarningState(job)).toBe(false);
    expect(jobWarningMessage(job)).toBeNull();
  });

  it("follows the effective status when stats demoted a completed job", () => {
    const job = makeJob({
      status: "completed",
      effective_status: "failed",
      error: "Model server unavailable",
    });

    expect(jobShowsErrorState(job)).toBe(true);
    expect(jobErrorMessage(job)).toBe("Model server unavailable");
  });

  it("treats an interrupted job as an error state", () => {
    expect(
      jobShowsErrorState(makeJob({ status: "interrupted", effective_status: "interrupted" })),
    ).toBe(true);
  });
});
