import { useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  folderKeys,
  invalidateSubfolderStats,
  subfolderStatsQueryOptions,
} from "@/entities/folder/folderQuery";
import { useUiSettings } from "@/entities/preferences/uiPreferences";
import type { Subfolder } from "@/shared/types";

/** Fills in the counts a listing leaves out of its subfolders, which are slow to gather. */
export function useSubfolderStats(
  folderPath: string | undefined,
  revision: number | undefined,
  subfolders: Subfolder[],
  enabled = true,
): void {
  const queryClient = useQueryClient();
  const hasSubfolders = subfolders.length > 0;
  const hasBlankCounts = subfolders.some((entry) => entry.file_count == null);
  const coverOrder = useUiSettings().folderCover;
  const active = enabled && Boolean(folderPath) && Boolean(revision) && hasSubfolders;

  // Track revision changes with blank counts so a reload refetches even if an earlier run settled
  // or is still in flight for an older revision.
  const lastBlankRef = useRef<{ path: string; revision: number } | null>(null);
  useEffect(() => {
    if (!active || !folderPath || !revision || !hasBlankCounts) {
      if (!hasBlankCounts) lastBlankRef.current = null;
      return;
    }
    const prev = lastBlankRef.current;
    if (prev && prev.path === folderPath && prev.revision === revision) return;
    lastBlankRef.current = { path: folderPath, revision };
    const state = queryClient.getQueryState(folderKeys.stats(folderPath, coverOrder));
    if (state && (state.data !== undefined || state.fetchStatus === "fetching")) {
      invalidateSubfolderStats(queryClient, folderPath);
    }
  }, [active, coverOrder, folderPath, hasBlankCounts, queryClient, revision]);

  // Coming back from another program, which may have rewritten a caption, is a cue to recount.
  useEffect(() => {
    if (!active || !folderPath) return;

    const recount = () => invalidateSubfolderStats(queryClient, folderPath);
    const recountIfShown = () => {
      if (document.visibilityState === "visible") recount();
    };
    window.addEventListener("focus", recount);
    document.addEventListener("visibilitychange", recountIfShown);
    return () => {
      window.removeEventListener("focus", recount);
      document.removeEventListener("visibilitychange", recountIfShown);
    };
  }, [active, folderPath, queryClient]);

  useQuery({
    ...subfolderStatsQueryOptions(folderPath ?? "", coverOrder),
    enabled: active,
    // The counts land in the folder listing; nothing reads this query's own state.
    notifyOnChangeProps: [],
  });
}
