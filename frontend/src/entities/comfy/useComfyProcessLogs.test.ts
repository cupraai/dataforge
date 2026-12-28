import { act, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import * as comfyLogsApi from "@/entities/comfy/comfyLogs";
import { advanceFakeClock } from "@/test/timers";
import { job } from "@/test/fixtures";
import { COMFY_LOG_POLL_MS as POLL_MS, useComfyProcessLogs } from "./useComfyProcessLogs";
import { renderHookWithQueryClient } from "@/test/queryClient";

function logs(lines: string[]) {
  return { lines, available: true };
}

function comfyJob(overrides = {}) {
  return job({ job_type: "comfy_run", status: "running", ...overrides });
}

/** Mount and advance under one fake clock: restoring real timers drops pending polls. */
async function withFakeClock(run: (tick: (ms: number) => Promise<void>) => Promise<void>) {
  vi.useFakeTimers();
  try {
    await run(async (ms) => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    });
  } finally {
    vi.useRealTimers();
  }
}

describe("useComfyProcessLogs", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("reads ComfyUI's output while its own job runs", async () => {
    const fetchMock = vi.spyOn(comfyLogsApi, "fetchComfyLogs").mockResolvedValue(logs(["Phase 3"]));
    const { result } = renderHookWithQueryClient(() => useComfyProcessLogs(comfyJob()));

    await waitFor(() => expect(result.current?.lines).toEqual(["Phase 3"]));
    expect(fetchMock).toHaveBeenCalled();
  });

  it("stays quiet for a job ComfyUI is not running", async () => {
    const fetchMock = vi.spyOn(comfyLogsApi, "fetchComfyLogs").mockResolvedValue(logs(["x"]));
    const { result } = renderHookWithQueryClient(() =>
      useComfyProcessLogs(job({ job_type: "auto_caption" })),
    );

    await advanceFakeClock(POLL_MS * 2);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current).toBeNull();
  });

  it("stops once the job is no longer active", async () => {
    const fetchMock = vi.spyOn(comfyLogsApi, "fetchComfyLogs").mockResolvedValue(logs(["x"]));
    renderHookWithQueryClient(() => useComfyProcessLogs(comfyJob({ status: "completed" })));

    await advanceFakeClock(POLL_MS * 2);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not poll for queued ComfyUI jobs and does poll for running showcase jobs", async () => {
    const fetchMock = vi
      .spyOn(comfyLogsApi, "fetchComfyLogs")
      .mockResolvedValue(logs(["Showcase"]));
    renderHookWithQueryClient(() => useComfyProcessLogs(comfyJob({ status: "queued" })));

    await advanceFakeClock(POLL_MS * 2);
    expect(fetchMock).not.toHaveBeenCalled();

    const { result } = renderHookWithQueryClient(() =>
      useComfyProcessLogs(job({ job_type: "comfy_showcase", status: "running" })),
    );
    await waitFor(() => expect(result.current?.lines).toEqual(["Showcase"]));
  });

  it("never runs two reads at once", async () => {
    // Chained off the response, so a slow ComfyUI backs the poll off instead of queueing at it.
    const fetchMock = vi
      .spyOn(comfyLogsApi, "fetchComfyLogs")
      .mockReturnValue(new Promise(() => {}));
    renderHookWithQueryClient(() => useComfyProcessLogs(comfyJob()));

    await advanceFakeClock(POLL_MS * 3);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("replaces the output rather than appending to it", async () => {
    const fetchMock = vi
      .spyOn(comfyLogsApi, "fetchComfyLogs")
      .mockResolvedValueOnce(logs(["first"]))
      .mockResolvedValue(logs(["second"]));

    await withFakeClock(async (tick) => {
      const { result } = renderHookWithQueryClient(() => useComfyProcessLogs(comfyJob()));
      await tick(POLL_MS);
      // The query client hands the new answer to React over a few chained timer ticks.
      await tick(10);

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(result.current?.lines).toEqual(["second"]);
    });
  });

  it("keeps reading for as long as the job runs", async () => {
    const fetchMock = vi.spyOn(comfyLogsApi, "fetchComfyLogs").mockResolvedValue(logs(["x"]));

    await withFakeClock(async (tick) => {
      renderHookWithQueryClient(() => useComfyProcessLogs(comfyJob()));
      await tick(POLL_MS * 3);

      expect(fetchMock).toHaveBeenCalledTimes(4);
    });
  });

  it("keeps the last output when a read fails", async () => {
    const fetchMock = vi
      .spyOn(comfyLogsApi, "fetchComfyLogs")
      .mockResolvedValueOnce(logs(["kept"]))
      .mockRejectedValue(new Error("offline"));

    await withFakeClock(async (tick) => {
      const { result } = renderHookWithQueryClient(() => useComfyProcessLogs(comfyJob()));
      await tick(POLL_MS);

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(result.current?.lines).toEqual(["kept"]);
    });
  });

  it("drops the previous run's output when the job changes", async () => {
    // Stale text under a fresh job would read as progress.
    vi.spyOn(comfyLogsApi, "fetchComfyLogs").mockReturnValue(new Promise(() => {}));
    const { result, rerender } = renderHookWithQueryClient(
      (current) => useComfyProcessLogs(current),
      {
        initialProps: comfyJob({ id: "job-1" }),
      },
    );

    rerender(comfyJob({ id: "job-2" }));

    expect(result.current).toBeNull();
  });

  it("stops reading once unmounted", async () => {
    const fetchMock = vi.spyOn(comfyLogsApi, "fetchComfyLogs").mockResolvedValue(logs(["x"]));

    await withFakeClock(async (tick) => {
      const { unmount } = renderHookWithQueryClient(() => useComfyProcessLogs(comfyJob()));
      await tick(0);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      unmount();
      await tick(POLL_MS * 3);

      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });
});
