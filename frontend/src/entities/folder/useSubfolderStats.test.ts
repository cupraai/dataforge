import { act, renderHook, waitFor } from "@testing-library/react";
import { skipToken, useQuery } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import * as api from "@/entities/folder/api/folderContents";
import {
  folderKeys,
  folderQueryOptions,
  invalidateSubfolderStats,
} from "@/entities/folder/folderQuery";
import * as preferences from "@/entities/folder/folderPreferences";
import { uiSettingsQueryOptions, type UiSettings } from "@/entities/preferences/uiPreferences";
import type { FolderResponse, Subfolder, SubfolderStatsResponse } from "@/shared/types";
import { queryWrapper } from "@/test/queryClient";
import { useSubfolderStats } from "./useSubfolderStats";
import { installMockBackend } from "@/test/mockBackend";

const FOLDER = "C:\\Photos";
const ALBUM = "C:\\Photos\\Album";

function makeSubfolder(overrides: Partial<Subfolder> = {}): Subfolder {
  return {
    name: "Album",
    path: ALBUM,
    hidden: false,
    file_count: null,
    captioned_count: null,
    issue_count: null,
    cover: [],
    ...overrides,
  };
}

function makeFolder(subfolders: Subfolder[], revision = 1): FolderResponse {
  return {
    path: FOLDER,
    home: FOLDER,
    parent: null,
    breadcrumbs: [],
    subfolders,
    items: [],
    has_sysprompt: false,
    sysprompt_applies: false,
    has_caption_backup: false,
    has_caption_rules: false,
    note: "",
    item_count: 0,
    subfolder_count: subfolders.length,
    orphaned_candidate_count: 0,
    revision,
  };
}

function statsWith(fileCount: number): SubfolderStatsResponse {
  return {
    folder: FOLDER,
    subfolders: [
      {
        path: ALBUM,
        file_count: fileCount,
        captioned_count: 2,
        issue_count: 1,
        duplicate_count: 0,
        cover: [],
      },
    ],
  };
}

/** Reads the listing the way the workspace does: from the folder's cache entry. */
function renderWithFolder(initial: FolderResponse) {
  const { client, wrapper } = queryWrapper();
  /** Every rendered listing, so a placeholder that flashed between two counts is caught. */
  const rendered: Array<FolderResponse | undefined> = [];
  client.setQueryData(folderKeys.folder(FOLDER), initial);

  const view = renderHook(
    () => {
      const { data: folder } = useQuery<FolderResponse>({
        queryKey: folderKeys.folder(FOLDER),
        queryFn: skipToken,
      });
      useSubfolderStats(folder?.path, folder?.revision, folder?.subfolders ?? []);
      rendered.push(folder);
      return folder;
    },
    { wrapper },
  );

  const reload = async (next: FolderResponse) => {
    await act(async () => {
      client.setQueryData(folderKeys.folder(FOLDER), next);
    });
  };

  return { view, reload, client, rendered };
}

beforeEach(() => {
  installMockBackend();
});

