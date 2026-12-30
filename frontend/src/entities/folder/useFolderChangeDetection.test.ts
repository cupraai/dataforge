import { act, renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import type { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import * as api from "@/entities/folder/api/folderContents";
import * as preferences from "@/entities/folder/folderPreferences";
import { folderKeys, folderQueryOptions } from "@/entities/folder/folderQuery";
import { ServerEventsProvider } from "@/shared/events/ServerEventsProvider";
import { ApiError } from "@/shared/api/http";
import type { FolderChangesResponse, FolderResponse } from "@/shared/types";
import { installFakeEventSource, type FakeStream } from "@/test/fakeEventSource";
import { homeFolder } from "@/test/fixtures";
import { queryWrapper } from "@/test/queryClient";
import {
  RELOAD_THROTTLE_MS,
  VISIBLE_POLL_MS,
  useFolderChangeDetection,
} from "./useFolderChangeDetection";

const PATH = homeFolder.path;
const held: FolderResponse = { ...homeFolder, revision: 10 };

function delta(revision: number): FolderChangesResponse {
  return {
    full: false,
    revision,
    changed: [],
    removed: [],
    stale_subfolders: [],
    orphaned_candidate_count: 0,
  };
}

function renderDetection({
  seed = true,
  paused = false,
}: { seed?: boolean; paused?: boolean } = {}) {
  const { client, wrapper: Queries } = queryWrapper();
  if (seed) client.setQueryData(folderKeys.folder(PATH), held);

  // The hook reads pushed folder events, so it needs the stream around it too.
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(Queries, null, createElement(ServerEventsProvider, null, children));

  const view = renderHook(
    ({ isPaused }: { isPaused: boolean }) => useFolderChangeDetection(PATH, isPaused),
    { wrapper, initialProps: { isPaused: paused } },
  );
  return { ...view, client };
}

const heldRevision = (client: QueryClient) =>
  client.getQueryData<FolderResponse>(folderKeys.folder(PATH))?.revision;

async function flush(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** Connecting re-reads every push-fed query; settle that first so it does not muddy counts. */
async function connect(stream: FakeStream) {
  await act(async () => {
    stream.open();
  });
  await flush();
  vi.mocked(api.fetchFolderChanges).mockClear();
}

describe("useFolderChangeDetection", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    vi.spyOn(api, "fetchFolderChanges").mockResolvedValue(delta(10));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("re-reads on a slow poll, asking what changed since the revision held (dropped event)", async () => {
    vi.mocked(api.fetchFolderChanges).mockResolvedValue(delta(12));
    const { client } = renderDetection();

    await flush(VISIBLE_POLL_MS);

    expect(api.fetchFolderChanges).toHaveBeenCalledExactlyOnceWith(
      PATH,
      10,
      expect.any(AbortSignal),
      false,
    );
    expect(heldRevision(client)).toBe(12);
  });

  it("checks at once when the tab becomes visible again", async () => {
    renderDetection();

    // Bubbles, as the browser's does: the query client listens on window.
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    await flush();

    expect(api.fetchFolderChanges).toHaveBeenCalledTimes(1);
  });

  describe("pushed folder events", () => {
    it("asks for the delta against the baseline held, not the pushed one (two tabs)", async () => {
      const stream = installFakeEventSource();
      const { client } = renderDetection();
      await connect(stream);
      vi.mocked(api.fetchFolderChanges).mockResolvedValue(delta(11));

      act(() => stream.push({ type: "folder", path: PATH, revision: 11 }));
      await flush();

      // Sending the pushed revision would make the server answer empty/full wrongly.
      expect(api.fetchFolderChanges).toHaveBeenCalledExactlyOnceWith(
        PATH,
        10,
        expect.any(AbortSignal),
        false,
      );
      expect(heldRevision(client)).toBe(11);
    });

    it("asks for nothing when the pushed revision is the one already held", async () => {
      const stream = installFakeEventSource();
      renderDetection();
      await connect(stream);

      act(() => stream.push({ type: "folder", path: PATH, revision: 10 }));
      await flush();

      expect(api.fetchFolderChanges).not.toHaveBeenCalled();
    });

    it("folds a burst of pushes into one more re-read at the end", async () => {
      const stream = installFakeEventSource();
      renderDetection();
      await connect(stream);

      act(() => stream.push({ type: "folder", path: PATH, revision: 11 }));
      await flush();
      act(() => stream.push({ type: "folder", path: PATH, revision: 12 }));
      act(() => stream.push({ type: "folder", path: PATH, revision: 13 }));
      await flush();
      expect(api.fetchFolderChanges).toHaveBeenCalledTimes(1);

      await flush(RELOAD_THROTTLE_MS);
      expect(api.fetchFolderChanges).toHaveBeenCalledTimes(2);
    });

    it("re-lists cleanly after a server restart resets revisions lower than held", async () => {
      const stream = installFakeEventSource();
      const { client } = renderDetection();
      const preRestart: FolderResponse = {
        ...homeFolder,
        revision: 500,
        subfolders: homeFolder.subfolders.map((entry) => ({
          ...entry,
          file_count: 7,
          captioned_count: 4,
          issue_count: 0,
        })),
      };
      client.setQueryData(folderKeys.folder(PATH), preRestart);
      await connect(stream);

      vi.mocked(api.fetchFolderChanges).mockResolvedValue({
        full: true,
        revision: 1,
        changed: [],
        removed: [],
        stale_subfolders: [],
        orphaned_candidate_count: 0,
      });
      vi.spyOn(preferences, "loadFolderContents").mockResolvedValue({
        ...homeFolder,
        revision: 1,
        // Real full listings omit subfolder counts until /subfolder-stats returns.
        subfolders: homeFolder.subfolders.map((entry) => ({
          ...entry,
          file_count: null,
          captioned_count: null,
          issue_count: null,
        })),
      });

      act(() => stream.push({ type: "folder", path: PATH, revision: 1 }));
      await flush();

      const updated = client.getQueryData<FolderResponse>(folderKeys.folder(PATH));
      expect(updated?.revision).toBe(1);
      // Old subfolder counts stay visible until the fresh stats query answers.
      expect(updated?.subfolders[0].file_count).toBe(7);
    });

    it("refreshes when a pushed folder event signals unreadable (revision: null)", async () => {
      const stream = installFakeEventSource();
      renderDetection();
      await connect(stream);

      act(() => stream.push({ type: "folder", path: PATH, revision: null }));
      await flush();

      expect(api.fetchFolderChanges).toHaveBeenCalledTimes(1);
    });

    it("checks a change pushed during the first listing once that listing lands", async () => {
      // The first listing is still in flight; the test lands it by hand.
      vi.spyOn(api, "fetchFolder").mockReturnValue(new Promise(() => {}));
      const stream = installFakeEventSource();
      const { client } = renderDetection({ seed: false });
      await connect(stream);

      act(() => stream.push({ type: "folder", path: PATH, revision: 11 }));
      await flush();
      expect(api.fetchFolderChanges).not.toHaveBeenCalled();

      act(() => {
        client.setQueryData(folderKeys.folder(PATH), held);
      });
      await flush();

      expect(api.fetchFolderChanges).toHaveBeenCalledTimes(1);
    });

    it("re-reads a folder that failed to load on any push that names it", async () => {
      const stream = installFakeEventSource();
      const { client } = renderDetection();
      await connect(stream);
      vi.mocked(api.fetchFolderChanges).mockRejectedValueOnce(
        new ApiError(404, "Folder not found", "folder_not_found"),
      );
      await flush(VISIBLE_POLL_MS);
      expect(client.getQueryState(folderKeys.folder(PATH))?.status).toBe("error");
      vi.mocked(api.fetchFolderChanges).mockClear();

      // Back with the same files, so the pushed revision is the one the listing still holds.
      act(() => stream.push({ type: "folder", path: PATH, revision: 10 }));
      await flush();

      expect(api.fetchFolderChanges).toHaveBeenCalledTimes(1);
      expect(client.getQueryState(folderKeys.folder(PATH))?.status).toBe("success");
    });

    it("ignores another folder but still matches its own by case and separator", async () => {
      const stream = installFakeEventSource();
      renderDetection();
      await connect(stream);

      act(() => stream.push({ type: "folder", path: "C:\\Videos", revision: 99 }));
      await flush();
      expect(api.fetchFolderChanges).not.toHaveBeenCalled();

      // The watcher keys folders in a folded form, so this is the same folder.
      act(() => stream.push({ type: "folder", path: "c:/photos", revision: 11 }));
      await flush();
      expect(api.fetchFolderChanges).toHaveBeenCalledTimes(1);
    });

    it("refreshes the open folder and invalidates starred subfolder stats on cross-tab star events", async () => {
      const stream = installFakeEventSource();
      const { client } = renderDetection();
      client.setQueryData(folderKeys.coverOrder(PATH), "starred");
      client.setQueryData(folderKeys.stats(PATH, "starred"), []);
      await connect(stream);
      vi.mocked(api.fetchFolderChanges).mockResolvedValue(delta(15));

      act(() => stream.push({ type: "stars" }));
      await flush();

      expect(api.fetchFolderChanges).toHaveBeenCalledExactlyOnceWith(
        PATH,
        10,
        expect.any(AbortSignal),
        false,
      );
      expect(heldRevision(client)).toBe(15);
      expect(client.getQueryState(folderKeys.stats(PATH, "starred"))?.isInvalidated).toBe(true);
    });
  });

  it("keeps a change made elsewhere when the tab wrote to the folder itself", async () => {
    // A job resized the first file while the tab saved a caption.
    const resized = { ...held.items[0], width: 320, height: 240 };
    vi.mocked(api.fetchFolderChanges).mockImplementation(async (_path, since) =>
      since === 10 ? { ...delta(13), changed: [resized] } : delta(13),
    );
    const { result, client } = renderDetection();

    await act(async () => {
      await result.current.syncBaseline();
    });
    await flush(VISIBLE_POLL_MS);

    const listing = client.getQueryData<FolderResponse>(folderKeys.folder(PATH));
    expect(listing?.revision).toBe(13);
    expect(listing?.items[0]).toMatchObject({ width: 320, height: 240 });
  });

  it("preserves a newer cached revision when an older delta resolves late", async () => {
    let resolveOlder!: (report: FolderChangesResponse) => void;
    vi.mocked(api.fetchFolderChanges).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOlder = resolve;
        }),
    );
    const { client } = renderDetection();

    const readPromise = client.query({ ...folderQueryOptions(PATH), staleTime: 0 });
    await flush();

    // While the delta to revision 11 is in flight, revision 20 arrives in cache.
    const newer: FolderResponse = {
      ...held,
      revision: 20,
      items: [
        { ...held.items[0], file: { ...held.items[0].file, width: 999 } },
        ...held.items.slice(1),
      ],
    };
    client.setQueryData(folderKeys.folder(PATH), newer);

    await act(async () => {
      resolveOlder({
        ...delta(11),
        changed: [{ ...held.items[0], file: { ...held.items[0].file, width: 111 } }],
      });
      await readPromise;
    });

    const settled = client.getQueryData<FolderResponse>(folderKeys.folder(PATH));
    expect(settled?.revision).toBe(20);
    expect(settled?.items[0].file.width).toBe(999);
  });

  it("preserves a local optimistic patch made while a delta request is in flight", async () => {
    let resolveDelta!: (report: FolderChangesResponse) => void;
    vi.mocked(api.fetchFolderChanges).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveDelta = resolve;
        }),
    );
    const { client } = renderDetection();

    const readPromise = client.query({ ...folderQueryOptions(PATH), staleTime: 0 });
    await flush();

    // Optimistic caption patch lands on the held revision 10 while /changes is in flight.
    const patched: FolderResponse = {
      ...held,
      items: [
        { ...held.items[0], caption: { ...held.items[0].caption, description: "Local draft" } },
        ...held.items.slice(1),
      ],
    };
    client.setQueryData(folderKeys.folder(PATH), patched);

    await act(async () => {
      resolveDelta(delta(11));
      await readPromise;
    });

    const settled = client.getQueryData<FolderResponse>(folderKeys.folder(PATH));
    expect(settled?.revision).toBe(11);
    expect(settled?.items[0].caption.description).toBe("Local draft");
  });

  it("keeps a post-restart full reload even when held is patched in place mid-flight", async () => {
    const preRestart: FolderResponse = { ...held, revision: 500 };
    let resolveFull!: (listing: FolderResponse) => void;
    vi.mocked(api.fetchFolderChanges).mockResolvedValueOnce({
      full: true,
      revision: 1,
      changed: [],
      removed: [],
      stale_subfolders: [],
      orphaned_candidate_count: 0,
    });
    vi.spyOn(preferences, "loadFolderContents").mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFull = resolve;
        }),
    );
    const { client } = renderDetection({ seed: false });
    client.setQueryData(folderKeys.folder(PATH), preRestart);

    const readPromise = client.query({ ...folderQueryOptions(PATH), staleTime: 0 });
    await flush();

    // An in-place patch or stats merge replaces the object reference at the old revision 500.
    client.setQueryData(folderKeys.folder(PATH), {
      ...preRestart,
      items: [{ ...preRestart.items[0], description: "Old draft" }, ...preRestart.items.slice(1)],
    });

    await act(async () => {
      resolveFull({
        ...held,
        revision: 1,
        subfolders: held.subfolders.map((entry) => ({ ...entry, file_count: null })),
      });
      await readPromise;
    });

    expect(heldRevision(client)).toBe(1);
  });

  describe("paused during an active job", () => {
    it("pauses polling, window focus, and pushed folder/star refreshes while paused", async () => {
      const stream = installFakeEventSource();
      const { result } = renderDetection({ paused: true });
      await connect(stream);

      await flush(VISIBLE_POLL_MS * 2);
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
      act(() => stream.push({ type: "folder", path: PATH, revision: 11 }));
      act(() => stream.push({ type: "stars" }));
      await flush(RELOAD_THROTTLE_MS * 2);

      expect(api.fetchFolderChanges).not.toHaveBeenCalled();

      // Explicit baseline sync after a user edit still runs while paused.
      await act(async () => {
        await result.current.syncBaseline();
      });
      expect(api.fetchFolderChanges).toHaveBeenCalledTimes(1);
    });

    it("cancels an armed throttle timer when paused and skips stale deferred pushes on unpause", async () => {
      const stream = installFakeEventSource();
      const { rerender, client } = renderDetection({ paused: false });
      await connect(stream);

      // Leading push fires immediately; second push arms the trailing throttle timer.
      act(() => stream.push({ type: "folder", path: PATH, revision: 11 }));
      await flush();
      act(() => stream.push({ type: "folder", path: PATH, revision: 12 }));
      expect(api.fetchFolderChanges).toHaveBeenCalledTimes(1);

      // Pausing cancels the trailing timer so it does not fire mid-job.
      rerender({ isPaused: true });
      await flush(RELOAD_THROTTLE_MS * 2);
      expect(api.fetchFolderChanges).toHaveBeenCalledTimes(1);

      // A racing push arrives while paused, then the post-job reload updates cache to rev 15.
      act(() => stream.push({ type: "folder", path: PATH, revision: 15 }));
      act(() => {
        client.setQueryData(folderKeys.folder(PATH), { ...held, revision: 15 });
      });

      // Unpausing sees held already matches rev 15 and does not fire a duplicate fetch.
      rerender({ isPaused: false });
      await flush(RELOAD_THROTTLE_MS * 2);
      expect(api.fetchFolderChanges).toHaveBeenCalledTimes(1);
    });

    it("flushes a deferred star update once unpaused", async () => {
      const stream = installFakeEventSource();
      const { rerender, client } = renderDetection({ paused: true });
      client.setQueryData(folderKeys.coverOrder(PATH), "starred");
      client.setQueryData(folderKeys.stats(PATH, "starred"), []);
      await connect(stream);
      vi.mocked(api.fetchFolderChanges).mockResolvedValue(delta(14));

      act(() => stream.push({ type: "stars" }));
      await flush(RELOAD_THROTTLE_MS);
      expect(api.fetchFolderChanges).not.toHaveBeenCalled();

      rerender({ isPaused: false });
      await flush(RELOAD_THROTTLE_MS);

      expect(api.fetchFolderChanges).toHaveBeenCalledTimes(1);
      expect(heldRevision(client)).toBe(14);
      expect(client.getQueryState(folderKeys.stats(PATH, "starred"))?.isInvalidated).toBe(true);
    });
  });
});
