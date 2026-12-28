import { useCallback, useEffect, useRef } from "react";
import type { FolderTab } from "@/entities/navigation/folderHistory";
import type { GalleryItemOpenOutcome } from "@/entities/navigation/useGalleryItemDialog";
import { hasQualityFindings } from "@/entities/asset/model/quality";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import type { GalleryItem } from "@/shared/types";

export interface ReviewEditReturnOptions {
  tab: FolderTab;
  /** An editor of the open file fills the window. */
  editing: boolean;
  items: readonly GalleryItem[];
  selectTab: (tab: FolderTab) => Promise<void>;
  openGalleryItem: (path: string, mode: "edit") => GalleryItemOpenOutcome;
  closeGalleryItem: () => void;
  /** The file Review shows once it is open. */
  focusReviewOn: (path: string) => void;
  goBack: () => void;
}

/**
 * Opens a finding's file in the editor, which lives in Files, and returns to Review once that
 * editor closes: to the same finding, or to the next one when the edit settled it.
 */
export function useReviewEditReturn(options: ReviewEditReturnOptions) {
  const { tab, editing } = options;
  const optionsRef = useLatestRef(options);
  const tripRef = useRef<{ path: string; next?: string; editing: boolean } | null>(null);

  useEffect(() => {
    const trip = tripRef.current;
    if (!trip) return;
    if (tab === "files" && editing) {
      trip.editing = true;
      return;
    }
    if (!trip.editing) return;

    tripRef.current = null;
    const { items, closeGalleryItem, focusReviewOn, goBack } = optionsRef.current;
    const stands = items.some((item) => item.file.path === trip.path && hasQualityFindings(item));
    const target = stands ? trip.path : trip.next;
    if (target) focusReviewOn(target);
    closeGalleryItem();
    // On any other tab, browser Back already left the editor.
    if (tab === "files") goBack();
  }, [editing, optionsRef, tab]);

  return useCallback(
    (item: GalleryItem, next?: GalleryItem) => {
      const { selectTab, openGalleryItem } = optionsRef.current;
      void selectTab("files").then(() => {
        if (openGalleryItem(item.file.path, "edit") !== "opened") return;
        tripRef.current = { path: item.file.path, next: next?.file.path, editing: false };
      });
    },
    [optionsRef],
  );
}
