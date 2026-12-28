import { useCallback, useEffect, useMemo, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { foldersMatch } from "@/shared/lib/folderPath";
import {
  folderKeys,
  folderQueryOptions,
  invalidateSubfolderStats,
} from "@/entities/folder/folderQuery";
import { useServerEvent } from "@/shared/events/serverEvents";
import type { FolderResponse } from "@/shared/types";
import { useLatestRef } from "@/shared/hooks/useLatestRef";

export const VISIBLE_POLL_MS = 30000;
export const HIDDEN_POLL_MS = 60000;
/** Pushed changes re-read the folder at most this often; the last one in a burst always lands. */
export const RELOAD_THROTTLE_MS = 1500;

/** Leading and trailing: the first call runs at once, later ones fold into one at the end. */
function useThrottled(run: () => void, intervalMs: number) {
  const lastRunRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const runRef = useLatestRef(run);

  const cancel = useCallback(() => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
  }, []);

  const schedule = useCallback(() => {
    const wait = lastRunRef.current + intervalMs - Date.now();
    if (wait <= 0) {
      lastRunRef.current = Date.now();
      runRef.current();
      return;
    }
    timerRef.current ??= window.setTimeout(() => {
      timerRef.current = null;
      lastRunRef.current = Date.now();
      runRef.current();
    }, wait);
  }, [intervalMs, runRef]);

  useEffect(() => cancel, [cancel]);

  return { schedule, cancel };
}

/** Keeps the listing current via pushes, a slow poll and tab return, asking for changes since. */
export function useFolderChangeDetection(folderPath: string | undefined) {
  const queryClient = useQueryClient();
  const live = Boolean(folderPath);
  const key = useMemo(() => folderKeys.folder(folderPath), [folderPath]);

  const { data } = useQuery({
    ...folderQueryOptions(folderPath),
    enabled: live,
    refetchInterval: () =>
      document.visibilityState === "visible" ? VISIBLE_POLL_MS : HIDDEN_POLL_MS,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: "always",
    notifyOnChangeProps: ["data"],
  });

  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: key, exact: true });
  }, [queryClient, key]);

  const { schedule, cancel } = useThrottled(refresh, RELOAD_THROTTLE_MS);

  // A push landing during initial load is checked once `held` arrives (`null` = unreadable).
  const pendingRevisionRef = useRef<number | null | undefined>(undefined);

  useEffect(() => {
    pendingRevisionRef.current = undefined;
    cancel();
  }, [cancel, folderPath, live]);

  const heldRevision = data?.revision;
  useEffect(() => {
    const pending = pendingRevisionRef.current;
    if (pending === undefined || heldRevision === undefined) return;
    pendingRevisionRef.current = undefined;
    if (pending === null || pending !== heldRevision) schedule();
  }, [heldRevision, schedule]);

  useServerEvent((event) => {
    if (!folderPath || !live) return;

    if (event.type === "stars") {
      if (queryClient.getQueryData(folderKeys.coverOrder(folderPath)) === "starred") {
        invalidateSubfolderStats(queryClient, folderPath);
      }
      schedule();
      return;
    }

    if (event.type !== "folder") return;
    // Watcher keys are folded; a just-navigated tab can still get an event for the old folder.
    if (!foldersMatch(event.path, folderPath)) return;

    // A failed read retries on any news of its folder: it may be back with the same files.
    if (queryClient.getQueryState(key)?.status === "error") {
      schedule();
      return;
    }

    const held = queryClient.getQueryData<FolderResponse>(key);
    const incomingRevision = event.revision ?? null;
    if (!held) {
      pendingRevisionRef.current = incomingRevision;
      return;
    }
    // Check `!==` (not `>`) so a post-restart revision lower than `held.revision` refreshes.
    if (incomingRevision === null || incomingRevision !== held.revision) schedule();
  });

  /** After writing to the folder, re-read; adopting the revision would hide other changes. */
  const syncBaseline = useCallback(async () => {
    if (!folderPath) return;
    await queryClient.invalidateQueries({ queryKey: key, exact: true });
  }, [folderPath, key, queryClient]);

  return { syncBaseline };
}
