import { useCallback, useLayoutEffect, useMemo } from "react";
import { isModel } from "@/entities/asset/model/itemKind";
import {
  successorPath,
  UNSET_VIEWER_RESET_TOKEN,
  useViewerStore,
} from "@/entities/navigation/viewerStore";
import type { GalleryItemOpenOutcome } from "@/entities/operation/automationActions";
import type { GalleryItem } from "@/shared/types";

/** Only a visible item opens: the dialog pages through the visible ones. */
export function galleryItemOpenOutcome(
  images: readonly GalleryItem[],
  filteredItems: readonly GalleryItem[],
  path: string,
): GalleryItemOpenOutcome {
  if (filteredItems.some((item) => item.file.path === path)) return "opened";
  return images.some((item) => item.file.path === path) ? "hidden" : "missing";
}

export function useGalleryItemDialog(
  images: GalleryItem[],
  filteredItems: GalleryItem[],
  resetToken?: unknown,
) {
  const storedSelectedPath = useViewerStore((state) => state.selectedPath);
  const storedNavigationPaths = useViewerStore((state) => state.navigationPaths);
  const storedResetToken = useViewerStore((state) => state.resetToken);
  const pendingRename = useViewerStore((state) => state.pendingRename);
  const openInStore = useViewerStore((state) => state.open);
  const setSelectedPath = useViewerStore((state) => state.setSelectedPath);
  const setAfterMissing = useViewerStore((state) => state.setAfterMissing);
  const syncResetToken = useViewerStore((state) => state.syncResetToken);
  const clearPendingRename = useViewerStore((state) => state.clearPendingRename);
  const closeGalleryItem = useViewerStore((state) => state.close);
  const removeGalleryItems = useViewerStore((state) => state.removePaths);
  const renameGalleryItem = useViewerStore((state) => state.renamePath);

  const isResetting =
    storedResetToken !== UNSET_VIEWER_RESET_TOKEN && !Object.is(storedResetToken, resetToken);

  useLayoutEffect(() => {
    syncResetToken(resetToken);
  }, [resetToken, syncResetToken]);

  const rawSelectedPath = isResetting ? null : storedSelectedPath;
  const rawNavigationPaths = isResetting ? null : storedNavigationPaths;

  const present = useMemo(() => new Set(images.map((item) => item.file.path)), [images]);
  const awaitingRenamePatch = Boolean(
    pendingRename &&
    rawSelectedPath === pendingRename.to &&
    !present.has(pendingRename.to) &&
    present.has(pendingRename.from),
  );
  const missingSelected = Boolean(
    rawSelectedPath && !present.has(rawSelectedPath) && !awaitingRenamePatch,
  );

  // A folder push can drop the open item before its delete request returns: advance, never close.
  const selectedPath = missingSelected
    ? successorPath(rawNavigationPaths ?? [], rawSelectedPath!, (path) => present.has(path))
    : rawSelectedPath;
  const dialogNavigationPaths = missingSelected && !selectedPath ? null : rawNavigationPaths;

  useLayoutEffect(() => {
    if (pendingRename && !awaitingRenamePatch) clearPendingRename();
  }, [awaitingRenamePatch, clearPendingRename, pendingRename]);

  useLayoutEffect(() => {
    if (!missingSelected) return;
    setAfterMissing(selectedPath);
  }, [missingSelected, selectedPath, setAfterMissing]);

  const dialogItems = useMemo(() => {
    if (!dialogNavigationPaths) return [];
    // One lookup table per listing: a find per path is quadratic on a 10k-item folder.
    const byPath = new Map(images.map((item) => [item.file.path, item]));
    return dialogNavigationPaths
      .map((path) => byPath.get(path))
      .filter((item): item is GalleryItem => item != null);
  }, [images, dialogNavigationPaths]);

  const selectedIndex = useMemo(() => {
    if (!selectedPath) return -1;
    return dialogItems.findIndex((item) => item.file.path === selectedPath);
  }, [dialogItems, selectedPath]);

  const openGalleryItem = useCallback(
    (path: string) => {
      // A path outside the listing would read as a just-deleted item and open its neighbour.
      if (galleryItemOpenOutcome(images, filteredItems, path) !== "opened") return;
      // Media and model files sit in separate sections, so paging stays within the opened one's.
      const opensModel = isModel(filteredItems.find((item) => item.file.path === path)!.file);
      openInStore(
        path,
        filteredItems
          .filter((item) => isModel(item.file) === opensModel)
          .map((item) => item.file.path),
      );
    },
    [images, filteredItems, openInStore],
  );

  const goToPrevious = useCallback(() => {
    if (!selectedPath || selectedIndex < 0 || dialogItems.length === 0) return;
    const nextIndex = (selectedIndex - 1 + dialogItems.length) % dialogItems.length;
    setSelectedPath(dialogItems[nextIndex].file.path);
  }, [dialogItems, selectedIndex, selectedPath, setSelectedPath]);

  const goToNext = useCallback(() => {
    if (!selectedPath || selectedIndex < 0 || dialogItems.length === 0) return;
    const nextIndex = (selectedIndex + 1) % dialogItems.length;
    setSelectedPath(dialogItems[nextIndex].file.path);
  }, [dialogItems, selectedIndex, selectedPath, setSelectedPath]);

  const goToIndex = useCallback(
    (index: number) => {
      const target = dialogItems[index];
      if (target) setSelectedPath(target.file.path);
    },
    [dialogItems, setSelectedPath],
  );

  const removeGalleryItem = useCallback(
    (deletedPath: string) => removeGalleryItems([deletedPath]),
    [removeGalleryItems],
  );

  return {
    selectedPath,
    selectedIndex,
    dialogItems,
    openGalleryItem,
    closeGalleryItem,
    goToPrevious,
    goToNext,
    goToIndex,
    removeGalleryItem,
    removeGalleryItems,
    renameGalleryItem,
  };
}
