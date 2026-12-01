import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { requestJsonMock } = vi.hoisted(() => ({
  requestJsonMock: vi.fn<typeof requestJson>(),
}));

vi.mock("@/shared/api/http", () => ({
  requestJson: requestJsonMock,
}));

import {
  fetchExternalJobs,
  fetchTrainingLoss,
  fetchTrainingSamples,
  stopExternalJob,
} from "./externalJobs";
import type { requestJson } from "@/shared/api/http";

describe("externalJobs API", () => {
  beforeEach(() => {
    requestJsonMock.mockReset();
  });

  it("fetches every trainer's active jobs", async () => {
    requestJsonMock.mockResolvedValue({ jobs: [], trainers: [], active_count: 0, revision: 1 });

    await fetchExternalJobs();

    expect(requestJsonMock).toHaveBeenCalledWith("/api/external/jobs", {
      signal: undefined,
    });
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
