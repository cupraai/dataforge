import { useCallback, useEffect, type RefObject } from "react";
import {
  collectAdjacentDialogMediaTargets,
  schedulePrefetchDialogMedia,
} from "@/entities/asset/dialogMediaPrefetch";
import { isResolvableIssueItem } from "@/entities/asset/model/issues";
import { isUncaptionedItem, nextIndexWhere } from "@/entities/asset/reviewJump";
import { useIssueResolve } from "@/features/captions/useIssueResolve";
import { useQualityKeep } from "@/features/review/useQualityKeep";
import { useStagePaging } from "@/features/viewer/useStagePaging";
import { useEscapeKey } from "@/shared/hooks/useEscapeKey";
import { useGlobalShortcut } from "@/shared/hooks/useGlobalShortcut";
import type { WorkspaceAction } from "@/shared/hooks/useWorkspaceTransitions";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import { useNotify } from "@/shared/notifications/notifications";
import type { GalleryItem } from "@/shared/types";
import { useGalleryItemKeys } from "@/workspaces/library/useGalleryItemKeys";

interface UseGalleryItemNavigationOptions {
  items: GalleryItem[];
  index: number;
  item: GalleryItem | undefined;
  caption: string;
  captionLocked: boolean;
  resolveIssue: () => Promise<string | null>;
  busy: boolean;
  childOverlayOpen: boolean;
  suspended: boolean;
  inline: boolean;
  panelRef: RefObject<HTMLDivElement | null>;
  stageRef: RefObject<HTMLDivElement | null>;
  editing: boolean;
  editExpanded: boolean;
  frameMode: boolean;
  fillActive: boolean;
  workspaceFocusView: boolean;
  showingBackupDiff: boolean;
  onLeaveComparison: () => void;
  leave: (action: WorkspaceAction) => Promise<void>;
  closeDialog: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onGoTo?: (index: number) => void;
  flushPendingSave: () => Promise<boolean>;
  onFocusCaptionOf: (path: string | null) => void;
  onDelete: () => void;
  selecting: boolean;
  onMove?: () => void;
  onToggleSelect?: (path: string) => void;
  onApplyEdit?: () => void;
  onEdit?: () => void;
  onRename?: () => void;
  onToggleStar?: () => void;
  onCaptureFrame?: () => void;
  onToggleFocusView?: () => void;
  onExitFrameMode: () => void;
  onExitEditMode: () => void;
  onUndoDraft: () => void;
  onRedoDraft: () => void;
  onExitFocusView?: () => void;
  onResolveIssue?: (item: GalleryItem) => void;
  onReviewCandidate?: (item: GalleryItem) => void;
  onResolveDuplicate?: (item: GalleryItem) => void;
  onReviewQuality?: (item: GalleryItem) => void;
  onCopied?: () => void | Promise<void>;
}

