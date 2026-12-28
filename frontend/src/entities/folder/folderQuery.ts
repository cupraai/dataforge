import { hashKey, keepPreviousData, queryOptions, type QueryClient } from "@tanstack/react-query";
import {
  fetchFolderChanges,
  fetchFolderCounts,
  fetchSubfolderStats,
} from "@/entities/folder/api/folderContents";
import {
  fetchFolderChildren,
  fetchFolderRoots,
  fetchFolderTrash,
} from "@/entities/folder/api/folders";
import { applyFolderDelta } from "@/entities/folder/applyFolderDelta";
import { folderKey } from "@/shared/lib/folderPath";
import { loadFolderContents } from "@/entities/folder/folderPreferences";
import { carrySubfolderCounts } from "@/entities/folder/subfolderCounts";
import { folderInstructionsKey } from "@/entities/caption/useFolderInstructions";
import type {
  FolderChild,
  FolderCoverItem,
  FolderCoverOrder,
  FolderResponse,
  SubfolderStats,
} from "@/shared/types";

/** A listing this young is shown as is; older ones are revalidated when shown again. */
export const FOLDER_STALE_MS = 5_000;
/** Counting reads every folder in the sidebar, so moving between folders does not repeat it. */
const COUNTS_STALE_MS = 30_000;
/** Listings can be megabytes, so only this many folders stay cached once left. */
export const MAX_INACTIVE_FOLDERS = 10;

/** Stands for "wherever the server opens", until the answer names the folder. */
const DEFAULT_FOLDER = "@default";

export const folderKeys = {
  /** Every folder listing, whatever its path. */
  allFolders: ["folder"] as const,
  folder: (path: string | undefined) =>
    ["folder", path === undefined ? DEFAULT_FOLDER : folderKey(path)] as const,
  roots: ["folder-roots"] as const,
  trash: (paths: readonly string[]) => ["folder-trash", ...paths.map(folderKey)] as const,
  children: (path: string) => ["folder-children", folderKey(path)] as const,
  counts: (paths: readonly string[]) => ["folder-counts", ...paths.map(folderKey)] as const,
  statsPrefix: (path: string) => ["folder-stats", folderKey(path)] as const,
  stats: (path: string, cover: FolderCoverOrder) =>
    ["folder-stats", folderKey(path), cover] as const,
  /** The cover order the held listing's subfolder covers were picked by. */
  coverOrder: (path: string) => ["folder-cover-order", folderKey(path)] as const,
};

/**
 * Re-reads ask for changes since the held revision; only an opaque change re-lists.
 * Always re-reads the cache after requests settle so newer revisions win by revision, while
 * allowing a post-restart full listing (`current === held`) to replace a higher old revision.
 */
async function readFolder(
  queryClient: QueryClient,
  path: string | undefined,
  signal: AbortSignal,
  opening = false,
): Promise<FolderResponse> {
  if (path === undefined) return loadFolderContents(undefined, { signal });

  const key = folderKeys.folder(path);
  const held = queryClient.getQueryData<FolderResponse>(key);

  if (held && held.revision > 0) {
    const report = await fetchFolderChanges(held.path, held.revision, signal, opening);
    if (!report.full) {
      // Re-read after the request returns so newer revisions win and local patches survive.
      const current = queryClient.getQueryData<FolderResponse>(key);
      if (current && current !== held && current.revision > report.revision) {
        return current;
      }
      const next = applyFolderDelta(current ?? held, report);
      const stale = new Set(report.stale_subfolders);
      if (next.subfolders.some((entry) => stale.has(entry.path))) {
        invalidateSubfolderStatsAfterCommit(queryClient, key, next.path, signal);
      }
      return next;
    }
  }

  const fresh = await loadFolderContents(path, { signal });
  if (!held || folderKey(held.path) !== folderKey(fresh.path)) return fresh;

  const current = queryClient.getQueryData<FolderResponse>(key);
  if (
    current &&
    current !== held &&
    current.revision !== held.revision &&
    folderKey(current.path) === folderKey(fresh.path) &&
    current.revision > fresh.revision
  ) {
    return current;
  }

  const base = current ?? held;

  // Any instruction file edit, a parent's included, comes as a full listing.
  if (fresh.revision !== base.revision) {
    void queryClient.invalidateQueries({ queryKey: folderInstructionsKey(fresh.path) });
  }

  // Full listings omit subfolder counts; the old ones show until the recount lands.
  const { subfolders, carried } = carrySubfolderCounts(base.subfolders, fresh.subfolders);
  if (!carried) return fresh;
  const merged = { ...fresh, subfolders };
  invalidateSubfolderStatsAfterCommit(queryClient, key, fresh.path, signal);
  return merged;
}

