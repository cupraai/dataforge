import type { ReactNode } from "react";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { folderKeys } from "@/entities/folder/folderQuery";
import type * as StarsApi from "@/entities/folder/stars";
import { updateStars } from "@/entities/folder/stars";
import { starredKeys } from "@/entities/folder/starredQuery";
import { AppProviders } from "@/test/AppProviders";
import { HOME_PATH, homeFolder, mediaItem, VACATION_PATH } from "@/test/fixtures";
import { createTestQueryClient } from "@/test/queryClient";
import type { FolderResponse, GalleryItem, StarredResponse } from "@/shared/types";
import { useStarActions } from "./useStarActions";
import { installMockBackend } from "@/test/mockBackend";

vi.mock("@/entities/folder/stars", async (importOriginal) => ({
  ...(await importOriginal<typeof StarsApi>()),
  updateStars: vi.fn<typeof updateStars>(),
}));

const updateMock = vi.mocked(updateStars);
const EARLIER = "2026-01-02T03:04:05+00:00";
const SERVER_TIME = "2026-02-03T04:05:06+00:00";

const beach = mediaItem("beach.jpg", HOME_PATH);
const lake = mediaItem("lake.png", VACATION_PATH, { file: { starred_at: EARLIER } });

function setup(starredView = false) {
  const client = createTestQueryClient();
  client.setQueryData<FolderResponse>(folderKeys.folder(HOME_PATH), {
    ...homeFolder,
    items: [beach],
  });
  client.setQueryData<StarredResponse>(starredKeys.listing, {
    items: [lake],
    unavailable_count: 0,
  });
  const hook = renderHook(() => useStarActions({ starredView, selectedItems: [] }), {
    wrapper: ({ children }) => <AppProviders client={client}>{children}</AppProviders>,
  });
  const folderItem = () =>
    client.getQueryData<FolderResponse>(folderKeys.folder(HOME_PATH))?.items[0];
  const starredPaths = () =>
    client
      .getQueryData<StarredResponse>(starredKeys.listing)
      ?.items.map((entry) => entry.file.path);
  return { ...hook, client, folderItem, starredPaths };
}

beforeEach(() => {
  installMockBackend();
});

describe("useStarActions", () => {
  beforeEach(() => {
    updateMock.mockReset();
  });

  it("stars a file in its folder's listing at once and then takes the server's answer", async () => {
    let answer!: (value: Awaited<ReturnType<typeof updateStars>>) => void;
    updateMock.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { result, folderItem } = setup();

    act(() => result.current.toggleStar(beach));

    const planned = folderItem()?.file.starred_at;
    expect(planned).toEqual(expect.any(String));
    expect(updateMock).toHaveBeenCalledWith([{ path: beach.file.path, starred_at: planned }]);
    await act(async () =>
      answer({ stars: [{ path: beach.file.path, starred_at: SERVER_TIME }], failed: [] }),
    );
    expect(folderItem()?.file.starred_at).toBe(SERVER_TIME);
  });

  it("puts the star back as it was when the request fails", async () => {
    updateMock.mockRejectedValue(new Error("offline"));
    const { result, folderItem } = setup();

    await act(async () => result.current.toggleStar(beach));

    expect(folderItem()?.file.starred_at ?? null).toBeNull();
    expect(await screen.findByText(/Could not star beach\.jpg/)).toBeInTheDocument();
  });

  it("drops an unstarred file from the Starred gallery, and Undo brings it back with its time", async () => {
    updateMock.mockImplementation(async (stars) => ({ stars, failed: [] }));
    const user = userEvent.setup();
    const { result, starredPaths, client } = setup(true);

    await act(async () => result.current.toggleStar(lake));

    expect(starredPaths()).toEqual([]);
    await user.click(await screen.findByRole("button", { name: "Undo" }));

    await waitFor(() =>
      expect(updateMock).toHaveBeenLastCalledWith([{ path: lake.file.path, starred_at: EARLIER }]),
    );
    const restored = client.getQueryData<StarredResponse>(starredKeys.listing)?.items;
    expect(restored?.map((entry: GalleryItem) => [entry.file.path, entry.file.starred_at])).toEqual(
      [[lake.file.path, EARLIER]],
    );
  });

  it("recounts the parent of a starred file only when folder cards show starred files", async () => {
    updateMock.mockImplementation(async (stars) => ({ stars, failed: [] }));
    const { result, client } = setup();
    const statsKey = folderKeys.stats(HOME_PATH, "starred");
    client.setQueryData(statsKey, []);

    client.setQueryData(folderKeys.coverOrder(HOME_PATH), "oldest");
    await act(async () =>
      result.current.toggleStar({ ...lake, file: { ...lake.file, starred_at: null } }),
    );
    expect(client.getQueryState(statsKey)?.isInvalidated).toBe(false);

    client.setQueryData(folderKeys.coverOrder(HOME_PATH), "starred");
    await act(async () => result.current.toggleStar(lake));
    expect(client.getQueryState(statsKey)?.isInvalidated).toBe(true);
  });

  it("stars only the files not starred yet", async () => {
    updateMock.mockResolvedValue({
      stars: [{ path: beach.file.path, starred_at: SERVER_TIME }],
      failed: [],
    });
    const { result } = setup();

    await act(() => result.current.setStarred([beach, lake], true));

    expect(updateMock).toHaveBeenCalledWith([
      { path: beach.file.path, starred_at: expect.any(String) },
    ]);
  });

  it("keeps the star a file had when the server refuses to change it", async () => {
    updateMock.mockResolvedValue({
      stars: [],
      failed: [{ path: beach.file.path, detail: "beach.jpg no longer exists" }],
    });
    const { result, folderItem } = setup();

    await act(async () => result.current.toggleStar(beach));

    expect(folderItem()?.file.starred_at ?? null).toBeNull();
    expect(await screen.findByText(/beach\.jpg no longer exists/)).toBeInTheDocument();
  });

  it("stars the whole selection, or unstars it once every file is starred", async () => {
    updateMock.mockImplementation(async (stars) => ({ stars, failed: [] }));
    const client = createTestQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AppProviders client={client}>{children}</AppProviders>
    );
    const mixed = renderHook(
      () => useStarActions({ starredView: false, selectedItems: [beach, lake] }),
      { wrapper },
    );
    expect(mixed.result.current.selectionStarred).toBe(false);
    await act(async () => mixed.result.current.starSelection());
    expect(updateMock).toHaveBeenLastCalledWith([
      { path: beach.file.path, starred_at: expect.any(String) },
    ]);

    const starred = renderHook(
      () => useStarActions({ starredView: false, selectedItems: [lake] }),
      { wrapper },
    );
    expect(starred.result.current.selectionStarred).toBe(true);
    await act(async () => starred.result.current.starSelection());
    expect(updateMock).toHaveBeenLastCalledWith([{ path: lake.file.path, starred_at: null }]);
  });
});
