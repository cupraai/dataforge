import { useCallback, useEffect, useState } from "react";
import { folderKey, foldersMatch } from "@/shared/lib/folderPath";
import { useGallerySessionStore } from "@/workspaces/library/gallerySessionStore";

/** How long an exported video may take to show up in the listing before the open gives up. */
const OPEN_EXPORT_TIMEOUT_MS = 15_000;

interface PendingGalleryOpen {
  path: string;
  folder: string;
}

interface UsePendingGalleryOpenOptions {
  folderPath: string | undefined;
  loading: boolean;
}

/** Opens a target file once its folder finishes loading (fresh export or Starred jump). */
export function usePendingGalleryOpen({ folderPath, loading }: UsePendingGalleryOpenOptions) {
  const [pendingOpen, setPendingOpen] = useState<PendingGalleryOpen | null>(null);
  // Subscribe only to filtered items so unrelated session updates never re-render AppContent.
  const filteredItems = useGallerySessionStore((state) =>
    pendingOpen ? state.session?.query.filteredItems : undefined,
  );

  useEffect(() => {
    if (!pendingOpen) return;
    const arrived = !loading && foldersMatch(folderPath, pendingOpen.folder);
    const key = folderKey(pendingOpen.path);
    const target = arrived && filteredItems?.find((item) => folderKey(item.file.path) === key);
    if (target) {
      // Opening may start a workspace transition, so it waits for the commit.
      // oxlint-disable-next-line react-hooks/set-state-in-effect -- paired with the open
      setPendingOpen(null);
      useGallerySessionStore.getState().session?.openGalleryItem(target.file.path);
      return;
    }
    const timer = window.setTimeout(() => setPendingOpen(null), OPEN_EXPORT_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [filteredItems, folderPath, loading, pendingOpen]);

  return useCallback((path: string, folder: string) => {
    setPendingOpen({ path, folder });
  }, []);
}
