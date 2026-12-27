import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { fetchTrainingLoss } from "@/entities/operation/api/externalJobs";
import type { TrainingLossPoint } from "@/shared/types";
import { externalJob } from "@/test/fixtures";
import { renderHookWithQueryClient } from "@/test/queryClient";
import { useExternalTrainingLoss } from "./useTrainingLoss";

vi.mock("@/entities/operation/api/externalJobs", () => ({
  fetchTrainingLoss: vi.fn<typeof fetchTrainingLoss>(),
}));

const fetchLoss = vi.mocked(fetchTrainingLoss);

const POINTS: TrainingLossPoint[] = [
  { step: 10, loss: 0.2 },
  { step: 20, loss: 0.15 },
];

afterEach(() => {
  vi.useRealTimers();
});

describe("useExternalTrainingLoss", () => {
  it("keeps the graph it has when a poll finds the trainer unreachable", async () => {
    vi.useFakeTimers();
    fetchLoss
      .mockResolvedValueOnce({ points: POINTS, available: true })
      .mockResolvedValue({ points: [], available: false });

    const { result } = renderHookWithQueryClient(
      () => useExternalTrainingLoss(externalJob({ provider: "fizgig" })),
      {},
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(result.current).toEqual(POINTS);

    // Past the next poll but short of the one after, so its answer has rendered.
    await vi.advanceTimersByTimeAsync(11000);
    expect(fetchLoss).toHaveBeenCalledTimes(2);
    expect(result.current).toEqual(POINTS);
  });

  it("draws nothing while an unreachable trainer has sent no graph yet", async () => {
    vi.useFakeTimers();
    fetchLoss.mockResolvedValue({ points: [], available: false });

    const { result } = renderHookWithQueryClient(() => useExternalTrainingLoss(externalJob()), {});
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchLoss).toHaveBeenCalledOnce();
    expect(result.current).toEqual([]);
  });

  it("asks nothing for a run that only waits in the queue", () => {
    const { result } = renderHookWithQueryClient(
      () => useExternalTrainingLoss(externalJob({ status: "queued" })),
      {},
    );

    expect(result.current).toEqual([]);
    expect(fetchLoss).not.toHaveBeenCalled();
  });
});
