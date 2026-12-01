import { waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { fetchTrainingSamples } from "@/features/jobs/api/externalJobs";
import { fetchJobResults } from "@/features/jobs/api/jobs";
import type { Job, TrainingSamplesResponse } from "@/shared/types";
import { externalJob } from "@/test/fixtures";
import { renderHookWithQueryClient } from "@/test/queryClient";
import { useExternalTrainingSamples, useTrainingSamples } from "./useTrainingSamples";

vi.mock("@/features/jobs/api/externalJobs", () => ({
  fetchTrainingSamples: vi.fn<typeof fetchTrainingSamples>(),
}));

vi.mock("@/features/jobs/api/jobs", () => ({
  fetchJobResults: vi.fn<typeof fetchJobResults>(),
}));

const fetchSamples = vi.mocked(fetchTrainingSamples);
const fetchResults = vi.mocked(fetchJobResults);

const SAMPLE_PATH = "C:\\AI-Toolkit\\output\\sample_train_v1\\samples\\1__000000500_0.jpg";

function trainingJob(overrides: Partial<Job> = {}): Job {
  return {
    workflow_edited: false,
    generates: false,
    undoable: false,
    id: "job-1",
    folder: "C:\\datasets\\landscapes",
    folder_name: "landscapes",
    job_type: "train_lora",
    external_ref: "sample_train_v1",
    status: "running",
    effective_status: "running",
    total: 1000,
    processed: 500,
    stats: { step: 500 },
    created_at: "2026-01-01T00:00:00.000Z",
    revision: 1,
    ...overrides,
  };
}

function sampleResponse(prompt = "a mountain lake"): TrainingSamplesResponse {
  return {
    samples: [{ path: SAMPLE_PATH, name: "1__000000500_0.jpg", prompt }],
    unit: "step",
    position: 500,
    available: true,
  };
}

function finishedResults() {
  fetchResults.mockResolvedValue([
    {
      path: SAMPLE_PATH,
      name: "1__000000500_0.jpg",
      status: "sample",
      description: "a mountain lake",
      shared_with: [],
    },
    { path: "C:\\other.txt", name: "other.txt", status: "skipped", shared_with: [] },
  ]);
}

afterEach(() => {
  vi.clearAllMocks();
});

beforeEach(() => {
  fetchResults.mockResolvedValue([]);
});

describe("useTrainingSamples", () => {
  it("polls AI-Toolkit while the job runs", async () => {
    vi.useFakeTimers();
    try {
      fetchSamples.mockResolvedValue(sampleResponse());

      renderHookWithQueryClient(() => useTrainingSamples(trainingJob()), {});

      expect(fetchSamples).toHaveBeenCalledExactlyOnceWith(
        "ai_toolkit",
        "sample_train_v1",
        expect.any(AbortSignal),
      );
      await vi.advanceTimersByTimeAsync(10000);
      expect(fetchSamples).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("dates the samples by the step AI-Toolkit took them at", async () => {
    fetchSamples.mockResolvedValue(sampleResponse());

    const { result } = renderHookWithQueryClient(() => useTrainingSamples(trainingJob()), {});

    await waitFor(() => expect(result.current.samples).toHaveLength(1));
    expect(result.current).toMatchObject({ unit: "step", position: 500 });
    expect(result.current.samples[0].prompt).toBe("a mountain lake");
  });

  it("fetches the final samples for a finished job instead of polling", async () => {
    finishedResults();

    const { result } = renderHookWithQueryClient(() =>
      useTrainingSamples(
        trainingJob({ status: "completed", processed: 1000, stats: { sample_step: 1000 } }),
      ),
    );

    await waitFor(() =>
      expect(result.current).toEqual({
        samples: [{ path: SAMPLE_PATH, name: "1__000000500_0.jpg", prompt: "a mountain lake" }],
        unit: "step",
        position: 1000,
      }),
    );
    expect(fetchResults).toHaveBeenCalledExactlyOnceWith("job-1", expect.any(AbortSignal));
    expect(fetchSamples).not.toHaveBeenCalled();
  });

  it("dates a stopped run's samples by the step they were taken at, not where it stopped", async () => {
    finishedResults();

    const { result } = renderHookWithQueryClient(() =>
      useTrainingSamples(
        trainingJob({ status: "cancelled", processed: 1130, stats: { sample_step: 1000 } }),
      ),
    );

    await waitFor(() => expect(result.current.samples).toHaveLength(1));
    expect(result.current.position).toBe(1000);
  });

  it("never fetches results while the run is still going", async () => {
    fetchSamples.mockResolvedValue(sampleResponse());

    renderHookWithQueryClient(() => useTrainingSamples(trainingJob()));

    await waitFor(() => expect(fetchSamples).toHaveBeenCalled());
    expect(fetchResults).not.toHaveBeenCalled();
  });

  it("shows no samples when a finished job's results are already pruned", async () => {
    fetchResults.mockRejectedValue(new Error("Job not found"));

    const { result } = renderHookWithQueryClient(() =>
      useTrainingSamples(trainingJob({ status: "completed", processed: 1000 })),
    );

    await waitFor(() => expect(fetchResults).toHaveBeenCalled());
    expect(result.current.samples).toEqual([]);
  });

  it("stays empty for jobs that are not training runs", () => {
    const { result } = renderHookWithQueryClient(() =>
      useTrainingSamples(trainingJob({ job_type: "auto_caption", external_ref: null })),
    );

    expect(result.current.samples).toEqual([]);
    expect(fetchSamples).not.toHaveBeenCalled();
  });

  it("survives an unreachable AI-Toolkit", async () => {
    fetchSamples.mockRejectedValue(new Error("offline"));

    const { result } = renderHookWithQueryClient(() => useTrainingSamples(trainingJob()), {});

    await waitFor(() => expect(fetchSamples).toHaveBeenCalled());
    expect(result.current.samples).toEqual([]);
  });
});

describe("useExternalTrainingSamples", () => {
  it("asks the run's own trainer, by the run's name", async () => {
    fetchSamples.mockResolvedValue({ ...sampleResponse(), unit: "epoch", position: 3 });

    const { result } = renderHookWithQueryClient(
      () => useExternalTrainingSamples(externalJob({ provider: "fizgig" })),
      {},
    );

    await waitFor(() => expect(result.current.samples).toHaveLength(1));
    expect(result.current).toMatchObject({ unit: "epoch", position: 3 });
    expect(fetchSamples).toHaveBeenCalledWith("fizgig", "sample_train_v1", expect.any(AbortSignal));
  });

  it("keeps polling for a run that is still working", async () => {
    vi.useFakeTimers();
    try {
      fetchSamples.mockResolvedValue(sampleResponse());

      renderHookWithQueryClient(
        () => useExternalTrainingSamples(externalJob({ status: "stopping" })),
        {},
      );

      await vi.advanceTimersByTimeAsync(10000);
      expect(fetchSamples).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks nothing for a run that only waits in the queue", () => {
    const { result } = renderHookWithQueryClient(
      () => useExternalTrainingSamples(externalJob({ status: "queued" })),
      {},
    );

    expect(result.current.samples).toEqual([]);
    expect(fetchSamples).not.toHaveBeenCalled();
  });

  it("clears the previous run's samples when the name changes", async () => {
    fetchSamples.mockResolvedValue(sampleResponse());

    const { result, rerender } = renderHookWithQueryClient(
      ({ name }: { name: string }) => useExternalTrainingSamples(externalJob({ name })),
      { initialProps: { name: "sample_train_v1" } },
    );

    await waitFor(() => expect(result.current.samples).toHaveLength(1));

    fetchSamples.mockReturnValue(new Promise(() => {}));
    rerender({ name: "sample_train_v2" });

    expect(result.current.samples).toEqual([]);
  });

  it("stays empty without a job", () => {
    const { result } = renderHookWithQueryClient(() => useExternalTrainingSamples(null), {});

    expect(result.current.samples).toEqual([]);
    expect(fetchSamples).not.toHaveBeenCalled();
  });
});
