import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const { requestJsonMock } = vi.hoisted(() => ({
  requestJsonMock: vi.fn<typeof requestJson>(),
}));

vi.mock("@/shared/api/http", () => ({
  requestJson: requestJsonMock,
}));

import { importFiles } from "./files";
import type { requestJson } from "@/shared/api/http";

describe("files API", () => {
  afterEach(() => {
    requestJsonMock.mockReset();
  });

  it("uploads files with overwrite flag", async () => {
    requestJsonMock.mockResolvedValue({ copied: ["a.png"], skipped: [], rejected: [] });
    const file = new File(["bytes"], "a.png", { type: "image/png" });

    await importFiles("C:\\Photos", [file], true);

    const [url, init] = requestJsonMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/files/import?path=C%3A%5CPhotos&overwrite=true");
    expect(init.method).toBe("POST");
    expect(init.body).toBeInstanceOf(FormData);
  });
});
