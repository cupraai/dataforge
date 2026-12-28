import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const { requestJsonMock } = vi.hoisted(() => ({
  requestJsonMock: vi.fn<typeof requestJson>(),
}));

vi.mock("@/shared/api/http", () => ({
  requestJson: requestJsonMock,
}));

import { serverEventsTabId } from "@/shared/api/eventStream";
import { fetchFolder, fetchSubfolderStats } from "./folderContents";
import type { requestJson } from "@/shared/api/http";

/** Every folder request carries it: that is what registers this tab's interest. */
const tab = () => `tab=${serverEventsTabId()}`;

describe("folder API", () => {
  afterEach(() => {
    requestJsonMock.mockReset();
  });

  it("sends tab, optional path, prefetch flag, and abort signal for folder contents", async () => {
    requestJsonMock.mockResolvedValue({ folder: "C:\\Photos", items: [] });
    const controller = new AbortController();

    await fetchFolder();
    await fetchFolder("C:\\Photos\\Vacation", { prefetch: true, signal: controller.signal });

    expect(requestJsonMock).toHaveBeenNthCalledWith(1, `/api/folders/contents?${tab()}`, {
      signal: undefined,
    });
    expect(requestJsonMock).toHaveBeenNthCalledWith(
      2,
      `/api/folders/contents?path=C%3A%5CPhotos%5CVacation&${tab()}&prefetch=true`,
      { signal: controller.signal },
    );
  });

  it("fetches subfolder stats with the chosen cover mode", async () => {
    requestJsonMock.mockResolvedValue({ folder: "C:\\Photos", subfolders: [] });

    await fetchSubfolderStats("C:\\Photos", "starred");

    expect(requestJsonMock).toHaveBeenCalledWith(
      "/api/folders/subfolder-stats?path=C%3A%5CPhotos&cover=starred",
      { signal: undefined },
    );
  });
});
