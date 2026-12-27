import { waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { fetchTrainingSamples } from "@/entities/operation/api/externalJobs";
import type { TrainingSamplesResponse } from "@/shared/types";
import { externalJob } from "@/test/fixtures";
import { renderHookWithQueryClient } from "@/test/queryClient";
import { useExternalTrainingSamples } from "./useTrainingSamples";

vi.mock("@/entities/operation/api/externalJobs", () => ({
  fetchTrainingSamples: vi.fn<typeof fetchTrainingSamples>(),
}));

const fetchSamples = vi.mocked(fetchTrainingSamples);

const SAMPLE_PATH = "C:\\AI-Toolkit\\output\\sample_train_v1\\samples\\1__000000500_0.jpg";

function sampleResponse(prompt = "a mountain lake"): TrainingSamplesResponse {
  return {
    samples: [{ path: SAMPLE_PATH, name: "1__000000500_0.jpg", prompt }],
    unit: "step",
    position: 500,
    available: true,
  };
}

afterEach(() => {
  vi.clearAllMocks();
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
