import { useCallback, useMemo, useState } from "react";
import { isCandidateItem } from "@/entities/asset/model/candidateReview";
import { isDuplicateItem } from "@/entities/asset/model/duplicates";
import { isResolvableIssueItem } from "@/entities/asset/model/issues";
import { hasQualityFindings } from "@/entities/asset/model/quality";
import type { InstructionKind } from "@/entities/caption/folderInstructions";
import type {
  FolderTab,
  FolderTabTarget,
  ReviewQueueId,
} from "@/entities/navigation/folderHistory";
import { useViewerStore } from "@/entities/navigation/viewerStore";
import { parentFolderPath } from "@/shared/lib/folderPath";
import type { GalleryItem } from "@/shared/types";

interface UseReviewActionsOptions {
  folderPath: string | undefined;
  starredView: boolean;
  selectTab: (
    nextTab: FolderTab,
    options?: { queue?: ReviewQueueId; doc?: InstructionKind; replace?: boolean },
  ) => unknown;
  openFolderTab: (path: string, target: FolderTabTarget) => unknown;
}

/** Owns Review tab navigation and focus handoff from Library/Starred. */
export function useReviewActions({
  folderPath,
  starredView,
  selectTab,
  openFolderTab,
}: UseReviewActionsOptions) {
  const [focusPath, setFocusPath] = useState<string | null>(null);
  const consumeFocusPath = useCallback(() => setFocusPath(null), []);

  const openTab = useCallback(
    (nextQueue: ReviewQueueId, targetPath?: string) => {
      if (targetPath) setFocusPath(targetPath);
      void selectTab("review", { queue: nextQueue });
    },
    [selectTab],
  );

  // Opens Review on the file's own folder (same folder here, or parent folder from Starred).
  const openItemReview = useCallback(
    (nextQueue: ReviewQueueId, item: GalleryItem) => {
      setFocusPath(item.file.path);
      if (!starredView && folderPath) {
        void selectTab("review", { queue: nextQueue });
        return;
      }
      useViewerStore.getState().close();
      void openFolderTab(parentFolderPath(item.file.path), { tab: "review", queue: nextQueue });
    },
    [folderPath, openFolderTab, selectTab, starredView],
  );

  const reviewCandidate = useCallback(
    (item: GalleryItem) => {
      if (isCandidateItem(item)) openItemReview("candidates", item);
    },
    [openItemReview],
  );
  const resolveDuplicate = useCallback(
    (item: GalleryItem) => {
      if (isDuplicateItem(item)) openItemReview("duplicates", item);
    },
    [openItemReview],
  );
  const reviewQuality = useCallback(
    (item: GalleryItem) => {
      if (hasQualityFindings(item)) openItemReview("quality", item);
    },
    [openItemReview],
  );
  const resolveIssue = useCallback(
    (item: GalleryItem) => {
      if (isResolvableIssueItem(item)) openItemReview("issues", item);
    },
    [openItemReview],
  );

  return useMemo(
    () => ({
      focusPath,
      focusReviewOn: setFocusPath,
      consumeFocusPath,
      openTab,
      resolveIssue,
      reviewCandidate,
      resolveDuplicate,
      reviewQuality,
    }),
    [
      consumeFocusPath,
      focusPath,
      openTab,
      resolveDuplicate,
      resolveIssue,
      reviewCandidate,
      reviewQuality,
    ],
  );
}
