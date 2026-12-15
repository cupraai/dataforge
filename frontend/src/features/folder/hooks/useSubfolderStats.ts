import { useEffect } from "react";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  folderKeys,
  oweSubfolderRecount,
  subfolderStatsQueryOptions,
} from "@/features/folder/lib/folderQuery";
import { useUiSettings } from "@/shared/preferences/uiPreferences";
import type { FolderCoverOrder, Subfolder } from "@/shared/types";

/** Fills in the counts a listing leaves out of its subfolders, which are slow to gather. */
export function useSubfolderStats(
  folderPath: string | undefined,
  fingerprint: string | undefined,
  subfolders: Subfolder[],
  enabled = true,
): void {
  const queryClient = useQueryClient();
  const hasSubfolders = subfolders.length > 0;

  // Coming back from another program, which may have rewritten a caption, is a cue to recount.
  useEffect(() => {
    if (!enabled || !folderPath || !fingerprint || !hasSubfolders) return;

    const owe = () => oweSubfolderRecount(queryClient, folderPath);
    const oweIfShown = () => {
      if (document.visibilityState === "visible") owe();
    };
    window.addEventListener("focus", owe);
    document.addEventListener("visibilitychange", oweIfShown);
    return () => {
      window.removeEventListener("focus", owe);
      document.removeEventListener("visibilitychange", oweIfShown);
    };
  }, [enabled, fingerprint, folderPath, hasSubfolders, queryClient]);

  // Written by the folder read when it kept old counts on screen; nothing fetches it.
  const { data: owedFingerprint } = useQuery<string | null>({
    queryKey: folderKeys.recount(folderPath ?? ""),
    queryFn: skipToken,
    enabled: Boolean(folderPath),
  });
  // Written by each merge, so a changed Folder mosaic setting shows on held listings too.
  const { data: coveredOrder } = useQuery<FolderCoverOrder>({
    queryKey: folderKeys.coverOrder(folderPath ?? ""),
    queryFn: skipToken,
    enabled: Boolean(folderPath),
  });
  const coverOrder = useUiSettings().folderCover;
  const needsCounts =
    (owedFingerprint != null && owedFingerprint === fingerprint) ||
    subfolders.some((entry) => entry.file_count == null) ||
    (hasSubfolders && coveredOrder !== undefined && coveredOrder !== coverOrder);

  useQuery({
    ...subfolderStatsQueryOptions(folderPath ?? "", fingerprint ?? "", coverOrder),
    enabled: enabled && Boolean(folderPath) && needsCounts,
    // The counts land in the folder listing; nothing reads this query's own state.
    notifyOnChangeProps: [],
  });
}
