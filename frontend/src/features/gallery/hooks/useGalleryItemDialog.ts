import { useCallback, useMemo, useState } from "react";
import { isModel } from "@/features/gallery/lib/itemKind";
import type { GalleryItem } from "@/shared/types";
import { useChanged } from "@/shared/hooks/useChanged";

/** The item taking over from `removedPath`: the next survivor, else the nearest one before it. */
function successorPath(
  paths: readonly string[],
  removedPath: string,
  isPresent: (path: string) => boolean,
): string | null {
  const index = paths.indexOf(removedPath);
  const after = paths.slice(index + 1).find(isPresent);
  if (after !== undefined) return after;
  for (let before = index - 1; before >= 0; before--) {
    if (isPresent(paths[before])) return paths[before];
  }
  return null;
}

/** Only a visible item opens: the dialog pages through the visible ones. */
export type GalleryItemOpenOutcome = "opened" | "hidden" | "missing";

export function galleryItemOpenOutcome(
  images: readonly GalleryItem[],
  filteredItems: readonly GalleryItem[],
  path: string,
): GalleryItemOpenOutcome {
  if (filteredItems.some((item) => item.path === path)) return "opened";
  return images.some((item) => item.path === path) ? "hidden" : "missing";
}

export function useGalleryItemDialog(
  images: GalleryItem[],
  filteredItems: GalleryItem[],
  resetToken?: unknown,
) {
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [dialogNavigationPaths, setDialogNavigationPaths] = useState<string[] | null>(null);

  if (useChanged(resetToken)) {
    setSelectedPath(null);
    setDialogNavigationPaths(null);
  }

  const dialogItems = useMemo(() => {
    if (!dialogNavigationPaths) return [];
    // One lookup table per listing: a find per path is quadratic on a 10k-item folder.
    const byPath = new Map(images.map((item) => [item.path, item]));
    return dialogNavigationPaths
      .map((path) => byPath.get(path))
      .filter((item): item is GalleryItem => item != null);
  }, [images, dialogNavigationPaths]);

  const selectedIndex = useMemo(() => {
    if (!selectedPath) return -1;
    return dialogItems.findIndex((item) => item.path === selectedPath);
  }, [dialogItems, selectedPath]);

  // A folder push can drop the open item before its delete request returns: advance, never close.
  if (selectedPath && !images.some((item) => item.path === selectedPath)) {
    const present = new Set(images.map((item) => item.path));
    const successor = successorPath(dialogNavigationPaths ?? [], selectedPath, (path) =>
      present.has(path),
    );
    setSelectedPath(successor);
    if (!successor) setDialogNavigationPaths(null);
  }

  const openGalleryItem = useCallback(
    (path: string) => {
      // A path outside the listing would read as a just-deleted item and open its neighbour.
      if (galleryItemOpenOutcome(images, filteredItems, path) !== "opened") return;
      // Media and model files sit in separate sections, so paging stays within the opened one's.
      const opensModel = isModel(filteredItems.find((item) => item.path === path)!);
      setDialogNavigationPaths(
        filteredItems.filter((item) => isModel(item) === opensModel).map((item) => item.path),
      );
      setSelectedPath(path);
    },
    [images, filteredItems],
  );

  const closeGalleryItem = useCallback(() => {
    setSelectedPath(null);
    setDialogNavigationPaths(null);
  }, []);

  const goToPrevious = useCallback(() => {
    if (!selectedPath || selectedIndex < 0 || dialogItems.length === 0) return;
    const nextIndex = (selectedIndex - 1 + dialogItems.length) % dialogItems.length;
    setSelectedPath(dialogItems[nextIndex].path);
  }, [dialogItems, selectedIndex, selectedPath]);

  const goToNext = useCallback(() => {
    if (!selectedPath || selectedIndex < 0 || dialogItems.length === 0) return;
    const nextIndex = (selectedIndex + 1) % dialogItems.length;
    setSelectedPath(dialogItems[nextIndex].path);
  }, [dialogItems, selectedIndex, selectedPath]);

  const goToIndex = useCallback(
    (index: number) => {
      const target = dialogItems[index];
      if (target) setSelectedPath(target.path);
    },
    [dialogItems],
  );

  const removeGalleryItems = useCallback(
    (deletedPaths: readonly string[]) => {
      if (deletedPaths.length === 0) return;
      const removed = new Set(deletedPaths);
      setDialogNavigationPaths((paths) => {
        if (!paths) return null;
        return paths.filter((path) => !removed.has(path));
      });

      setSelectedPath((current) => {
        if (!current || !removed.has(current)) return current;
        return successorPath(dialogNavigationPaths ?? [], current, (path) => !removed.has(path));
      });
    },
    [dialogNavigationPaths],
  );

  const removeGalleryItem = useCallback(
    (deletedPath: string) => removeGalleryItems([deletedPath]),
    [removeGalleryItems],
  );

  const renameGalleryItem = useCallback((path: string, renamedPath: string) => {
    setDialogNavigationPaths(
      (paths) => paths && paths.map((entry) => (entry === path ? renamedPath : entry)),
    );
    setSelectedPath((current) => (current === path ? renamedPath : current));
  }, []);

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
