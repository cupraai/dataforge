import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useRouter } from "@tanstack/react-router";
import { buildBreadcrumbs } from "@/entities/folder/breadcrumbs";
import {
  entryKeyOf,
  folderOfLocation,
  isInstructionKind,
  isReviewQueue,
  syncFolderHistory,
  tabOfPathname,
  type FolderTab,
  type FolderTabTarget,
  type HistoryMode,
  type ReviewQueueId,
} from "@/entities/navigation/folderHistory";
import type { InstructionKind } from "@/entities/caption/folderInstructions";
import { folderKey, foldersMatch } from "@/shared/lib/folderPath";
import { getCachedLastFolder, rememberOpenedFolder } from "@/entities/folder/folderPreferences";
import {
  folderKeys,
  folderQueryOptions,
  openFolderQuery,
  invalidateSubfolderStats,
} from "@/entities/folder/folderQuery";
import {
  forgetFolderScroll,
  recallFolderScroll,
  rememberFolderScroll,
} from "@/entities/folder/folderScrollMemory";
import { resolveFolderError, type FolderError } from "@/shared/api/http";
import { STARRED_VIEW_KEY } from "@/shared/constants";
import { getAppScrollElement } from "@/shared/lib/appScroll";
import type { FolderResponse } from "@/shared/types";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import { useMountedRef } from "@/shared/hooks/useMountedRef";

function refreshSlotKey(path: string | undefined): string {
  return path === undefined ? "@default" : folderKey(path);
}

/**
 * The outgoing listing, shown while the next one loads; its note and instructions belong to
 * that folder only.
 */
function applyOptimisticFolder(folder: FolderResponse, folderPath: string): FolderResponse {
  return {
    ...folder,
    path: folderPath,
    breadcrumbs: buildBreadcrumbs(folderPath),
    note: "",
    has_sysprompt: false,
    sysprompt_applies: false,
    has_caption_rules: false,
    orphaned_candidate_count: 0,
  };
}

function createFailedFolderShell(
  folderPath: string,
  previousFolder: FolderResponse | null,
): FolderResponse {
  const breadcrumbs = buildBreadcrumbs(folderPath);
  const parent = breadcrumbs.length > 1 ? breadcrumbs[breadcrumbs.length - 2].path : null;

  return {
    path: folderPath,
    home: previousFolder?.home ?? folderPath,
    parent,
    breadcrumbs,
    subfolders: [],
    items: [],
    has_sysprompt: false,
    sysprompt_applies: false,
    has_caption_backup: false,
    has_caption_rules: false,
    note: "",
    item_count: 0,
    subfolder_count: 0,
    orphaned_candidate_count: 0,
    revision: 0,
  };
}

/** A folder's gallery, or the Starred gallery that gathers files from every folder. */
export type WorkspaceView = "folder" | "starred";

export type FolderScrollIntent = {
  id: number;
  mode: "reset" | "restore";
  path: string | undefined;
  target: number;
};

