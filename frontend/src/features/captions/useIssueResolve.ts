import { useCallback, useState } from "react";
import type { GalleryItem } from "@/shared/types";

/**
 * Resolves the open file's caption issue from the inspector, like `useQualityKeep`: state is
 * keyed by path, so paging away mid-request shows nothing on the next file.
 * `resolveIssue` resolves to an error message, or null once resolved.
 */
export function useIssueResolve(
  item: GalleryItem | undefined,
  resolveIssue: () => Promise<string | null>,
  busy: boolean,
) {
  const [resolvingPath, setResolvingPath] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ path: string; message: string } | null>(null);

  const resolve = useCallback(async () => {
    if (!item || busy || resolvingPath !== null) return;
    const path = item.file.path;
    setResolvingPath(path);
    setFailure(null);
    const message = await resolveIssue();
    setResolvingPath(null);
    if (message) setFailure({ path, message });
  }, [busy, item, resolveIssue, resolvingPath]);

  const path = item?.file.path;
  return {
    resolving: resolvingPath !== null && resolvingPath === path,
    error: failure && failure.path === path ? failure.message : null,
    resolve,
  };
}