describe("useSubfolderStats", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("fills in counts for subfolders that arrived without them", async () => {
    const fetchStats = vi.spyOn(api, "fetchSubfolderStats").mockResolvedValue(statsWith(3));

    const { view } = renderWithFolder(makeFolder([makeSubfolder()]));

    await waitFor(() =>
      expect(view.result.current?.subfolders[0]).toMatchObject({
        file_count: 3,
        captioned_count: 2,
        issue_count: 1,
        duplicate_count: 0,
      }),
    );
    expect(fetchStats).toHaveBeenCalledTimes(1);
  });

  it("carries the cover in with the counts", async () => {
    const cover = [
      { path: `${ALBUM}\\first.png`, modified_at: "2026-01-01T00:00:00+00:00", size: 7 },
    ];
    const stats = statsWith(3);
    stats.subfolders[0].cover = cover;
    vi.spyOn(api, "fetchSubfolderStats").mockResolvedValue(stats);

    const { view } = renderWithFolder(makeFolder([makeSubfolder()]));

    await waitFor(() => expect(view.result.current?.subfolders[0].cover).toEqual(cover));
  });

  it("does not fetch when there are no subfolders", async () => {
    const fetchStats = vi.spyOn(api, "fetchSubfolderStats");

    renderWithFolder(makeFolder([]));
    await act(async () => {});

    expect(fetchStats).not.toHaveBeenCalled();
  });

  it("settles after merging instead of refetching in a loop", async () => {
    const fetchStats = vi.spyOn(api, "fetchSubfolderStats").mockResolvedValue(statsWith(3));

    const { view } = renderWithFolder(makeFolder([makeSubfolder()]));
    await waitFor(() => expect(view.result.current?.subfolders[0].file_count).toBe(3));

    view.rerender();
    await act(async () => {});

    expect(fetchStats).toHaveBeenCalledTimes(1);
  });

  it("keeps the counts through a delta that changes only items", async () => {
    const fetchStats = vi.spyOn(api, "fetchSubfolderStats").mockResolvedValue(statsWith(3));

    const { view, reload } = renderWithFolder(makeFolder([makeSubfolder()]));
    await waitFor(() => expect(view.result.current?.subfolders[0].file_count).toBe(3));

    await reload({ ...view.result.current!, revision: 2 });
    await act(async () => {});

    expect(fetchStats).toHaveBeenCalledTimes(1);
    expect(view.result.current?.subfolders[0].file_count).toBe(3);
  });

  it("refetches when a reload replaces the listing with blank counts", async () => {
    const fetchStats = vi
      .spyOn(api, "fetchSubfolderStats")
      .mockResolvedValueOnce(statsWith(3))
      .mockResolvedValueOnce(statsWith(5));

    const { view, reload } = renderWithFolder(makeFolder([makeSubfolder()]));
    await waitFor(() => expect(view.result.current?.subfolders[0].file_count).toBe(3));

    // Same revision: a server that forgot its diff baseline lists the folder again as is.
    await reload(makeFolder([makeSubfolder()]));

    await waitFor(() => expect(view.result.current?.subfolders[0].file_count).toBe(5));
    expect(fetchStats).toHaveBeenCalledTimes(2);
  });

  it("recounts when the user comes back to the window", async () => {
    // Another program rewriting a caption in place leaves the subfolder's mtime alone.
    const fetchStats = vi
      .spyOn(api, "fetchSubfolderStats")
      .mockResolvedValueOnce(statsWith(3))
      .mockResolvedValueOnce(statsWith(5));

    const { view } = renderWithFolder(makeFolder([makeSubfolder()]));
    await waitFor(() => expect(view.result.current?.subfolders[0].file_count).toBe(3));

    act(() => {
      window.dispatchEvent(new Event("focus"));
    });

    await waitFor(() => expect(view.result.current?.subfolders[0].file_count).toBe(5));
    expect(fetchStats).toHaveBeenCalledTimes(2);
  });

  it("recounts when subfolder stats are invalidated for the revision it already holds", async () => {
    const fetchStats = vi
      .spyOn(api, "fetchSubfolderStats")
      .mockResolvedValueOnce(statsWith(3))
      .mockResolvedValueOnce(statsWith(5));

    const { view, client } = renderWithFolder(makeFolder([makeSubfolder()]));
    await waitFor(() => expect(view.result.current?.subfolders[0].file_count).toBe(3));

    act(() => invalidateSubfolderStats(client, FOLDER));

    await waitFor(() => expect(view.result.current?.subfolders[0].file_count).toBe(5));
    expect(fetchStats).toHaveBeenCalledTimes(2);
  });

  it("asks again by the new order when the folder mosaic setting changes", async () => {
    const fetchStats = vi.spyOn(api, "fetchSubfolderStats").mockResolvedValue(statsWith(3));

    const { view, client } = renderWithFolder(makeFolder([makeSubfolder()]));
    await waitFor(() => expect(view.result.current?.subfolders[0].file_count).toBe(3));
    expect(fetchStats).toHaveBeenLastCalledWith(FOLDER, "newest", expect.anything());

    act(() => {
      client.setQueryData<UiSettings>(uiSettingsQueryOptions().queryKey, (settings) =>
        settings ? { ...settings, folderCover: "starred" } : settings,
      );
    });

    await waitFor(() => expect(fetchStats).toHaveBeenCalledTimes(2));
    expect(fetchStats).toHaveBeenLastCalledWith(FOLDER, "starred", expect.anything());
    view.rerender();
    await act(async () => {});
    expect(fetchStats).toHaveBeenCalledTimes(2);
  });

  it("refetches when a reload lands while the stats request is still in flight", async () => {
    // The in-flight answer predates the new files; letting it settle would strand a stale count.
    let settleFirst: (stats: SubfolderStatsResponse) => void = () => {};
    const first = new Promise<SubfolderStatsResponse>((resolve) => {
      settleFirst = resolve;
    });
    const fetchStats = vi
      .spyOn(api, "fetchSubfolderStats")
      .mockReturnValueOnce(first)
      .mockResolvedValueOnce(statsWith(5));

    const { view, reload } = renderWithFolder(makeFolder([makeSubfolder()]));
    await waitFor(() => expect(fetchStats).toHaveBeenCalledTimes(1));

    await reload(makeFolder([makeSubfolder()], 2));
    await act(async () => {
      settleFirst(statsWith(3));
    });

    await waitFor(() => expect(view.result.current?.subfolders[0].file_count).toBe(5));
    expect(fetchStats).toHaveBeenCalledTimes(2);
  });

  it("merges an in-flight stats response across an item-only delta revision bump", async () => {
    let settleSecond: (stats: SubfolderStatsResponse) => void = () => {};
    const second = new Promise<SubfolderStatsResponse>((resolve) => {
      settleSecond = resolve;
    });
    const fetchStats = vi
      .spyOn(api, "fetchSubfolderStats")
      .mockResolvedValueOnce(statsWith(3))
      .mockReturnValueOnce(second);

    const { view, reload } = renderWithFolder(makeFolder([makeSubfolder()], 10));
    await waitFor(() => expect(view.result.current?.subfolders[0].file_count).toBe(3));

    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(fetchStats).toHaveBeenCalledTimes(2));

    // Item-only delta bumps revision without blanking counts or invalidating stats.
    await reload({ ...view.result.current!, revision: 11 });
    await act(async () => {
      settleSecond(statsWith(7));
    });

    await waitFor(() => expect(view.result.current?.subfolders[0].file_count).toBe(7));
    expect(view.result.current?.revision).toBe(11);
    expect(fetchStats).toHaveBeenCalledTimes(2);
  });

  it("recounts a full reload without blanking the counts it carried over", async () => {
    let settleSecond: (stats: SubfolderStatsResponse) => void = () => {};
    const second = new Promise<SubfolderStatsResponse>((resolve) => {
      settleSecond = resolve;
    });
    const fetchStats = vi
      .spyOn(api, "fetchSubfolderStats")
      .mockResolvedValueOnce(statsWith(3))
      .mockReturnValueOnce(second);
    const { view, client, rendered } = renderWithFolder(makeFolder([makeSubfolder()]));
    await waitFor(() => expect(view.result.current?.subfolders[0].file_count).toBe(3));

    // A job wrote into the subfolder, so the parent is fully re-listed without counts.
    vi.spyOn(api, "fetchFolderChanges").mockResolvedValue({
      full: true,
      revision: 2,
      changed: [],
      removed: [],
      stale_subfolders: [],
      orphaned_candidate_count: 0,
    });
    vi.spyOn(preferences, "loadFolderContents").mockResolvedValue(makeFolder([makeSubfolder()], 2));
    await act(async () => {
      await client.query({ ...folderQueryOptions(FOLDER), staleTime: 0 });
    });

    await waitFor(() => expect(fetchStats).toHaveBeenCalledTimes(2));
    expect(view.result.current?.revision).toBe(2);
    expect(view.result.current?.subfolders[0].file_count).toBe(3);

    await act(async () => {
      settleSecond(statsWith(4));
    });

    await waitFor(() => expect(view.result.current?.subfolders[0].file_count).toBe(4));
    view.rerender();
    await act(async () => {});

    const counts = rendered
      .filter((folder) => folder?.revision === 2)
      .map((folder) => folder?.subfolders[0].file_count);
    expect(new Set(counts)).toEqual(new Set([3, 4]));
    expect(fetchStats).toHaveBeenCalledTimes(2);
  });
});