export function useFolderNavigation(
  onFolderChange?: () => void,
  requestTransition?: (action: () => void | Promise<void>) => Promise<void>,
) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const location = useLocation();
  const [requestedPath, setRequestedPath] = useState(() => folderOfLocation(router));
  const requestedPathRef = useLatestRef(requestedPath);
  const [scrollIntent, setScrollIntent] = useState<FolderScrollIntent | null>(null);
  const scrollIntentIdRef = useRef(0);
  const currentEntryKeyRef = useRef(entryKeyOf(router.history.location));
  const initialHistorySyncedRef = useRef(false);
  const mountedRef = useMountedRef();
  const [visibleRefreshCounts, setVisibleRefreshCounts] = useState<Record<string, number>>({});
  const trackVisibleRefresh = useCallback(
    async <T>(path: string | undefined, run: () => Promise<T>): Promise<T> => {
      const slot = refreshSlotKey(path);
      setVisibleRefreshCounts((counts) => ({ ...counts, [slot]: (counts[slot] ?? 0) + 1 }));
      try {
        return await run();
      } finally {
        if (mountedRef.current) {
          setVisibleRefreshCounts((counts) => {
            const next = (counts[slot] ?? 0) - 1;
            if (next > 0) return { ...counts, [slot]: next };
            if (!(slot in counts)) return counts;
            const { [slot]: _removed, ...rest } = counts;
            return rest;
          });
        }
      }
    },
    [mountedRef],
  );
  // The Starred gallery reads its own listing; no folder is open meanwhile.
  const starred = requestedPath === STARRED_VIEW_KEY;
  const tab: FolderTab = starred ? "files" : tabOfPathname(location.pathname);
  const locationSearch = location.search as Record<string, unknown>;
  const reviewQueue: ReviewQueueId | undefined =
    tab === "review" && isReviewQueue(locationSearch.queue) ? locationSearch.queue : undefined;
  const instructionDoc: InstructionKind | undefined =
    tab === "instructions" && isInstructionKind(locationSearch.doc)
      ? locationSearch.doc
      : undefined;

  // Live updates (pushes, polling, focus) belong to useFolderChangeDetection.
  const query = useQuery({
    ...folderQueryOptions(requestedPath),
    enabled: !starred,
    placeholderData: (previous) =>
      previous && requestedPath && !starred
        ? applyOptimisticFolder(previous, requestedPath)
        : undefined,
    refetchOnWindowFocus: false,
  });

  const { data, error: queryError, isPlaceholderData, isFetching } = query;
  // The last settled listing, kept for the shell shown when the folder then goes missing.
  const [lastFolder, setLastFolder] = useState<FolderResponse | null>(null);
  if (data && !isPlaceholderData && data !== lastFolder) setLastFolder(data);
  const error: FolderError | null = query.isError ? resolveFolderError(queryError) : null;

  // File the listing under the server's spelling of the path, or its default folder.
  const settledPath = !isPlaceholderData ? data?.path : undefined;
  useEffect(() => {
    if (!settledPath || !data) return;

    const canonical = requestedPath === undefined || !foldersMatch(settledPath, requestedPath);
    if (canonical) {
      queryClient.setQueryData(folderKeys.folder(settledPath), data);
      // The cache write above must land first, or the canonical key reads empty.
      // oxlint-disable-next-line react-hooks/set-state-in-effect -- after the cache write
      setRequestedPath(settledPath);
    }
    if (canonical || !initialHistorySyncedRef.current) {
      initialHistorySyncedRef.current = true;
      currentEntryKeyRef.current = syncFolderHistory(router, settledPath, "replace");
    }
  }, [data, queryClient, requestedPath, router, settledPath]);

  // A first load at the Starred address still needs an entry key for its scroll memory.
  useEffect(() => {
    if (!starred || initialHistorySyncedRef.current) return;
    initialHistorySyncedRef.current = true;
    currentEntryKeyRef.current = syncFolderHistory(router, STARRED_VIEW_KEY, "replace");
  }, [router, starred]);

  // Opening a folder, not re-reading it, is what makes it recent.
  useEffect(() => {
    if (settledPath) rememberOpenedFolder(settledPath);
  }, [settledPath]);

  const folder = useMemo((): FolderResponse | null => {
    if (starred) return null;
    if (error?.kind === "folder-not-found") {
      const path = requestedPath ?? lastFolder?.path ?? getCachedLastFolder();
      return path ? createFailedFolderShell(path, lastFolder) : null;
    }
    if (data) return data;
    if (query.isError) return null;
    return requestedPath ? createFailedFolderShell(requestedPath, null) : null;
  }, [data, error?.kind, lastFolder, query.isError, requestedPath, starred]);

  const shownPath = starred ? STARRED_VIEW_KEY : folder?.path;
  const loading = !starred && !query.isError && (!data || isPlaceholderData);
  const hasVisibleRefresh = (visibleRefreshCounts[refreshSlotKey(requestedPath)] ?? 0) > 0;
  // Background syncs (polls, SSE pushes, focus checks) stay silent; only explicit/nav reads show.
  const refreshing = !starred && isFetching && !loading && hasVisibleRefresh;

  const openFolder = useCallback(
    async (path: string | undefined) => {
      if (path === STARRED_VIEW_KEY) {
        setRequestedPath(path);
        return;
      }
      await trackVisibleRefresh(path, async () => {
        // Started before the view switches over, so the view joins this read, not its own.
        const read = openFolderQuery(queryClient, path);
        setRequestedPath(path);
        await read.catch(() => {
          // The query's own error state reports this to the view.
        });
      });
    },
    [queryClient, trackVisibleRefresh],
  );

  const saveOutgoingScroll = useCallback(() => {
    const element = getAppScrollElement();
    if (!element) return;
    rememberFolderScroll(currentEntryKeyRef.current, element.scrollTop);
  }, []);

  const navigateTo = useCallback(
    async (path?: string, historyMode: HistoryMode = "push", tabTarget?: FolderTabTarget) => {
      const nextTab = tabTarget?.tab ?? "files";
      const sameFolder = Boolean(path && foldersMatch(shownPath, path));
      if (
        historyMode === "push" &&
        sameFolder &&
        tab === nextTab &&
        (tabTarget?.queue === undefined || tabTarget.queue === reviewQueue) &&
        (tabTarget?.doc === undefined || tabTarget.doc === instructionDoc)
      ) {
        return;
      }

      if (historyMode === "push" || historyMode === "swap") {
        saveOutgoingScroll();
      }
      setScrollIntent({ id: ++scrollIntentIdRef.current, mode: "reset", path, target: 0 });

      if (path && historyMode !== "none") {
        currentEntryKeyRef.current = syncFolderHistory(
          router,
          path,
          historyMode,
          tabTarget ?? { tab: "files" },
        );
        if (historyMode === "replace") {
          forgetFolderScroll(currentEntryKeyRef.current);
        }
      }

      if (!sameFolder) {
        onFolderChange?.();
        await openFolder(path);
      }
    },
    [
      instructionDoc,
      onFolderChange,
      openFolder,
      reviewQueue,
      router,
      saveOutgoingScroll,
      shownPath,
      tab,
    ],
  );

  const selectTab = useCallback(
    (
      nextTab: FolderTab,
      options?: { queue?: ReviewQueueId; doc?: InstructionKind; replace?: boolean },
    ) => {
      if (starred || !shownPath || shownPath === STARRED_VIEW_KEY) return;
      const sameTab =
        nextTab === tab &&
        (options?.queue === undefined || options.queue === reviewQueue) &&
        (options?.doc === undefined || options.doc === instructionDoc);
      if (sameTab) return;
      if (tab === "files") saveOutgoingScroll();
      const mode: HistoryMode = options?.replace ? "replace" : "push";
      currentEntryKeyRef.current = syncFolderHistory(router, shownPath, mode, {
        tab: nextTab,
        queue: options?.queue,
        doc: options?.doc,
      });
      if (nextTab === "files") {
        setScrollIntent({
          id: ++scrollIntentIdRef.current,
          mode: "reset",
          path: shownPath,
          target: 0,
        });
      }
    },
    [instructionDoc, reviewQueue, router, saveOutgoingScroll, shownPath, starred, tab],
  );

  const openStarred = useCallback(() => navigateTo(STARRED_VIEW_KEY), [navigateTo]);
  const view: WorkspaceView = starred ? "starred" : "folder";

  // Back and Forward; the folder view's own pushes and replaces are handled where they are made.
  useEffect(
    () =>
      router.history.subscribe(({ location: nextLocation, action }) => {
        if (action.type === "PUSH" || action.type === "REPLACE") return;
        const path = folderOfLocation(router, nextLocation);
        const entryKey = entryKeyOf(nextLocation);
        const sameFolder =
          path === requestedPathRef.current || foldersMatch(path, requestedPathRef.current);
        // An entry over this one, like the video editor's, shares its key and folder.
        if (entryKey === currentEntryKeyRef.current && sameFolder) {
          return;
        }
        // Moving between tabs of the same folder keeps the listing and selection intact.
        if (sameFolder) {
          saveOutgoingScroll();
          currentEntryKeyRef.current = entryKey;
          if (tabOfPathname(nextLocation.pathname) === "files") {
            setScrollIntent({
              id: ++scrollIntentIdRef.current,
              mode: "restore",
              path,
              target: recallFolderScroll(entryKey) ?? 0,
            });
          }
          return;
        }
        const open = async () => {
          saveOutgoingScroll();
          currentEntryKeyRef.current = entryKey;
          setScrollIntent({
            id: ++scrollIntentIdRef.current,
            mode: "restore",
            path,
            target: recallFolderScroll(entryKey) ?? 0,
          });

          onFolderChange?.();
          await openFolder(path);
        };
        if (requestTransition) void requestTransition(open);
        else void open();
      }),
    [onFolderChange, openFolder, requestedPathRef, requestTransition, router, saveOutgoingScroll],
  );

  /** Re-reads in place: the listing stays on screen while the changes are fetched. */
  const reloadFolder = useCallback(
    () =>
      trackVisibleRefresh(requestedPath, () =>
        queryClient.invalidateQueries({ queryKey: folderKeys.folder(requestedPath), exact: true }),
      ),
    [queryClient, requestedPath, trackVisibleRefresh],
  );

  /** The user's own Refresh also recounts subfolders, which a re-read alone may not. */
  const refreshFolderAndCounts = useCallback(async () => {
    await reloadFolder();
    if (requestedPath) invalidateSubfolderStats(queryClient, requestedPath);
  }, [queryClient, reloadFolder, requestedPath]);

  const setFolder = useCallback<Dispatch<SetStateAction<FolderResponse | null>>>(
    (update) => {
      queryClient.setQueryData<FolderResponse>(folderKeys.folder(requestedPath), (current) => {
        const next = typeof update === "function" ? update(current ?? null) : update;
        return next ?? current;
      });
    },
    [queryClient, requestedPath],
  );

  return {
    view,
    tab,
    reviewQueue,
    instructionDoc,
    selectTab,
    folder,
    loading,
    refreshing,
    error,
    reloadFolder,
    refreshFolderAndCounts,
    navigateTo,
    openStarred,
    setFolder,
    scrollIntent,
  };
}
