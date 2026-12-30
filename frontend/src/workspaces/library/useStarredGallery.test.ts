import { act, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import * as starsApi from "@/entities/folder/stars";
import { starredKeys } from "@/entities/folder/starredQuery";
import { ServerEventsProvider } from "@/shared/events/ServerEventsProvider";
import type { StarredResponse } from "@/shared/types";
import { installFakeEventSource } from "@/test/fakeEventSource";
import { HOME_PATH, mediaItem } from "@/test/fixtures";
import { queryWrapper } from "@/test/queryClient";
import { useStarredGallery } from "./useStarredGallery";

const starredListing: StarredResponse = {
  items: [
    mediaItem("sunset.png", HOME_PATH, { file: { starred_at: "2026-01-02T03:04:05+00:00" } }),
  ],
  unavailable_count: 0,
};

function renderStarred() {
  const { client, wrapper: Queries } = queryWrapper();
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(Queries, null, createElement(ServerEventsProvider, null, children));

  const view = renderHook(() => useStarredGallery(true), { wrapper });
  return { ...view, client };
}

describe("useStarredGallery", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps refreshing false on silent background star updates and sets it for explicit refresh", async () => {
    const stream = installFakeEventSource();
    vi.spyOn(starsApi, "fetchStarred").mockResolvedValueOnce(starredListing);

    const { result, client } = renderStarred();
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.refreshing).toBe(false);

    let resolveBackground: ((value: StarredResponse) => void) | undefined;
    vi.spyOn(starsApi, "fetchStarred").mockImplementationOnce(
      () => new Promise((resolve) => (resolveBackground = resolve)),
    );

    act(() => stream.push({ type: "stars" }));
    await waitFor(() =>
      expect(client.getQueryState(starredKeys.listing)?.fetchStatus).toBe("fetching"),
    );
    expect(result.current.refreshing).toBe(false);

    await act(async () => {
      resolveBackground?.(starredListing);
    });
    await waitFor(() =>
      expect(client.getQueryState(starredKeys.listing)?.fetchStatus).toBe("idle"),
    );

    let resolveManual: ((value: StarredResponse) => void) | undefined;
    vi.spyOn(starsApi, "fetchStarred").mockImplementationOnce(
      () => new Promise((resolve) => (resolveManual = resolve)),
    );

    act(() => {
      void result.current.refresh();
    });
    await waitFor(() => expect(result.current.refreshing).toBe(true));

    await act(async () => {
      resolveManual?.(starredListing);
    });
    await waitFor(() => expect(result.current.refreshing).toBe(false));
  });
});