export function folderQueryOptions(path: string | undefined) {
  return queryOptions({
    queryKey: folderKeys.folder(path),
    queryFn: ({ client, signal }) => readFolder(client, path, signal),
    staleTime: FOLDER_STALE_MS,
    meta: { pushFed: true, inactiveLimit: MAX_INACTIVE_FOLDERS },
  });
}

/** Reads a folder the user is opening; it always re-reads, however fresh the cache. */
export function openFolderQuery(queryClient: QueryClient, path: string | undefined) {
  const options = folderQueryOptions(path);
  // Stale first: the request is also what tells the server this tab is looking again.
  void queryClient.invalidateQueries({
    queryKey: options.queryKey,
    exact: true,
    refetchType: "none",
  });
  return queryClient.query({
    ...options,
    queryFn: ({ signal }) => readFolder(queryClient, path, signal, true),
  });
}

/** Prefetch a likely next folder; opening it still re-reads to register the watch. */
export async function prefetchFolder(queryClient: QueryClient, path: string): Promise<void> {
  const options = folderQueryOptions(path);
  if (queryClient.getQueryData(options.queryKey)) return;

  // A failed prefetch is not reported; opening the folder reads it again and shows the error.
  await queryClient
    .query({
      ...options,
      queryFn: ({ signal }) => loadFolderContents(path, { signal, prefetch: true }),
    })
    .catch(() => undefined);
}

/**
 * Triggers a background subfolder recount for `path` while keeping the displayed counts on screen
 * until the fresh stats response lands.
 */
export function invalidateSubfolderStats(queryClient: QueryClient, path: string): void {
  const queryKey = folderKeys.statsPrefix(path);
  // TanStack Query skips cancelRefetch when data is undefined, so abort in-flight stats first.
  void queryClient.cancelQueries({ queryKey }, { silent: true, revert: false });
  void queryClient.invalidateQueries({ queryKey });
}

/**
 * Defers invalidation until this fetch's return value lands in the cache, so a fast stats
 * response cannot be overwritten by the listing `readFolder` is about to commit.
 */
function invalidateSubfolderStatsAfterCommit(
  queryClient: QueryClient,
  key: ReturnType<typeof folderKeys.folder>,
  path: string,
  signal: AbortSignal,
): void {
  const hash = hashKey(key);
  const cleanup = () => {
    unsubscribe();
    signal.removeEventListener("abort", cleanup);
  };
  const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
    if (event.type === "removed" && event.query.queryHash === hash) {
      cleanup();
      return;
    }
    if (event.type !== "updated" || event.query.queryHash !== hash) return;
    if (event.action.type === "error") {
      cleanup();
      return;
    }
    if (event.action.type === "success") {
      cleanup();
      invalidateSubfolderStats(queryClient, path);
    }
  });
  if (signal.aborted) {
    cleanup();
    return;
  }
  signal.addEventListener("abort", cleanup, { once: true });
}

/**
 * Recounts the starred covers of held listings that show one of `folders` as a card. Stars live in
 * the database, so a star never changes the listing of the folder holding it.
 */
export function invalidateStarredCoverStats(
  queryClient: QueryClient,
  folders: readonly string[],
): void {
  const changed = new Set(folders.map(folderKey));
  for (const [, listing] of queryClient.getQueriesData<FolderResponse>({
    queryKey: folderKeys.allFolders,
  })) {
    if (
      listing &&
      queryClient.getQueryData(folderKeys.coverOrder(listing.path)) === "starred" &&
      listing.subfolders.some((entry) => changed.has(folderKey(entry.path)))
    ) {
      invalidateSubfolderStats(queryClient, listing.path);
    }
  }
}

