import { useCallback, useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { deleteMedia } from "@/entities/asset/api/media";
import { dismissQualityFindings } from "@/entities/asset/api/quality";
import {
  isOrphanedCandidate,
  type CandidateReviewEntry,
} from "@/entities/asset/model/candidateReview";
import { saveCaption } from "@/entities/caption/api/captions";
import { acceptCandidate, rejectCandidate } from "@/entities/comfy/comfyCandidates";
import type { ReviewQueueId } from "@/entities/navigation/folderHistory";
import { useDeleteLeftoversNotice } from "@/features/files/useDeleteLeftoversNotice";
import { useDeleteUndoNotice } from "@/features/files/useDeleteUndoNotice";
import { dismissDuplicateGroup, resolveDuplicateGroup } from "@/features/review/duplicates";
import { formatApiError, isApiErrorCode } from "@/shared/api/http";
import type { WorkspaceAction } from "@/shared/hooks/useWorkspaceTransitions";
import { isEditableTarget } from "@/shared/lib/isEditableTarget";
import {
  matchesShortcut,
  pressedDigit,
  queueIndexAfter,
  queueStepFor,
  SHORTCUTS,
} from "@/shared/lib/shortcuts";
import type {
  CaptionSaveResponse,
  DuplicateGroup,
  DuplicateGroupsResponse,
  GalleryItem,
} from "@/shared/types";
import { isEditableQualityItem, type sortDuplicateMembers } from "./reviewHelpers";
import type { ActiveConfirm, PendingAction } from "./reviewQueueMeta";

interface UseFolderReviewActionsOptions {
  folderPath: string;
  items: readonly GalleryItem[];
  activeQueue: ReviewQueueId;
  activeLength: number;
  clampedIndex: number;
  activeIssueItem: GalleryItem | undefined;
  activeQualityItem: GalleryItem | undefined;
  activeDuplicateGroup: DuplicateGroup | undefined;
  activeCandidateEntry: CandidateReviewEntry | undefined;
  duplicateGroupRanked: ReturnType<typeof sortDuplicateMembers> | null;
  activeKeeper: GalleryItem | null;
  activeDiscardMembers: GalleryItem[];
  deletesToTrash: boolean;
  qualityItems: readonly GalleryItem[];
  duplicatesData: DuplicateGroupsResponse | undefined;
  candidatesData: readonly GalleryItem[] | undefined;
  duplicatesQueryKey: readonly ["review-duplicates", string];
  candidatesQueryKey: readonly ["review-candidates", string];
  issueCaptionText: string;
  issueCaptionLocked: boolean;
  baseRevisionFor: (path: string) => string | null;
  keepMetadata: boolean;
  busy: boolean;
  anyOverlayOpen: boolean;
  setPending: (next: PendingAction) => void;
  setActionError: (next: string | null) => void;
  setConfirm: (next: ActiveConfirm) => void;
  setStickyQueue: (next: ReviewQueueId) => void;
  setIndexForQueue: (queueId: ReviewQueueId, nextIndex: number) => void;
  setKeeperSelection: (next: { groupId: string; path: string } | null) => void;
  setSettledQualityPaths: (updater: (current: ReadonlySet<string>) => ReadonlySet<string>) => void;
  markDone: (queueId: ReviewQueueId) => void;
  requestDiscard: (action: WorkspaceAction) => Promise<void>;
  onSelectQueue: (queue: ReviewQueueId) => void;
  onCaptionSaved: (path: string, update: CaptionSaveResponse) => void;
  onItemsDeleted: (paths: string[]) => void | Promise<void>;
  onRefreshFolder: () => void | Promise<void>;
  onEditItem: (item: GalleryItem, next?: GalleryItem) => void;
}

/** Handles mutations, synchronous race guards, navigation, and keyboard shortcuts for Review. */
export function useFolderReviewActions({
  folderPath,
  items,
  activeQueue,
  activeLength,
  clampedIndex,
  activeIssueItem,
  activeQualityItem,
  activeDuplicateGroup,
  activeCandidateEntry,
  duplicateGroupRanked,
  activeKeeper,
  activeDiscardMembers,
  deletesToTrash,
  qualityItems,
  duplicatesData,
  candidatesData,
  duplicatesQueryKey,
  candidatesQueryKey,
  issueCaptionText,
  issueCaptionLocked,
  baseRevisionFor,
  keepMetadata,
  busy,
  anyOverlayOpen,
  setPending,
  setActionError,
  setConfirm,
  setStickyQueue,
  setIndexForQueue,
  setKeeperSelection,
  setSettledQualityPaths,
  markDone,
  requestDiscard,
  onSelectQueue,
  onCaptionSaved,
  onItemsDeleted,
  onRefreshFolder,
  onEditItem,
}: UseFolderReviewActionsOptions) {
  const queryClient = useQueryClient();
  const notifyDeleteLeftovers = useDeleteLeftoversNotice();
  const notifyDeleteUndo = useDeleteUndoNotice();

  // Synchronous race guards: rapid Ctrl+Enter / Ctrl+Backspace presses never apply to the next file.
  const inFlightRef = useRef(false);
  const settledKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    inFlightRef.current = false;
  }, [folderPath]);

  // A decision counts once for the lists it was made on; a file flagged anew can be decided anew.
  useEffect(() => {
    settledKeysRef.current = new Set();
  }, [folderPath, items, duplicatesData, candidatesData]);

  const goTo = useCallback(
    (nextIndex: number) => {
      if (inFlightRef.current || busy || activeLength === 0) return;
      const clamped = Math.min(Math.max(nextIndex, 0), activeLength - 1);
      if (clamped === clampedIndex) return;
      void requestDiscard(() => {
        setIndexForQueue(activeQueue, clamped);
      });
    },
    [activeLength, activeQueue, busy, clampedIndex, requestDiscard, setIndexForQueue],
  );

  const selectQueueGuarded = useCallback(
    (nextQueue: ReviewQueueId) => {
      if (nextQueue === activeQueue || inFlightRef.current || busy) return;
      void requestDiscard(() => {
        setStickyQueue(nextQueue);
        onSelectQueue(nextQueue);
      });
    },
    [activeQueue, busy, onSelectQueue, requestDiscard, setStickyQueue],
  );

  // --- Action 1: Caption issues ---
  const handleResolveIssue = useCallback(async () => {
    const target = activeIssueItem;
    if (!target || inFlightRef.current || issueCaptionLocked) return;
    const settleKey = `issue:${target.file.path}`;
    if (settledKeysRef.current.has(settleKey)) return;

    inFlightRef.current = true;
    setPending("resolve-issue");
    setActionError(null);

    try {
      const result = await saveCaption(target.file.path, issueCaptionText.trim(), {
        baseRevision: baseRevisionFor(target.file.path),
        resolveIssue: true,
      });
      settledKeysRef.current.add(settleKey);
      onCaptionSaved(target.file.path, result);
      markDone("issues");
    } catch (caught) {
      setActionError(
        isApiErrorCode(caught, "caption_conflict")
          ? "The caption changed elsewhere since it was opened, so it was not saved."
          : formatApiError(caught),
      );
    } finally {
      inFlightRef.current = false;
      setPending(null);
    }
  }, [
    activeIssueItem,
    baseRevisionFor,
    issueCaptionLocked,
    issueCaptionText,
    markDone,
    onCaptionSaved,
    setActionError,
    setPending,
  ]);

  // --- Action 2: Duplicates ---
  const handleDuplicatesRestored = useCallback(async () => {
    await onRefreshFolder();
    await queryClient.invalidateQueries({ queryKey: duplicatesQueryKey });
  }, [duplicatesQueryKey, onRefreshFolder, queryClient]);

  /** Takes a decided group, or the members already deleted from it, out of the queue. */
  const dropDuplicates = useCallback(
    async (groupId: string, paths?: readonly string[]) => {
      // An answer still on its way would bring them back.
      await queryClient.cancelQueries({ queryKey: duplicatesQueryKey });
      queryClient.setQueryData<DuplicateGroupsResponse>(
        duplicatesQueryKey,
        (current) =>
          current && {
            ...current,
            groups: current.groups.flatMap((group) => {
              if (group.group !== groupId) return [group];
              const members = paths
                ? group.members.filter((member) => !paths.includes(member.file.path))
                : [];
              return members.length > 1 ? [{ ...group, members }] : [];
            }),
          },
      );
    },
    [duplicatesQueryKey, queryClient],
  );

  const executeResolveDuplicate = useCallback(
    async (group: DuplicateGroup, keepPath: string, discardMembers: GalleryItem[]) => {
      if (inFlightRef.current || discardMembers.length === 0) return;
      const settleKey = `dupe:${group.group}`;
      if (settledKeysRef.current.has(settleKey)) return;

      inFlightRef.current = true;
      setConfirm(null);
      setPending("resolve-duplicate");
      setActionError(null);

      try {
        const result = await resolveDuplicateGroup(
          keepPath,
          discardMembers.map((member) => member.file.path),
        );
        notifyDeleteLeftovers(result.deletes);
        notifyDeleteUndo(result.deletes, () => {
          void handleDuplicatesRestored();
        });

        const removedPaths = result.deletes.map((entry) => entry.path);
        if (result.failed.length > 0) {
          if (removedPaths.length > 0) {
            await dropDuplicates(group.group, removedPaths);
            await onItemsDeleted(removedPaths);
          }
          setActionError(`Could not delete ${result.failed.join(", ")}.`);
          return;
        }

        settledKeysRef.current.add(settleKey);
        await dropDuplicates(group.group);
        markDone("duplicates");
        await onItemsDeleted(discardMembers.map((member) => member.file.path));
      } catch (caught) {
        setActionError(formatApiError(caught));
      } finally {
        inFlightRef.current = false;
        setPending(null);
      }
    },
    [
      dropDuplicates,
      handleDuplicatesRestored,
      markDone,
      notifyDeleteLeftovers,
      notifyDeleteUndo,
      onItemsDeleted,
      setActionError,
      setConfirm,
      setPending,
    ],
  );

  const requestResolveDuplicate = useCallback(() => {
    if (!activeDuplicateGroup || !activeKeeper || activeDiscardMembers.length === 0) return;
    if (inFlightRef.current) return;
    if (deletesToTrash) {
      void executeResolveDuplicate(
        activeDuplicateGroup,
        activeKeeper.file.path,
        activeDiscardMembers,
      );
    } else {
      setConfirm({
        kind: "duplicate-permanent",
        group: activeDuplicateGroup,
        keepPath: activeKeeper.file.path,
        discard: activeDiscardMembers,
      });
    }
  }, [
    activeDiscardMembers,
    activeDuplicateGroup,
    activeKeeper,
    deletesToTrash,
    executeResolveDuplicate,
    setConfirm,
  ]);

  const handleDismissDuplicate = useCallback(async () => {
    const group = activeDuplicateGroup;
    if (!group || inFlightRef.current) return;
    const settleKey = `dupe:${group.group}`;
    if (settledKeysRef.current.has(settleKey)) return;

    inFlightRef.current = true;
    setPending("dismiss-duplicate");
    setActionError(null);

    try {
      const result = await dismissDuplicateGroup(group.members.map((member) => member.file.path));
      if (result.failed.length > 0) {
        setActionError(`Could not clear the finding for ${result.failed.join(", ")}.`);
        return;
      }
      settledKeysRef.current.add(settleKey);
      await dropDuplicates(group.group);
      markDone("duplicates");
      await onRefreshFolder();
    } catch (caught) {
      setActionError(formatApiError(caught));
    } finally {
      inFlightRef.current = false;
      setPending(null);
    }
  }, [activeDuplicateGroup, dropDuplicates, markDone, onRefreshFolder, setActionError, setPending]);

  // --- Action 3: Quality ---
  const handleKeepQuality = useCallback(async () => {
    const target = activeQualityItem;
    if (!target || inFlightRef.current) return;
    const settleKey = `quality:${target.file.path}`;
    if (settledKeysRef.current.has(settleKey)) return;

    inFlightRef.current = true;
    setPending("keep-quality");
    setActionError(null);

    try {
      const result = await dismissQualityFindings([target.file.path]);
      if (result.failed.length > 0) {
        setActionError(`Could not clear the findings for ${target.file.name}.`);
        return;
      }
      settledKeysRef.current.add(settleKey);
      setSettledQualityPaths((current) => new Set(current).add(target.file.path));
      markDone("quality");
      await onRefreshFolder();
    } catch (caught) {
      setActionError(formatApiError(caught));
    } finally {
      inFlightRef.current = false;
      setPending(null);
    }
  }, [
    activeQualityItem,
    markDone,
    onRefreshFolder,
    setActionError,
    setPending,
    setSettledQualityPaths,
  ]);

  const editQualityItem = useCallback(
    (item: GalleryItem) => {
      const at = qualityItems.indexOf(item);
      onEditItem(item, qualityItems[at + 1] ?? qualityItems[at - 1]);
    },
    [onEditItem, qualityItems],
  );

  const requestDeleteQuality = useCallback(() => {
    if (!activeQualityItem || inFlightRef.current) return;
    setConfirm({ kind: "quality-delete", item: activeQualityItem });
  }, [activeQualityItem, setConfirm]);

  const executeDeleteQuality = useCallback(
    async (target: GalleryItem) => {
      if (inFlightRef.current) return;
      const settleKey = `quality:${target.file.path}`;
      if (settledKeysRef.current.has(settleKey)) return;

      inFlightRef.current = true;
      setConfirm(null);
      setPending("delete-quality");
      setActionError(null);

      try {
        const result = await deleteMedia(target.file.path);
        settledKeysRef.current.add(settleKey);
        setSettledQualityPaths((current) => new Set(current).add(target.file.path));
        notifyDeleteLeftovers([result]);
        notifyDeleteUndo([result], () => {
          settledKeysRef.current.delete(settleKey);
          setSettledQualityPaths((current) => {
            const next = new Set(current);
            next.delete(target.file.path);
            return next;
          });
          void onRefreshFolder();
        });
        markDone("quality");
        await onItemsDeleted([target.file.path]);
      } catch (caught) {
        setActionError(`Could not delete ${target.file.name}: ${formatApiError(caught)}`);
      } finally {
        inFlightRef.current = false;
        setPending(null);
      }
    },
    [
      markDone,
      notifyDeleteLeftovers,
      notifyDeleteUndo,
      onItemsDeleted,
      onRefreshFolder,
      setActionError,
      setConfirm,
      setPending,
      setSettledQualityPaths,
    ],
  );

  // --- Action 4: Candidates ---
  const executeSettleCandidate = useCallback(
    async (entry: CandidateReviewEntry, action: "accept" | "reject", discardEdit = false) => {
      if (inFlightRef.current) return;
      if (action === "accept" && isOrphanedCandidate(entry)) return;
      const settleKey = `cand:${entry.path}`;
      if (settledKeysRef.current.has(settleKey)) return;

      inFlightRef.current = true;
      setConfirm(null);
      setPending(action === "accept" ? "accept-candidate" : "reject-candidate");
      setActionError(null);

      try {
        if (action === "accept") {
          await acceptCandidate(entry.path, discardEdit, keepMetadata);
        } else {
          await rejectCandidate(entry.path);
        }
        settledKeysRef.current.add(settleKey);
        // By its staged path: a result in another format renames the source it is paired by.
        await queryClient.cancelQueries({ queryKey: candidatesQueryKey });
        queryClient.setQueryData<GalleryItem[]>(candidatesQueryKey, (staged) =>
          staged?.filter((item) => item.file.path !== entry.candidate.file.path),
        );
        markDone("candidates");
        await onRefreshFolder();
      } catch (caught) {
        setActionError(formatApiError(caught));
      } finally {
        inFlightRef.current = false;
        setPending(null);
      }
    },
    [
      candidatesQueryKey,
      keepMetadata,
      markDone,
      onRefreshFolder,
      queryClient,
      setActionError,
      setConfirm,
      setPending,
    ],
  );

  const requestAcceptCandidate = useCallback(() => {
    const entry = activeCandidateEntry;
    if (!entry || inFlightRef.current || isOrphanedCandidate(entry)) return;
    if (entry.source?.edit.has_backup === true) {
      setConfirm({ kind: "candidate-discard-edit", entry });
      return;
    }
    void executeSettleCandidate(entry, "accept");
  }, [activeCandidateEntry, executeSettleCandidate, setConfirm]);

  const handleRejectCandidate = useCallback(() => {
    const entry = activeCandidateEntry;
    if (!entry || inFlightRef.current) return;
    void executeSettleCandidate(entry, "reject");
  }, [activeCandidateEntry, executeSettleCandidate]);

  // --- Unified keyboard shortcuts for all four queues ---
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (anyOverlayOpen || activeLength === 0 || inFlightRef.current || busy) return;

      // First: the caption editor, where this gets pressed, has already prevented the default.
      if (matchesShortcut(event, SHORTCUTS.resolveOrAccept)) {
        event.preventDefault();
        if (event.repeat) return;
        if (activeQueue === "issues") {
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
          void handleResolveIssue();
        } else if (activeQueue === "duplicates") {
          requestResolveDuplicate();
        } else if (activeQueue === "quality") {
          void handleKeepQuality();
        } else if (activeQueue === "candidates") {
          requestAcceptCandidate();
        }
        return;
      }

      if (event.defaultPrevented) return;

      if (activeQueue === "candidates" && matchesShortcut(event, SHORTCUTS.rejectCandidate)) {
        event.preventDefault();
        if (event.repeat) return;
        handleRejectCandidate();
        return;
      }

      if (isEditableTarget(event)) return;
      if (event.target instanceof Element && event.target.closest("video, audio")) return;

      if (
        activeQueue === "duplicates" &&
        duplicateGroupRanked &&
        activeDuplicateGroup &&
        matchesShortcut(event, SHORTCUTS.pickKeeper)
      ) {
        const digit = pressedDigit(event);
        const member = digit ? duplicateGroupRanked.sorted[digit - 1] : undefined;
        if (!member) return;
        event.preventDefault();
        setKeeperSelection({ groupId: activeDuplicateGroup.group, path: member.file.path });
        return;
      }

      if (
        activeQueue === "quality" &&
        activeQualityItem &&
        isEditableQualityItem(activeQualityItem) &&
        matchesShortcut(event, SHORTCUTS.editItem)
      ) {
        event.preventDefault();
        if (event.repeat) return;
        editQualityItem(activeQualityItem);
        return;
      }

      if (activeQueue === "quality" && matchesShortcut(event, SHORTCUTS.deleteItem)) {
        event.preventDefault();
        if (event.repeat) return;
        requestDeleteQuality();
        return;
      }

      const step = queueStepFor(event);
      if (!step) return;
      event.preventDefault();
      goTo(queueIndexAfter(step, clampedIndex, activeLength));
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeDuplicateGroup,
    activeLength,
    activeQualityItem,
    activeQueue,
    anyOverlayOpen,
    busy,
    clampedIndex,
    duplicateGroupRanked,
    editQualityItem,
    goTo,
    handleKeepQuality,
    handleRejectCandidate,
    handleResolveIssue,
    requestAcceptCandidate,
    requestDeleteQuality,
    requestResolveDuplicate,
    setKeeperSelection,
  ]);

  return {
    goTo,
    selectQueueGuarded,
    handleResolveIssue,
    executeResolveDuplicate,
    requestResolveDuplicate,
    handleDismissDuplicate,
    handleKeepQuality,
    editQualityItem,
    requestDeleteQuality,
    executeDeleteQuality,
    executeSettleCandidate,
    requestAcceptCandidate,
    handleRejectCandidate,
  };
}
