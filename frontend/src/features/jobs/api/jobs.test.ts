import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const { requestJsonMock } = vi.hoisted(() => ({
  requestJsonMock: vi.fn<typeof requestJson>(),
}));

vi.mock("@/shared/api/http", () => ({
  requestJson: requestJsonMock,
}));

import { fetchJobs } from "./jobs";
import type { requestJson } from "@/shared/api/http";

describe("jobs API", () => {
  afterEach(() => {
    requestJsonMock.mockReset();
  });

  it("fetches jobs with the default limit", async () => {
    requestJsonMock.mockResolvedValue({ jobs: [], active_count: 0, total: 0 });

    await fetchJobs();

    expect(requestJsonMock).toHaveBeenCalledWith("/api/jobs?limit=100", { signal: undefined });
  });

  it("fetches a filtered page of history", async () => {
    requestJsonMock.mockResolvedValue({ jobs: [], active_count: 0, total: 0 });

    await fetchJobs({
      limit: 50,
      offset: 50,
      jobTypes: ["watermark", "strip_metadata"],
      status: "stopped",
      folder: "C:\\Photos",
    });

    expect(requestJsonMock).toHaveBeenCalledWith(
      "/api/jobs?limit=50&offset=50&job_type=watermark&job_type=strip_metadata&status=stopped" +
        "&folder=C%3A%5CPhotos",
      { signal: undefined },
    );
  });
});
