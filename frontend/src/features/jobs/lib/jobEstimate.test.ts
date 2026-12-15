import { describe, expect, it } from "vite-plus/test";
import { job } from "@/test/fixtures";
import type { Job } from "@/shared/types";
import { estimateLabel, estimateSeconds, secondsPerFile } from "./jobEstimate";

const START = Date.parse("2026-01-01T10:00:00Z");

/** A completed run of `files` files that took `seconds`, finishing `ago` minutes before noon. */
function run(files: number, seconds: number, ago = 0, overrides: Partial<Job> = {}): Job {
  const finished = START - ago * 60_000;
  return job({
    id: `run-${files}-${seconds}-${ago}`,
    job_type: "resize",
    status: "completed",
    processed: files,
    total: files,
    started_at: new Date(finished - seconds * 1000).toISOString(),
    finished_at: new Date(finished).toISOString(),
    ...overrides,
  });
}

describe("secondsPerFile", () => {
  it("takes the median pace of the last five completed runs of the type", () => {
    const jobs = [
      run(10, 20, 1),
      run(10, 40, 2),
      run(10, 30, 3),
      run(10, 10, 4),
      run(10, 50, 5),
      // Older than the five above, so it no longer counts.
      run(10, 1000, 6),
      run(10, 9999, 0, { job_type: "strip_metadata" }),
      run(10, 9999, 0, { status: "failed" }),
      run(1, 9999),
    ];

    expect(secondsPerFile(jobs, { jobType: "resize" })).toBe(3);
  });

  it("matches ComfyUI runs on their preset and whether they generate", () => {
    const comfy = { job_type: "comfy_run" as const, workflow: "upscale" };
    const jobs = [
      run(4, 40, 1, comfy),
      run(4, 400, 2, { ...comfy, workflow: "restore" }),
      run(4, 4000, 3, { ...comfy, generates: true }),
    ];

    expect(
      secondsPerFile(jobs, { jobType: "comfy_run", preset: "upscale", generates: false }),
    ).toBe(10);
    expect(secondsPerFile(jobs, { jobType: "comfy_run", preset: "missing" })).toBeNull();
  });
});

describe("estimateSeconds", () => {
  const history = [run(10, 20), run(10, 600, 1, { job_type: "auto_caption" })];

  it("multiplies the pace by the files in scope", () => {
    expect(estimateSeconds(history, { jobType: "resize" }, 30, [], START)).toBe(60);
  });

  it("adds what is left of the jobs ahead, a running one at its own pace", () => {
    const running = job({
      id: "running",
      job_type: "auto_caption",
      status: "running",
      processed: 2,
      total: 6,
      started_at: new Date(START - 100_000).toISOString(),
    });
    const queued = job({ id: "queued", job_type: "resize", status: "queued", total: 5 });

    // 30 s for this run, 4 files at 50 s, then 5 files at 2 s.
    expect(estimateSeconds(history, { jobType: "resize" }, 15, [running, queued], START)).toBe(240);
  });

  it("gives up without history for this run or a job ahead", () => {
    const unknown = job({ id: "q", job_type: "watermark", status: "queued", total: 5 });

    expect(estimateSeconds(history, { jobType: "watermark" }, 5, [], START)).toBeNull();
    expect(estimateSeconds(history, { jobType: "resize" }, 5, [unknown], START)).toBeNull();
  });
});

describe("estimateLabel", () => {
  it("reads as a rough duration", () => {
    expect(estimateLabel(600)).toBe("about 10 min");
    expect(estimateLabel(null)).toBeUndefined();
  });
});
