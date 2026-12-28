import { useCallback, useEffect, useState } from "react";
import { folderKey, foldersMatch } from "@/shared/lib/folderPath";
import type { GalleryItem } from "@/shared/types";

/** How long an exported video may take to show up in the listing before the open gives up. */
const OPEN_EXPORT_TIMEOUT_MS = 15_000;

interface PendingGalleryOpen {
  path: string;
  folder: string;
}

interface UsePendingGalleryOpenOptions {
  folderPath: string | undefined;
  loading: boolean;
  filteredItems: readonly GalleryItem[];
  openGalleryItem: (path: string) => void;
}

/** Opens a target file once its folder finishes loading (fresh export or Starred jump). */
export function usePendingGalleryOpen({
  folderPath,
  loading,
  filteredItems,
  openGalleryItem,
}: UsePendingGalleryOpenOptions) {
  const [pendingOpen, setPendingOpen] = useState<PendingGalleryOpen | null>(null);

  useEffect(() => {
    if (!pendingOpen) return;
    const arrived = !loading && foldersMatch(folderPath, pendingOpen.folder);
    const key = folderKey(pendingOpen.path);
    const target = arrived && filteredItems.find((item) => folderKey(item.file.path) === key);
    if (target) {
      // Opening may start a workspace transition, so it waits for the commit.
      // oxlint-disable-next-line react-hooks/set-state-in-effect -- paired with the open
      setPendingOpen(null);
      openGalleryItem(target.file.path);
      return;
    }
    const timer = window.setTimeout(() => setPendingOpen(null), OPEN_EXPORT_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [filteredItems, folderPath, loading, openGalleryItem, pendingOpen]);

  return useCallback((path: string, folder: string) => {
    setPendingOpen({ path, folder });
  }, []);
}
