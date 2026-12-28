import { useCallback, type RefObject } from "react";
import { useSelectionStore } from "@/entities/asset/selectionStore";
import { NO_GALLERY_FILTERS } from "@/entities/folder/galleryDisplayPreferences";
import { useSearchFilterStore } from "@/entities/folder/searchFilterStore";
import { useGalleryView } from "@/entities/folder/useGalleryView";
import type { ReviewQueueId } from "@/entities/navigation/folderHistory";
import type { EmbeddedGenerateWorkflow } from "@/entities/operation/types";
import type { ReviewSummary } from "@/features/review/reviewSummary";
import type { WorkspaceTransition } from "@/shared/hooks/useWorkspaceTransitions";
import type { CaptionSaveResponse, GalleryItem, OperationId } from "@/shared/types";
import { FolderReviewView } from "@/workspaces/review/FolderReviewView";

interface ReviewWorkspaceProps {
  folderPath: string;
  loading: boolean;
  summary: ReviewSummary;
  queue: ReviewQueueId | undefined;
  focusPath: string | null;
  onConsumeFocusPath: () => void;
  onSelectQueue: (queue: ReviewQueueId) => void;
  onCaptionSaved: (path: string, update: CaptionSaveResponse) => void;
  onItemsDeleted: (paths: string[]) => void | Promise<void>;
  onRefreshFolder: () => void;
  onEditItem: (item: GalleryItem) => void;
  onRequestJob: (jobType: OperationId, paths?: string[], kind?: "selected" | "visible") => void;
  onGenerateFromWorkflow: (workflow: EmbeddedGenerateWorkflow) => void;
  transitionRef: RefObject<WorkspaceTransition | null>;
  suspended: boolean;
}

/**
 * Self-composed Review workspace wrapping `FolderReviewView` and clearing shared
 * selection/filter stores directly when expanding review scope to all files.
 */
export function ReviewWorkspace({
  folderPath,
  loading,
  summary,
  queue,
  focusPath,
  onConsumeFocusPath,
  onSelectQueue,
  onCaptionSaved,
  onItemsDeleted,
  onRefreshFolder,
  onEditItem,
  onRequestJob,
  onGenerateFromWorkflow,
  transitionRef,
  suspended,
}: ReviewWorkspaceProps) {
  const { setFilters } = useGalleryView(folderPath);
  const showAll = useCallback(() => {
    useSelectionStore.getState().clear();
    useSearchFilterStore.getState().clearPicks(folderPath);
    useSearchFilterStore.getState().setSearchQuery("");
    setFilters(NO_GALLERY_FILTERS);
  }, [folderPath, setFilters]);

  return (
    <FolderReviewView
      folderPath={folderPath}
      loading={loading}
      allItems={summary.orderedItems}
      items={summary.reviewItems}
      reviewPaths={summary.reviewPaths}
      queue={queue}
      focusPath={focusPath}
      onConsumeFocusPath={onConsumeFocusPath}
      onSelectQueue={onSelectQueue}
      scope={summary.reviewScope}
      folderCount={summary.folderReviewCount}
      onShowAll={showAll}
      counts={summary.counts}
      onCaptionSaved={onCaptionSaved}
      onItemsDeleted={onItemsDeleted}
      onRefreshFolder={onRefreshFolder}
      onEditItem={onEditItem}
      onRequestJob={onRequestJob}
      onGenerateFromWorkflow={onGenerateFromWorkflow}
      transitionRef={transitionRef}
      suspended={suspended}
    />
  );
}
