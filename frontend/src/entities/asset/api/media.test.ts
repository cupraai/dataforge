import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { deleteSelectedMedia } from "./media";
import { requestJson } from "@/shared/api/http";
import type { postJson } from "@/shared/api/http";

vi.mock("@/shared/api/http", () => ({
  requestJson: vi.fn<typeof requestJson>(),
  postJson: vi.fn<typeof postJson>(),
}));

const requestJsonMock = vi.mocked(requestJson);

describe("deleteSelectedMedia", () => {
  beforeEach(() => {
    requestJsonMock.mockReset();
  });

  it("deletes each path and returns successes and failures separately", async () => {
    requestJsonMock.mockImplementation(async (url: string) => {
      if (url.includes("beach.jpg")) {
        throw new Error("Permission denied");
      }

      return {
        path: decodeURIComponent(url.split("path=")[1] ?? ""),
        deleted: ["file"],
      };
    });

    const result = await deleteSelectedMedia([
      "C:\\Photos\\sunset.png",
      "C:\\Photos\\beach.jpg",
      "C:\\Photos\\lake.png",
    ]);

    expect(requestJsonMock).toHaveBeenCalledTimes(3);
    expect(result.succeeded).toEqual(["C:\\Photos\\sunset.png", "C:\\Photos\\lake.png"]);
    expect(result.failed).toEqual([{ path: "C:\\Photos\\beach.jpg", error: expect.any(Error) }]);
  });
});
