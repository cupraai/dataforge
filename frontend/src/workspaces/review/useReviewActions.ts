import { useCallback, useMemo, useState } from "react";
import { isCandidateItem } from "@/entities/asset/model/candidateReview";
import { countDuplicates, isDuplicateItem } from "@/entities/asset/model/duplicates";
import { isResolvableIssueItem } from "@/entities/asset/model/issues";
import { countQualityFindings, hasQualityFindings } from "@/entities/asset/model/quality";
import type { InstructionKind } from "@/entities/caption/folderInstructions";
import type {
  FolderTab,
  FolderTabTarget,
  ReviewQueueId,
} from "@/entities/navigation/folderHistory";
import { useSettleAllCandidates } from "@/features/review/useSettleAllCandidates";
import { useSidecarSweep } from "@/features/review/useSidecarSweep";
import { parentFolderPath } from "@/shared/lib/folderPath";
import type { GalleryItem } from "@/shared/types";

interface UseReviewActionsOptions {
  folderPath: string | undefined;
  folderLabel: string;
  starredView: boolean;
  items: readonly GalleryItem[];
  issueCount: number;
  selectedPaths: Set<string> | null;
  refreshFolder: () => Promise<unknown> | void;
  closeGalleryItem: () => void;
  selectTab: (
    nextTab: FolderTab,
    options?: { queue?: ReviewQueueId; doc?: InstructionKind; replace?: boolean },
  ) => unknown;
  openFolderTab: (path: string, target: FolderTabTarget) => unknown;
}

/**
 * Owns Review navigation, focus handoff from Library/Starred, sidecar sweep,
 * and bulk candidate settlement actions.
 */
export function useReviewActions({
  folderPath,
  folderLabel,
  starredView,
  items,
  issueCount,
  selectedPaths,
  refreshFolder,
  closeGalleryItem,
  selectTab,
  openFolderTab,
}: UseReviewActionsOptions) {
  const duplicateFileCount = useMemo(() => countDuplicates([...items]), [items]);
  const qualityFileCount = useMemo(() => countQualityFindings([...items]), [items]);
  const emptyCaptionCount = useMemo(
    () => items.filter((item) => item.caption.status === "empty").length,
    [items],
  );
  const candidateSourcePaths = useMemo(
    () => items.filter(isCandidateItem).map((item) => item.file.path),
    [items],
  );

  const sidecarSweep = useSidecarSweep({
    folderPath,
    folderLabel,
    issueCount,
    duplicateCount: duplicateFileCount,
    qualityCount: qualityFileCount,
    emptyCaptionCount,
    onSwept: () => void refreshFolder(),
  });

  const settleAllCandidates = useSettleAllCandidates({
    folderPath,
    folderLabel,
    folderItemCount: items.length,
    candidatePaths: candidateSourcePaths,
    selectedPaths,
    onSettled: () => void refreshFolder(),
  });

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
      closeGalleryItem();
      void openFolderTab(parentFolderPath(item.file.path), { tab: "review", queue: nextQueue });
    },
    [closeGalleryItem, folderPath, openFolderTab, selectTab, starredView],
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

  return {
    sidecarSweep,
    settleAllCandidates,
    focusPath,
    focusReviewOn: setFocusPath,
    consumeFocusPath,
    openTab,
    resolveIssue,
    reviewCandidate,
    resolveDuplicate,
    reviewQuality,
  };
}
