import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { Job } from "@/shared/types";
import { useJobTimeLabel } from "./useJobTimeLabel";

const START_MS = Date.parse("2026-01-01T12:00:00.000Z");

function makeJob(overrides: Partial<Job> = {}): Job {
  return {
    generates: false,
    finished_cleanly: false,
    undoable: false,
    id: "job-1",
    folder: "C:\\Photos",
    folder_name: "Photos",
    job_type: "auto_caption",
    status: "running",
    effective_status: "running",
    total: 10,
    processed: 2,
    current_file: null,
    current_name: null,
    stats: { success: 2 },
    error: null,
    created_at: "2026-01-01T12:00:00.000Z",
    revision: 1,
    started_at: "2026-01-01T12:00:00.000Z",
    finished_at: null,
    ...overrides,
  };
}

describe("useJobTimeLabel", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(START_MS);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns null without a job", () => {
    const { result } = renderHook(() => useJobTimeLabel(null));
    expect(result.current).toBeNull();
  });

  it("re-estimates the remaining time as the clock advances", () => {
    const job = makeJob();
    const { result } = renderHook(() => useJobTimeLabel(job));

    const initialLabel = result.current;
    expect(initialLabel).toMatch(/left$/);

    act(() => {
      vi.advanceTimersByTime(60_000);
    });

    // The estimate tracks wall-clock time even though the job payload never changed.
    expect(result.current).toBe("~4 min left");
    expect(result.current).not.toBe(initialLabel);
  });

  it("stops ticking once the job is no longer active", () => {
    const clearInterval = vi.spyOn(window, "clearInterval");

    const { rerender } = renderHook((job: Job) => useJobTimeLabel(job), {
      initialProps: makeJob(),
    });

    rerender(makeJob({ status: "cancelled", finished_at: "2026-01-01T12:00:10.000Z" }));

    expect(clearInterval).toHaveBeenCalled();

    const callsBefore = clearInterval.mock.calls.length;
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    // A settled job schedules no further intervals, so nothing new gets torn down.
    expect(clearInterval.mock.calls.length).toBe(callsBefore);

    clearInterval.mockRestore();
  });

  it("counts down smoothly between ComfyUI step ticks on item 1", () => {
    const comfy = makeJob({
      job_type: "comfy_run",
      generates: true,
      processed: 0,
      total: 1,
      stats: {},
      step: 5,
      steps: 20,
      seconds_per_step: 2,
      step_updated_at: "2026-01-01T12:00:00.000Z",
    });
    const { result } = renderHook(() => useJobTimeLabel(comfy));
    expect(result.current).toBe("~30s left");

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(result.current).toBe("~29s left");
  });
});
