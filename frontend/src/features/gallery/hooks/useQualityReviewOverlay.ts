import { useCallback, useRef, useState } from "react";
import { useDeleteLeftoversNotice } from "@/features/gallery/hooks/useDeleteLeftoversNotice";
import { useDeleteUndoNotice } from "@/features/gallery/hooks/useDeleteUndoNotice";
import { pathBaseName } from "@/features/gallery/lib/mediaActionMessages";
import { listQualityItems } from "@/features/gallery/lib/quality";
import { useNotify } from "@/shared/notifications/notifications";
import type { GalleryItem, MediaDeleteResponse } from "@/shared/types";

interface UseQualityReviewOverlayOptions {
  /** Takes a deleted file out of the gallery; also what an Undo restores it through. */
  onItemsRemoved: (paths: string[]) => void | Promise<void>;
  refresh: () => void | Promise<void>;
  onReturnToItem?: (path: string) => void;
}

export function useQualityReviewOverlay({
  onItemsRemoved,
  refresh,
  onReturnToItem,
}: UseQualityReviewOverlayOptions) {
  const notify = useNotify();
  const notifyDeleteLeftovers = useDeleteLeftoversNotice();
  const notifyDeleteUndo = useDeleteUndoNotice();
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const [items, setItems] = useState<GalleryItem[]>([]);
  // A ref: the dialog can delete its last file and close in one tick, before state would update.
  const returnPathRef = useRef<string | null>(null);

  const openQualityReview = useCallback(
    (sourceItems: readonly GalleryItem[], originPath?: string) => {
      const flagged = listQualityItems(sourceItems);
      if (flagged.length === 0) {
        notify({
          variant: "warning",
          message: originPath
            ? `${pathBaseName(originPath)} has no quality findings left.`
            : "No quality findings to review.",
        });
        return;
      }
      setItems(flagged);
      setIndex(0);
      returnPathRef.current = originPath ?? null;
      setOpen(true);
    },
    [notify],
  );

  const closeQualityReview = useCallback(() => {
    setOpen(false);
    setIndex(0);
    setItems([]);
    const returnPath = returnPathRef.current;
    returnPathRef.current = null;
    if (returnPath) onReturnToItem?.(returnPath);
  }, [onReturnToItem]);

  const handleDeleted = useCallback(
    (path: string, result: MediaDeleteResponse) => {
      if (returnPathRef.current === path) returnPathRef.current = null;
      notifyDeleteLeftovers([result]);
      notifyDeleteUndo([result], refresh);
      void onItemsRemoved([path]);
    },
    [notifyDeleteLeftovers, notifyDeleteUndo, onItemsRemoved, refresh],
  );

  return {
    openQualityReview,
    overlay: {
      open,
      items,
      index,
      onClose: closeQualityReview,
      onIndexChange: setIndex,
      onDeleted: handleDeleted,
      onEdited: refresh,
    },
  };
}
