import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { requestJsonMock } = vi.hoisted(() => ({
  requestJsonMock: vi.fn<typeof requestJson>(),
}));

vi.mock("@/shared/api/http", () => ({
  requestJson: requestJsonMock,
}));

import { fetchTrainingLoss, fetchTrainingSamples, stopExternalJob } from "./externalJobs";
import type { requestJson } from "@/shared/api/http";

describe("externalJobs API", () => {
  beforeEach(() => {
    requestJsonMock.mockReset();
  });

  it("asks the job's own trainer to stop it, escaping the id", async () => {
    requestJsonMock.mockResolvedValue({ success: true, message: "Job stopped." });

    await stopExternalJob({ provider: "fizgig", id: "queue:abc" });

    expect(requestJsonMock).toHaveBeenCalledWith("/api/external/fizgig/jobs/queue%3Aabc/stop", {
      method: "POST",
    });
  });

  it("escapes the training name when fetching samples", async () => {
    requestJsonMock.mockResolvedValue({
      samples: [],
      unit: "step",
      position: null,
      available: true,
    });

    await fetchTrainingSamples("ai_toolkit", "sample train v1");

    expect(requestJsonMock).toHaveBeenCalledWith(
      "/api/external/ai_toolkit/training/sample%20train%20v1/samples",
      { signal: undefined },
    );
  });

  it("escapes the training name when fetching its loss", async () => {
    requestJsonMock.mockResolvedValue({ points: [], available: true });

    await fetchTrainingLoss("fizgig", "sample train v1");

    expect(requestJsonMock).toHaveBeenCalledWith(
      "/api/external/fizgig/training/sample%20train%20v1/loss",
      { signal: undefined },
    );
  });
});