/** Wires review jump handlers, adjacent media prefetch, stage paging, and keyboard shortcuts. */
export function useGalleryItemNavigation({
  items,
  index,
  item,
  caption,
  captionLocked,
  resolveIssue,
  busy,
  childOverlayOpen,
  suspended,
  inline,
  panelRef,
  stageRef,
  editing,
  editExpanded,
  frameMode,
  fillActive,
  workspaceFocusView,
  showingBackupDiff,
  onLeaveComparison,
  leave,
  closeDialog,
  onPrevious,
  onNext,
  onGoTo,
  flushPendingSave,
  onFocusCaptionOf,
  onDelete,
  selecting,
  onMove,
  onToggleSelect,
  onApplyEdit,
  onEdit,
  onRename,
  onToggleStar,
  onCaptureFrame,
  onToggleFocusView,
  onExitFrameMode,
  onExitEditMode,
  onUndoDraft,
  onRedoDraft,
  onExitFocusView,
  onResolveIssue,
  onReviewCandidate,
  onResolveDuplicate,
  onReviewQuality,
  onCopied,
}: UseGalleryItemNavigationOptions) {
  const notify = useNotify();
  const hasIssue = item ? isResolvableIssueItem(item) : false;
  const issueResolve = useIssueResolve(item, resolveIssue, busy);
  const qualityKeep = useQualityKeep(item, onCopied);

  useEffect(
    () => schedulePrefetchDialogMedia(collectAdjacentDialogMediaTargets(items, index)),
    [index, items],
  );
  useStagePaging(stageRef, item?.file.path, index, items.length, !editExpanded);

  const handleResolveIssue = useCallback(() => {
    if (!item || busy || !onResolveIssue) return;
    void leave(() =>
      onResolveIssue({ ...item, caption: { ...item.caption, description: caption } }),
    );
  }, [busy, caption, leave, item, onResolveIssue]);

  const handleReviewCandidate = useCallback(() => {
    if (!item || busy || !onReviewCandidate) return;
    void leave(() => onReviewCandidate(item));
  }, [busy, leave, item, onReviewCandidate]);

  const handleResolveDuplicate = useCallback(() => {
    if (!item || busy || !onResolveDuplicate) return;
    void leave(() => onResolveDuplicate(item));
  }, [busy, leave, item, onResolveDuplicate]);

  const handleReviewQuality = useCallback(() => {
    if (!item || busy || !onReviewQuality) return;
    void leave(() => onReviewQuality(item));
  }, [busy, leave, item, onReviewQuality]);

  const handleSaveAndNext = useCallback(() => {
    if (busy) return;
    if (items.length < 2) {
      void flushPendingSave();
      return;
    }
    void leave(onNext);
  }, [busy, flushPendingSave, items.length, leave, onNext]);

  const handleNextUncaptioned = useCallback(() => {
    if (busy) return;
    const target = nextIndexWhere(items, index, isUncaptionedItem, 1);
    if (target < 0 || !onGoTo) {
      notify({ variant: "warning", message: "No other uncaptioned files." });
      void flushPendingSave();
      return;
    }
    void leave(() => onGoTo(target));
  }, [busy, flushPendingSave, index, items, leave, notify, onGoTo]);

  const draftHistoryKeys = {
    enabled: editing && !busy && !childOverlayOpen && !suspended && !fillActive,
    whenLocked: true,
  };
  useGlobalShortcut(SHORTCUTS.editUndo, onUndoDraft, draftHistoryKeys);
  useGlobalShortcut(SHORTCUTS.editRedo, onRedoDraft, draftHistoryKeys);

  useGalleryItemKeys({
    items,
    index,
    item,
    blocked: childOverlayOpen || busy,
    inline,
    panelRef,
    modeOwnsKeys: editExpanded,
    showingBackupDiff,
    onLeaveComparison,
    leave,
    onClose: closeDialog,
    onPrevious,
    onNext,
    onGoTo,
    flushPendingSave,
    onFocusCaptionOf,
    onDelete,
    selecting,
    onMove,
    onToggleSelect,
    onApplyEdit,
    onMarkResolved: hasIssue && !captionLocked ? () => void issueResolve.resolve() : undefined,
    onEdit,
    onRename,
    onToggleStar,
    onCaptureFrame,
    onToggleFocusView,
  });

  useEscapeKey(onExitFrameMode, frameMode && !busy && !childOverlayOpen);
  useEscapeKey(onExitEditMode, editing && !busy && !childOverlayOpen);
  // One step back at a time: Focus, then the docked inspector, then the gallery alone.
  useEscapeKey(
    () => (onExitFocusView ? onExitFocusView() : closeDialog()),
    workspaceFocusView && !editing && !busy && !childOverlayOpen && !showingBackupDiff,
  );

  return {
    hasIssue,
    issueResolve,
    qualityKeep,
    handleResolveIssue,
    handleReviewCandidate,
    handleResolveDuplicate,
    handleReviewQuality,
    handleSaveAndNext,
    handleNextUncaptioned,
  };
}