function sameCover(a: readonly FolderCoverItem[], b: readonly FolderCoverItem[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (entry, index) =>
        entry.path === b[index].path &&
        entry.modified_at === b[index].modified_at &&
        entry.size === b[index].size,
    )
  );
}

function mergeSubfolderStats(
  folder: FolderResponse,
  stats: Map<string, SubfolderStats>,
): FolderResponse {
  let changed = false;

  const subfolders = folder.subfolders.map((subfolder) => {
    const counts = stats.get(subfolder.path);
    if (!counts) return subfolder;
    if (
      counts.file_count === subfolder.file_count &&
      counts.captioned_count === subfolder.captioned_count &&
      counts.issue_count === subfolder.issue_count &&
      counts.duplicate_count === subfolder.duplicate_count &&
      sameCover(counts.cover, subfolder.cover)
    ) {
      return subfolder;
    }

    changed = true;
    return {
      ...subfolder,
      file_count: counts.file_count,
      captioned_count: counts.captioned_count,
      issue_count: counts.issue_count,
      duplicate_count: counts.duplicate_count,
      cover: counts.cover,
    };
  });

  return changed ? { ...folder, subfolders } : folder;
}

/** Counts of the folders listed in the sidebar, which are not open and so not watched. */
export function folderCountsQueryOptions(paths: readonly string[]) {
  return queryOptions({
    queryKey: folderKeys.counts(paths),
    queryFn: async ({ signal }) => (await fetchFolderCounts(paths, signal)).folders,
    staleTime: COUNTS_STALE_MS,
    // A folder added to the list must not empty the numbers beside it.
    placeholderData: keepPreviousData,
  });
}

/** The request names every folder in its address; more of them hardly add another drive. */
const MAX_TRASH_FOLDERS = 40;

/** Whether deletes from these folders can be undone, which is up to their drives. */
export function folderTrashQueryOptions(paths: readonly string[]) {
  const folders = [...new Map(paths.map((path) => [folderKey(path), path])).values()].slice(
    0,
    MAX_TRASH_FOLDERS,
  );
  return queryOptions({
    queryKey: folderKeys.trash(folders),
    queryFn: async ({ signal }) => (await fetchFolderTrash(folders, signal)).deletes_to_trash,
    enabled: folders.length > 0,
    staleTime: Infinity,
    retry: false,
  });
}

/** Subfolder counts keyed by `(path, cover)`; invalidated on cues while keeping old counts. */
export function subfolderStatsQueryOptions(path: string, cover: FolderCoverOrder) {
  return queryOptions({
    queryKey: folderKeys.stats(path, cover),
    staleTime: Infinity,
    queryFn: async ({ client, signal }) => {
      const startedRevision = client.getQueryData<FolderResponse>(
        folderKeys.folder(path),
      )?.revision;
      const { subfolders } = await fetchSubfolderStats(path, cover, signal);
      if (signal.aborted) return subfolders;
      const stats = new Map(subfolders.map((entry) => [entry.path, entry]));

      let merged = false;
      client.setQueryData<FolderResponse>(folderKeys.folder(path), (folder) => {
        if (!folder) return folder;
        // Skip writing older stats into a newer blank reload before React's effect refetches;
        // still merge across item-only deltas where counts remain populated.
        const hasBlankCounts = folder.subfolders.some((entry) => entry.file_count == null);
        if (
          startedRevision !== undefined &&
          folder.revision !== startedRevision &&
          hasBlankCounts
        ) {
          return folder;
        }
        merged = true;
        return mergeSubfolderStats(folder, stats);
      });
      if (merged) client.setQueryData(folderKeys.coverOrder(path), cover);
      return subfolders;
    },
  });
}

function sortChildren(children: FolderChild[]): FolderChild[] {
  return [...children].sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
}

/** A folder's child folders by name, as the folder menu and the transfer tree list them. */
export function folderChildrenQueryOptions(path: string) {
  return queryOptions({
    queryKey: folderKeys.children(path),
    queryFn: async ({ signal }) => sortChildren((await fetchFolderChildren(path, signal)).children),
  });
}

/** The drives and home folder a folder tree starts from. */
export function folderRootsQueryOptions() {
  return queryOptions({
    queryKey: folderKeys.roots,
    queryFn: ({ signal }) => fetchFolderRoots(signal),
  });
}
