import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { WorkspaceAction, WorkspaceTransition } from "@/shared/hooks/useWorkspaceTransitions";
import type { EmbeddedGenerateWorkflow } from "@/entities/operation/types";
import { fetchFolder } from "@/entities/folder/api/folderContents";
import { REVIEW_QUEUES, type ReviewQueueId } from "@/entities/navigation/folderHistory";
import { saveCaption } from "@/entities/caption/api/captions";
import { acceptCandidate, rejectCandidate } from "@/entities/comfy/comfyCandidates";
import {
  dismissDuplicateGroup,
  fetchDuplicateGroups,
  resolveDuplicateGroup,
} from "@/features/review/duplicates";
import { deleteMedia } from "@/entities/asset/api/media";
import { dismissQualityFindings } from "@/entities/asset/api/quality";
import { DeleteFilesDialog } from "@/features/files/DeleteFilesDialog";
import { ComfyWorkflowDialog } from "@/features/comfy-workflow/ComfyWorkflowDialog";
import { useCandidateDetails } from "@/features/review/useCandidateDetails";
import { useComfyWorkflowFlag } from "@/entities/comfy/useComfyWorkflowFlag";
import { useDeleteLeftoversNotice } from "@/features/files/useDeleteLeftoversNotice";
import { useDeleteUndoNotice } from "@/features/files/useDeleteUndoNotice";
import { useGalleryItemCaption } from "@/features/captions/useGalleryItemCaption";
import { useKeepCandidateMetadata } from "@/features/review/useKeepCandidateMetadata";
import { useMediaResolution } from "@/features/viewer/useMediaResolution";
import {
  buildCandidateReviewQueue,
  isOrphanedCandidate,
  type CandidateReviewEntry,
} from "@/entities/asset/model/candidateReview";
import { buildCaptionVocabulary } from "@/entities/caption/captionVocabulary";
import {
  collectAdjacentDialogMediaTargets,
  schedulePrefetchDialogMedia,
} from "@/entities/asset/dialogMediaPrefetch";
import { isResolvableIssueItem } from "@/entities/asset/model/issues";
import { isAudio } from "@/entities/asset/model/itemKind";
import { hasQualityFindings, qualitySummary } from "@/entities/asset/model/quality";
import type { ReviewScope } from "@/entities/folder/reviewScope";
import { galleryItemThumbnailPreviewUrl, mediaCacheKey } from "@/entities/asset/model/thumbnail";
import { formatApiError, isApiErrorCode, isFolderNotFoundError } from "@/shared/api/http";
import { useChanged } from "@/shared/hooks/useChanged";
import { useDiscardChanges } from "@/shared/hooks/useDiscardChanges";
import {
  iconAudioLines,
  iconOctagonAlert,
  iconCheck,
  iconCopyCheck,
  iconLoader2,
  iconMessageSquareWarning,
  iconSquareSplitHorizontal,
  type AppIcon,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatCount } from "@/shared/lib/format";
import { isEditableTarget } from "@/shared/lib/isEditableTarget";
import { trashName } from "@/shared/lib/platform";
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
  JobType,
} from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { ConfirmDialog } from "@/shared/ui/ConfirmDialog";
import { DecisionBar } from "@/shared/ui/DecisionBar";
import { DiscardChangesDialog } from "@/shared/ui/DiscardChangesDialog";
import { EmptyState } from "@/shared/ui/EmptyState";
import { Icon } from "@/shared/ui/Icon";
import { Strip, type StripTick } from "@/shared/ui/Strip";
import { CandidateCompareStage, type CandidateCompareMode } from "./CandidateCompareStage";
import { DuplicateCompareStage } from "./DuplicateCompareStage";
import {
  CandidateReviewPanel,
  DuplicateReviewPanel,
  IssueReviewPanel,
  QualityReviewPanel,
} from "./ReviewDecisionPanels";
import { ReviewMediaStage } from "./ReviewMediaStage";
import {
  isEditableQualityItem,
  issueSubtitle,
  pluralize,
  sortDuplicateMembers,
  stagingFolderPath,
} from "./reviewHelpers";

interface QueueMeta {
  id: ReviewQueueId;
  label: string;
  emptyTitle: string;
  icon: AppIcon;
  startJobType: JobType;
  startJobLabel: string;
}

const QUEUE_META: Record<ReviewQueueId, QueueMeta> = {
  issues: {
    id: "issues",
    label: "Caption issues",
    emptyTitle: "No caption issues",
    icon: iconMessageSquareWarning,
    startJobType: "verify_captions",
    startJobLabel: "Verify captions...",
  },
  duplicates: {
    id: "duplicates",
    label: "Duplicates",
    emptyTitle: "No duplicate groups",
    icon: iconCopyCheck,
    startJobType: "find_duplicates",
    startJobLabel: "Find duplicates...",
  },
  quality: {
    id: "quality",
    label: "Quality",
    emptyTitle: "No quality findings",
    icon: iconOctagonAlert,
    startJobType: "check_quality",
    startJobLabel: "Check quality...",
  },
  candidates: {
    id: "candidates",
    label: "Candidates",
    emptyTitle: "No pending candidates",
    icon: iconSquareSplitHorizontal,
    startJobType: "comfy_run",
    startJobLabel: "Run ComfyUI workflow...",
  },
};

const EMPTY_DONE: Record<ReviewQueueId, number> = {
  issues: 0,
  duplicates: 0,
  quality: 0,
  candidates: 0,
};

const EMPTY_INDICES: Record<ReviewQueueId, number> = {
  issues: 0,
  duplicates: 0,
  quality: 0,
  candidates: 0,
};

type PendingAction =
  | "resolve-issue"
  | "resolve-duplicate"
  | "dismiss-duplicate"
  | "keep-quality"
  | "delete-quality"
  | "accept-candidate"
  | "reject-candidate"
  | null;

type ActiveConfirm =
  | { kind: "duplicate-permanent"; group: DuplicateGroup; keepPath: string; discard: GalleryItem[] }
  | { kind: "quality-delete"; item: GalleryItem }
  | { kind: "candidate-discard-edit"; entry: CandidateReviewEntry }
  | null;

interface FolderReviewViewProps {
  folderPath: string;
  /** True while the parent folder listing itself is still loading (e.g. opened from Starred). */
  loading?: boolean;
  /** Every listed media file in the folder (used to pair staged candidates cleanly). */
  allItems: readonly GalleryItem[];
  /** Scoped items to review (selection, filtered/search view, or all folder items). */
  items: readonly GalleryItem[];
  /** Active scope filter paths when review is narrowed to selection or search/filters. */
  reviewPaths?: ReadonlySet<string> | null;
  queue?: ReviewQueueId;
  /** Optional item path to select once the queue is ready (e.g. from Inspector Review). */
  focusPath?: string | null;
  onConsumeFocusPath?: () => void;
  onSelectQueue: (queue: ReviewQueueId) => void;
  scope?: ReviewScope;
  /** Findings in the whole folder, while the scope leaves some of its files out. */
  folderCount?: number;
  /** Drops the selection, search and filters that narrow the scope. */
  onShowAll?: () => void;
  counts: Record<ReviewQueueId, number>;
  onCaptionSaved: (path: string, update: CaptionSaveResponse) => void;
  onItemsDeleted: (paths: string[]) => void | Promise<void>;
  onRefreshFolder: () => void | Promise<void>;
  /** `next` is the finding to go on with once this one is settled. */
  onEditItem: (item: GalleryItem, next?: GalleryItem) => void;
  onRequestJob: (jobType: JobType) => void;
  onGenerateFromWorkflow?: (workflow: EmbeddedGenerateWorkflow) => void;
  transitionRef?: RefObject<WorkspaceTransition | null>;
  /** True when a higher-layer app overlay (Job sheet, Quick actions, Settings) covers Review. */
  suspended?: boolean;
}

/**
 * Unified inline Review workspace behind `/review?path=...&queue=...`.
 * Hosts Caption issues, Duplicates, Quality, and Candidates with one queue rail,
 * one media/compare stage, one 380 px decision panel, a 5 px Strip track, and one DecisionBar.
 */
export function FolderReviewView({
  folderPath,
  loading = false,
  allItems,
  items,
  reviewPaths = null,
  queue,
  focusPath = null,
  onConsumeFocusPath,
  onSelectQueue,
  scope,
  folderCount = 0,
  onShowAll,
  counts,
  onCaptionSaved,
  onItemsDeleted,
  onRefreshFolder,
  onEditItem,
  onRequestJob,
  onGenerateFromWorkflow,
  transitionRef,
  suspended = false,
}: FolderReviewViewProps) {
  const queryClient = useQueryClient();
  const notifyDeleteLeftovers = useDeleteLeftoversNotice();
  const notifyDeleteUndo = useDeleteUndoNotice();
  const { recordResolution, getResolution } = useMediaResolution();
  const { keepMetadata, setKeepMetadata } = useKeepCandidateMetadata();

  const firstNonEmpty = REVIEW_QUEUES.find((id) => counts[id] > 0) ?? "issues";
  const [stickyQueue, setStickyQueue] = useState<ReviewQueueId>(() => queue ?? firstNonEmpty);
  const [indices, setIndices] = useState<Record<ReviewQueueId, number>>(EMPTY_INDICES);
  const [doneByQueue, setDoneByQueue] = useState<Record<ReviewQueueId, number>>(EMPTY_DONE);

  // Stay on a queue after clearing it so the user sees "Queue cleared" and "Next queue".
  if (useChanged(folderPath)) {
    setStickyQueue(queue ?? firstNonEmpty);
    setIndices(EMPTY_INDICES);
    setDoneByQueue(EMPTY_DONE);
  }
  const activeQueue = queue ?? stickyQueue;
  if (
    !queue &&
    doneByQueue[stickyQueue] === 0 &&
    counts[stickyQueue] === 0 &&
    firstNonEmpty !== stickyQueue
  ) {
    setStickyQueue(firstNonEmpty);
  }
  const meta = QUEUE_META[activeQueue];

  const [pending, setPending] = useState<PendingAction>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ActiveConfirm>(null);
  const [comfyWorkflowTarget, setComfyWorkflowTarget] = useState<GalleryItem | null>(null);
  const [compareMode, setCompareMode] = useState<CandidateCompareMode>("slide");
  const [keeperSelection, setKeeperSelection] = useState<{
    groupId: string;
    path: string;
  } | null>(null);

  // Leaves the queue at once; the listing that follows says whether it is still flagged.
  const [settledQualityPaths, setSettledQualityPaths] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  if (useChanged(items) && settledQualityPaths.size > 0) setSettledQualityPaths(new Set());

  // Synchronous race guards: rapid Ctrl+Enter / Ctrl+Backspace presses never apply to the next file.
  const inFlightRef = useRef(false);
  const settledKeysRef = useRef<Set<string>>(new Set());
  const listRef = useRef<HTMLDivElement>(null);

  if (useChanged(folderPath)) {
    setPending(null);
    setActionError(null);
    setConfirm(null);
    setComfyWorkflowTarget(null);
    setKeeperSelection(null);
    setSettledQualityPaths(new Set());
  }

  useEffect(() => {
    inFlightRef.current = false;
  }, [folderPath]);

  // Fetch duplicate groups when Duplicates queue is active.
  const duplicatesQueryKey = useMemo(
    () => ["review-duplicates", folderPath] as const,
    [folderPath],
  );
  const duplicatesQuery = useQuery({
    queryKey: duplicatesQueryKey,
    queryFn: () => fetchDuplicateGroups(folderPath),
    enabled: activeQueue === "duplicates" && Boolean(folderPath),
    retry: false,
  });

  // Fetch staging folder when Candidates queue is active.
  const candidatesQueryKey = useMemo(
    () => ["review-candidates", folderPath] as const,
    [folderPath],
  );
  const candidatesQuery = useQuery({
    queryKey: candidatesQueryKey,
    queryFn: async () => {
      try {
        const staging = await fetchFolder(stagingFolderPath(folderPath));
        return staging.items;
      } catch (caught) {
        if (isFolderNotFoundError(caught)) return [];
        throw caught;
      }
    },
    enabled: activeQueue === "candidates" && Boolean(folderPath),
    retry: false,
  });

  // The listing is what tells of a job, an undo or another window changing these queues.
  const listedRef = useRef({ folderPath, allItems });
  useEffect(() => {
    const listed = listedRef.current;
    listedRef.current = { folderPath, allItems };
    if (listed.folderPath !== folderPath || listed.allItems === allItems) return;
    void queryClient.invalidateQueries({ queryKey: duplicatesQueryKey });
    void queryClient.invalidateQueries({ queryKey: candidatesQueryKey });
  }, [allItems, candidatesQueryKey, duplicatesQueryKey, folderPath, queryClient]);

  // A decision counts once for the lists it was made on; a file flagged anew can be decided anew.
  useEffect(() => {
    settledKeysRef.current = new Set();
  }, [folderPath, items, duplicatesQuery.data, candidatesQuery.data]);

  const issueItems = useMemo(() => items.filter(isResolvableIssueItem), [items]);
  const qualityItems = useMemo(
    () =>
      items.filter((item) => hasQualityFindings(item) && !settledQualityPaths.has(item.file.path)),
    [items, settledQualityPaths],
  );

  const duplicateGroups = useMemo(() => {
    const raw = duplicatesQuery.data?.groups ?? [];
    const filtered: DuplicateGroup[] = [];
    for (const group of raw) {
      if (group.members.length === 0) continue;
      if (reviewPaths && !group.members.some((member) => reviewPaths.has(member.file.path)))
        continue;
      filtered.push(group);
    }
    return filtered;
  }, [duplicatesQuery.data?.groups, reviewPaths]);

  const deletesToTrash = duplicatesQuery.data?.deletes_to_trash ?? false;

  const candidateEntries = useMemo(() => {
    const staged = candidatesQuery.data ?? [];
    if (staged.length === 0) return [];
    return buildCandidateReviewQueue(folderPath, allItems, staged).filter(
      (entry) => !reviewPaths || reviewPaths.has(entry.path),
    );
  }, [allItems, candidatesQuery.data, folderPath, reviewPaths]);

  const activeQueueLoading =
    loading ||
    (activeQueue === "duplicates" && duplicatesQuery.isPending) ||
    (activeQueue === "candidates" && candidatesQuery.isPending);
  const activeQueueError =
    activeQueue === "duplicates" && duplicatesQuery.error
      ? formatApiError(duplicatesQuery.error)
      : activeQueue === "candidates" && candidatesQuery.error
        ? formatApiError(candidatesQuery.error)
        : null;

  const queueCounts: Record<ReviewQueueId, number> = useMemo(
    () => ({
      issues: issueItems.length,
      duplicates: duplicatesQuery.data ? duplicateGroups.length : counts.duplicates,
      quality: qualityItems.length,
      candidates: candidatesQuery.data ? candidateEntries.length : counts.candidates,
    }),
    [
      candidateEntries.length,
      candidatesQuery.data,
      counts.candidates,
      counts.duplicates,
      duplicateGroups.length,
      duplicatesQuery.data,
      issueItems.length,
      qualityItems.length,
    ],
  );

  const activeLength =
    activeQueue === "issues"
      ? issueItems.length
      : activeQueue === "duplicates"
        ? duplicateGroups.length
        : activeQueue === "quality"
          ? qualityItems.length
          : candidateEntries.length;

  const clampedIndex =
    activeLength > 0 ? Math.min(Math.max(indices[activeQueue], 0), activeLength - 1) : 0;

  const activeIssueItem = activeQueue === "issues" ? issueItems[clampedIndex] : undefined;
  const activeQualityItem = activeQueue === "quality" ? qualityItems[clampedIndex] : undefined;
  const activeDuplicateGroup =
    activeQueue === "duplicates" ? duplicateGroups[clampedIndex] : undefined;
  const activeCandidateEntry =
    activeQueue === "candidates" ? candidateEntries[clampedIndex] : undefined;

  const activeKey =
    activeQueue === "issues"
      ? activeIssueItem?.file.path
      : activeQueue === "duplicates"
        ? activeDuplicateGroup?.group
        : activeQueue === "quality"
          ? activeQualityItem?.file.path
          : activeCandidateEntry?.path;

  if (useChanged(`${activeQueue}:${activeKey ?? ""}`)) {
    setActionError(null);
    setConfirm(null);
    setComfyWorkflowTarget(null);
  }

  // Jump directly to a requested file when opened from the Inspector's Review/Compare action.
  const [appliedFocusKey, setAppliedFocusKey] = useState("");
  const focusReadyKey = focusPath && !activeQueueLoading ? `${activeQueue}:${focusPath}` : "";
  if (focusReadyKey && focusReadyKey !== appliedFocusKey) {
    setAppliedFocusKey(focusReadyKey);
    let found = -1;
    if (activeQueue === "issues") {
      found = issueItems.findIndex((item) => item.file.path === focusPath);
    } else if (activeQueue === "quality") {
      found = qualityItems.findIndex((item) => item.file.path === focusPath);
    } else if (activeQueue === "duplicates") {
      found = duplicateGroups.findIndex((group) =>
        group.members.some((member) => member.file.path === focusPath),
      );
    } else if (activeQueue === "candidates") {
      found = candidateEntries.findIndex((entry) => entry.path === focusPath);
    }
    if (found >= 0) {
      setIndices((current) => ({ ...current, [activeQueue]: found }));
    }
  } else if (!focusReadyKey && appliedFocusKey) {
    setAppliedFocusKey("");
  }
  useEffect(() => {
    if (focusPath && !activeQueueLoading) onConsumeFocusPath?.();
  }, [activeQueueLoading, focusPath, onConsumeFocusPath]);

  // Caption issues editor state (autosave off: Ctrl+Enter resolves and saves atomically).
  const issueCaption = useGalleryItemCaption({
    item: activeIssueItem,
    onCaptionSaved,
    autoSave: false,
  });
  const captionCompletions = useMemo(() => buildCaptionVocabulary([...allItems]), [allItems]);

  // Duplicate group sorting (largest first) & chosen keeper.
  const duplicateGroupRanked = useMemo(
    () => (activeDuplicateGroup ? sortDuplicateMembers(activeDuplicateGroup.members) : null),
    [activeDuplicateGroup],
  );
  const selectedKeeperPath = useMemo(() => {
    if (!activeDuplicateGroup || !duplicateGroupRanked) return null;
    if (
      keeperSelection?.groupId === activeDuplicateGroup.group &&
      duplicateGroupRanked.sorted.some((member) => member.file.path === keeperSelection.path)
    ) {
      return keeperSelection.path;
    }
    return (
      duplicateGroupRanked.suggestion?.path ?? duplicateGroupRanked.sorted[0]?.file.path ?? null
    );
  }, [activeDuplicateGroup, duplicateGroupRanked, keeperSelection]);

  const activeKeeper = useMemo(
    () =>
      duplicateGroupRanked?.sorted.find((member) => member.file.path === selectedKeeperPath) ??
      duplicateGroupRanked?.sorted[0] ??
      null,
    [duplicateGroupRanked, selectedKeeperPath],
  );
  const activeKeeperIndex = useMemo(
    () =>
      duplicateGroupRanked && activeKeeper
        ? duplicateGroupRanked.sorted.findIndex(
            (member) => member.file.path === activeKeeper.file.path,
          )
        : 0,
    [activeKeeper, duplicateGroupRanked],
  );
  const activeDiscardMembers = useMemo(
    () =>
      duplicateGroupRanked && activeKeeper
        ? duplicateGroupRanked.sorted.filter(
            (member) => member.file.path !== activeKeeper.file.path,
          )
        : [],
    [activeKeeper, duplicateGroupRanked],
  );

  // Candidate details query.
  const candidateDetails = useCandidateDetails(activeCandidateEntry);

  // ComfyUI workflow metadata availability for the active file.
  const activeWorkflowMedia =
    activeQueue === "issues"
      ? activeIssueItem
      : activeQueue === "quality"
        ? activeQualityItem
        : activeQueue === "candidates"
          ? (activeCandidateEntry?.candidate ?? activeCandidateEntry?.source ?? undefined)
          : undefined;
  const hasComfyWorkflow = useComfyWorkflowFlag(
    activeWorkflowMedia?.file.path,
    activeWorkflowMedia
      ? mediaCacheKey(activeWorkflowMedia.file.modified_at, activeWorkflowMedia.file.size)
      : undefined,
  );

  const busy = pending !== null;
  const localOverlayOpen = confirm !== null || comfyWorkflowTarget !== null;
  const hasUnsavedCaption = activeQueue === "issues" && issueCaption.hasUnsavedChanges;

  const discard = useDiscardChanges({
    unsavedChanges: hasUnsavedCaption,
    busy,
    suspended: localOverlayOpen || suspended,
    onNavigationDiscard: issueCaption.discardCaptionChanges,
  });
  const { request: requestDiscard } = discard;
  const anyOverlayOpen = localOverlayOpen || discard.confirming || suspended;

  // Register workspace leave guard so clicking another tab or folder checks unsaved caption edits.
  const leaveGuard = useCallback(
    (action: WorkspaceAction) => requestDiscard(action),
    [requestDiscard],
  );
  useEffect(() => {
    if (!transitionRef) return;
    transitionRef.current = leaveGuard;
    return () => {
      if (transitionRef.current === leaveGuard) transitionRef.current = null;
    };
  }, [leaveGuard, transitionRef]);

  // Prefetch adjacent images for Issues & Quality queues.
  useEffect(() => {
    if (activeQueue === "issues") {
      return schedulePrefetchDialogMedia(
        collectAdjacentDialogMediaTargets(issueItems, clampedIndex),
      );
    }
    if (activeQueue === "quality") {
      return schedulePrefetchDialogMedia(
        collectAdjacentDialogMediaTargets(qualityItems, clampedIndex),
      );
    }
    return undefined;
  }, [activeQueue, clampedIndex, issueItems, qualityItems]);

  // Keep the active queue item visible inside the left rail list.
  useEffect(() => {
    const activeButton = listRef.current?.querySelector<HTMLElement>('[aria-current="true"]');
    if (activeButton && typeof activeButton.scrollIntoView === "function") {
      activeButton.scrollIntoView({ block: "nearest" });
    }
  }, [activeKey, activeQueue]);

  const goTo = useCallback(
    (nextIndex: number) => {
      if (inFlightRef.current || busy || activeLength === 0) return;
      const clamped = Math.min(Math.max(nextIndex, 0), activeLength - 1);
      if (clamped === clampedIndex) return;
      void requestDiscard(() => {
        setIndices((current) => ({ ...current, [activeQueue]: clamped }));
      });
    },
    [activeLength, activeQueue, busy, clampedIndex, requestDiscard],
  );

  const selectQueueGuarded = useCallback(
    (nextQueue: ReviewQueueId) => {
      if (nextQueue === activeQueue || inFlightRef.current || busy) return;
      void requestDiscard(() => {
        setStickyQueue(nextQueue);
        onSelectQueue(nextQueue);
      });
    },
    [activeQueue, busy, onSelectQueue, requestDiscard],
  );

  const markDone = useCallback((queueId: ReviewQueueId) => {
    setDoneByQueue((current) => ({ ...current, [queueId]: current[queueId] + 1 }));
  }, []);

  // --- Action 1: Caption issues ---
  const handleResolveIssue = useCallback(async () => {
    const target = activeIssueItem;
    if (!target || inFlightRef.current || issueCaption.captionLocked) return;
    const settleKey = `issue:${target.file.path}`;
    if (settledKeysRef.current.has(settleKey)) return;

    inFlightRef.current = true;
    setPending("resolve-issue");
    setActionError(null);

    try {
      const result = await saveCaption(target.file.path, issueCaption.caption.trim(), {
        baseRevision: issueCaption.baseRevisionFor(target.file.path),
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
  }, [activeIssueItem, issueCaption, markDone, onCaptionSaved]);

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
  }, [activeDuplicateGroup, dropDuplicates, markDone, onRefreshFolder]);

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
  }, [activeQualityItem, markDone, onRefreshFolder]);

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
  }, [activeQualityItem]);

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
    [markDone, notifyDeleteLeftovers, notifyDeleteUndo, onItemsDeleted, onRefreshFolder],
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
    [candidatesQueryKey, keepMetadata, markDone, onRefreshFolder, queryClient],
  );

  const requestAcceptCandidate = useCallback(() => {
    const entry = activeCandidateEntry;
    if (!entry || inFlightRef.current || isOrphanedCandidate(entry)) return;
    if (entry.source?.edit.has_backup === true) {
      setConfirm({ kind: "candidate-discard-edit", entry });
      return;
    }
    void executeSettleCandidate(entry, "accept");
  }, [activeCandidateEntry, executeSettleCandidate]);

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
    goTo,
    handleKeepQuality,
    handleRejectCandidate,
    handleResolveIssue,
    editQualityItem,
    requestAcceptCandidate,
    requestDeleteQuality,
    requestResolveDuplicate,
  ]);

  // Session progress strip ticks.
  const doneCount = doneByQueue[activeQueue];
  const openCount = REVIEW_QUEUES.reduce((sum, id) => sum + queueCounts[id], 0);
  const hiddenCount = scope && scope.kind !== "folder" ? Math.max(0, folderCount - openCount) : 0;
  const trackItems = useMemo(
    () => Array.from({ length: doneCount + activeLength }, (_, idx) => idx),
    [activeLength, doneCount],
  );
  const trackTick = useCallback(
    (_item: number, idx: number): StripTick => {
      if (idx < doneCount) return { height: 1, tone: "done" };
      if (idx === doneCount + clampedIndex) return { height: 1, tone: "ink" };
      return { height: 1, tone: activeQueue === "candidates" ? "cand" : "attn" };
    },
    [activeQueue, clampedIndex, doneCount],
  );

  const nextNonEmpty = REVIEW_QUEUES.find((id) => id !== activeQueue && queueCounts[id] > 0);
  const hasActiveItem = !activeQueueLoading && !activeQueueError && activeLength > 0;

  // DecisionBar configuration per queue.
  const primaryConfig = (() => {
    if (activeQueue === "issues") {
      return {
        label: "Resolve",
        busy: pending === "resolve-issue",
        busyLabel: "Resolving...",
        disabled: busy || issueCaption.captionLocked,
        onClick: () => void handleResolveIssue(),
      };
    }
    if (activeQueue === "duplicates") {
      return {
        label: `Keep ${activeKeeperIndex + 1}, delete ${activeDiscardMembers.length}`,
        busy: pending === "resolve-duplicate",
        busyLabel: "Deleting...",
        disabled: busy || activeDiscardMembers.length === 0,
        onClick: requestResolveDuplicate,
      };
    }
    if (activeQueue === "quality") {
      return {
        label: "Keep file",
        busy: pending === "keep-quality",
        busyLabel: "Keeping...",
        disabled: busy,
        onClick: () => void handleKeepQuality(),
      };
    }
    return {
      label: "Accept result",
      busy: pending === "accept-candidate",
      busyLabel: "Accepting...",
      disabled: busy || (activeCandidateEntry ? isOrphanedCandidate(activeCandidateEntry) : true),
      onClick: requestAcceptCandidate,
    };
  })();

  const secondaryActions = (() => {
    if (activeQueue === "duplicates") {
      return (
        <Button
          busy={pending === "dismiss-duplicate"}
          busyLabel="Clearing..."
          disabled={busy}
          onClick={() => void handleDismissDuplicate()}
        >
          Keep all
        </Button>
      );
    }
    if (activeQueue === "quality") {
      return (
        <Button
          variant="danger"
          busy={pending === "delete-quality"}
          busyLabel="Deleting..."
          disabled={busy}
          onClick={requestDeleteQuality}
        >
          Delete
        </Button>
      );
    }
    if (activeQueue === "candidates") {
      return (
        <Button
          shortcut={SHORTCUTS.rejectCandidate}
          busy={pending === "reject-candidate"}
          busyLabel="Rejecting..."
          disabled={busy}
          onClick={handleRejectCandidate}
        >
          Reject
        </Button>
      );
    }
    return null;
  })();

  return (
    <div className="folder-review" role="region" aria-label="Review queues">
      <aside className="folder-review__queues" aria-label="Queues">
        <div className="folder-review__kinds" role="tablist" aria-label="Review queues">
          {REVIEW_QUEUES.map((id) => {
            const entry = QUEUE_META[id];
            const count = queueCounts[id];
            const selected = id === activeQueue;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={selected}
                className={classNames(
                  "folder-review__kind",
                  selected && "folder-review__kind--active",
                )}
                onClick={() => selectQueueGuarded(id)}
              >
                <Icon icon={entry.icon} />
                <span>{entry.label}</span>
                {count > 0 ? (
                  <em>{formatCount(count)}</em>
                ) : (
                  <Icon icon={iconCheck} className="folder-review__done-icon" />
                )}
              </button>
            );
          })}
        </div>

        {scope && scope.kind !== "folder" && (
          <div className="folder-review__scope">
            <span>
              {scope.kind === "selected" ? "Selected files" : "Files in view"}:{" "}
              {formatCount(openCount)} of {formatCount(folderCount)}
            </span>
            {onShowAll && (
              <button type="button" className="folder-review__show-all" onClick={onShowAll}>
                Show all
              </button>
            )}
          </div>
        )}

        {hasActiveItem && (
          <div ref={listRef} className="folder-review__list">
            {activeQueue === "issues" &&
              issueItems.map((item, idx) => (
                <QueueListButton
                  key={item.file.path}
                  item={item}
                  subtitle={issueSubtitle(item)}
                  active={idx === clampedIndex}
                  disabled={busy}
                  onClick={() => goTo(idx)}
                />
              ))}

            {activeQueue === "duplicates" &&
              duplicateGroups.map((group, idx) => {
                const { sorted } = sortDuplicateMembers(group.members);
                const lead = sorted[0] ?? group.members[0];
                return (
                  <QueueListButton
                    key={group.group}
                    item={lead}
                    subtitle={pluralize(group.members.length, "file")}
                    active={idx === clampedIndex}
                    disabled={busy}
                    onClick={() => goTo(idx)}
                  />
                );
              })}

            {activeQueue === "quality" &&
              qualityItems.map((item, idx) => (
                <QueueListButton
                  key={item.file.path}
                  item={item}
                  subtitle={qualitySummary(item.review.quality_findings)}
                  active={idx === clampedIndex}
                  disabled={busy}
                  onClick={() => goTo(idx)}
                />
              ))}

            {activeQueue === "candidates" &&
              candidateEntries.map((entry, idx) => {
                const thumbItem = entry.source ?? entry.candidate;
                return (
                  <QueueListButton
                    key={entry.path}
                    item={thumbItem}
                    title={entry.name}
                    subtitle={entry.source?.candidate.preset ?? "Pending candidate"}
                    active={idx === clampedIndex}
                    disabled={busy}
                    onClick={() => goTo(idx)}
                  />
                );
              })}
          </div>
        )}
      </aside>

      <main
        className={classNames(
          "folder-review__main",
          !hasActiveItem && "folder-review__main--empty",
        )}
      >
        {activeQueueLoading ? (
          <div className="folder-review__loading" role="status">
            <Icon icon={iconLoader2} className="folder-review__spinner" />
            <span>Loading {meta.label.toLowerCase()}...</span>
          </div>
        ) : activeQueueError ? (
          <EmptyState
            title={`Could not load ${meta.label.toLowerCase()}`}
            description={activeQueueError}
            action={
              <Button
                onClick={() => {
                  if (activeQueue === "duplicates") void duplicatesQuery.refetch();
                  else if (activeQueue === "candidates") void candidatesQuery.refetch();
                }}
              >
                Try again
              </Button>
            }
          />
        ) : !hasActiveItem ? (
          <EmptyState
            buddy={doneCount > 0 ? "queue-cleared" : "resting"}
            title={
              doneCount > 0
                ? "Queue cleared"
                : `${meta.emptyTitle}${scope && scope.kind !== "folder" ? " in these files" : ""}`
            }
            description={
              doneCount > 0
                ? `${pluralize(doneCount, "decision")} made in this session.`
                : hiddenCount > 0
                  ? `${pluralize(hiddenCount, "more finding")} in the rest of the folder.`
                  : activeQueue === "duplicates" && (duplicatesQuery.data?.stale.length ?? 0) > 0
                    ? `${pluralize(duplicatesQuery.data!.stale.length, "duplicate finding")} had no partner left to compare. Re-run Find duplicates to rebuild.`
                    : "Run a check to fill this queue."
            }
            action={
              <div className="folder-review__empty-actions">
                {hiddenCount > 0 && onShowAll ? (
                  <Button variant="primary" onClick={onShowAll}>
                    Show all {formatCount(folderCount)}
                  </Button>
                ) : (
                  <>
                    <Button onClick={() => onRequestJob(meta.startJobType)}>
                      {meta.startJobLabel}
                    </Button>
                    {nextNonEmpty && (
                      <Button variant="primary" onClick={() => selectQueueGuarded(nextNonEmpty)}>
                        Next queue
                      </Button>
                    )}
                  </>
                )}
              </div>
            }
          />
        ) : (
          <>
            <div className="folder-review__stage">
              {activeQueue === "issues" && activeIssueItem && (
                <ReviewMediaStage
                  item={activeIssueItem}
                  zoomKeys={!anyOverlayOpen && !busy}
                  onResolution={recordResolution}
                />
              )}

              {activeQueue === "quality" && activeQualityItem && (
                <ReviewMediaStage
                  item={activeQualityItem}
                  zoomKeys={!anyOverlayOpen && !busy}
                  onResolution={recordResolution}
                />
              )}

              {activeQueue === "duplicates" && duplicateGroupRanked && activeDuplicateGroup && (
                <DuplicateCompareStage
                  members={duplicateGroupRanked.sorted}
                  selectedPath={selectedKeeperPath}
                  suggestion={duplicateGroupRanked.suggestion}
                  disabled={busy}
                  onSelect={(path) =>
                    setKeeperSelection({ groupId: activeDuplicateGroup.group, path })
                  }
                />
              )}

              {activeQueue === "candidates" && activeCandidateEntry && (
                <CandidateCompareStage
                  entry={activeCandidateEntry}
                  mode={compareMode}
                  suspended={anyOverlayOpen}
                />
              )}
            </div>

            <div className="folder-review__panel">
              <div className="folder-review__panel-scroll">
                {activeQueue === "issues" && activeIssueItem && (
                  <IssueReviewPanel
                    item={activeIssueItem}
                    resolution={getResolution(activeIssueItem)}
                    hasComfyWorkflow={hasComfyWorkflow}
                    onInspectComfyWorkflow={() => setComfyWorkflowTarget(activeIssueItem)}
                    caption={issueCaption.caption}
                    hasUnsavedChanges={issueCaption.hasUnsavedChanges}
                    captionLocked={issueCaption.captionLocked}
                    busy={busy}
                    saveError={actionError}
                    completions={captionCompletions}
                    onCaptionChange={issueCaption.handleCaptionChange}
                  />
                )}

                {activeQueue === "duplicates" && duplicateGroupRanked && activeKeeper && (
                  <DuplicateReviewPanel
                    members={duplicateGroupRanked.sorted}
                    keeper={activeKeeper}
                    deletesToTrash={deletesToTrash}
                    error={actionError}
                  />
                )}

                {activeQueue === "quality" && activeQualityItem && (
                  <QualityReviewPanel
                    item={activeQualityItem}
                    resolution={getResolution(activeQualityItem)}
                    hasComfyWorkflow={hasComfyWorkflow}
                    onInspectComfyWorkflow={() => setComfyWorkflowTarget(activeQualityItem)}
                    busy={busy}
                    error={actionError}
                    onFixInEditor={() => editQualityItem(activeQualityItem)}
                  />
                )}

                {activeQueue === "candidates" && activeCandidateEntry && (
                  <CandidateReviewPanel
                    entry={activeCandidateEntry}
                    details={candidateDetails}
                    hasComfyWorkflow={hasComfyWorkflow}
                    onInspectComfyWorkflow={() => {
                      const target = activeCandidateEntry.candidate ?? activeCandidateEntry.source;
                      if (target) setComfyWorkflowTarget(target);
                    }}
                    compareMode={compareMode}
                    onCompareModeChange={setCompareMode}
                    keepMetadata={keepMetadata}
                    onKeepMetadataChange={setKeepMetadata}
                    busy={busy}
                    error={actionError}
                  />
                )}
              </div>
            </div>

            <div className="folder-review__track">
              <Strip
                items={trackItems}
                tick={trackTick}
                height={5}
                solid
                showTooltip={false}
                label={`${doneCount} decided, ${activeLength} left`}
              />
            </div>

            <DecisionBar
              className="folder-review__decide"
              index={clampedIndex}
              total={activeLength}
              onBack={() => goTo(clampedIndex - 1)}
              onSkip={() => goTo(clampedIndex + 1)}
              primaryLabel={primaryConfig.label}
              primaryBusy={primaryConfig.busy}
              primaryBusyLabel={primaryConfig.busyLabel}
              primaryDisabled={primaryConfig.disabled}
              onPrimary={primaryConfig.onClick}
              secondaryActions={secondaryActions}
              note={activeQueue === "candidates" ? "Replaces the source for good." : undefined}
            />
          </>
        )}
      </main>

      {comfyWorkflowTarget && (
        <ComfyWorkflowDialog
          mediaPath={comfyWorkflowTarget.file.path}
          mediaName={comfyWorkflowTarget.file.name}
          onGenerate={onGenerateFromWorkflow}
          onClose={() => setComfyWorkflowTarget(null)}
        />
      )}

      {confirm?.kind === "duplicate-permanent" && (
        <ConfirmDialog
          title={`Delete ${pluralize(confirm.discard.length, "file")}?`}
          description={`${confirm.discard.map((member) => member.file.name).join(", ")} will be deleted permanently. This drive has no ${trashName()}, so it cannot be undone. ${
            confirm.group.members.find((member) => member.file.path === confirm.keepPath)?.file
              .name ?? "The kept file"
          } is kept.`}
          confirmLabel="Delete permanently"
          confirmVariant="danger"
          busy={busy}
          onConfirm={() =>
            void executeResolveDuplicate(confirm.group, confirm.keepPath, confirm.discard)
          }
          onCancel={() => {
            if (!busy) setConfirm(null);
          }}
        />
      )}

      {confirm?.kind === "quality-delete" && (
        <DeleteFilesDialog
          paths={[confirm.item.file.path]}
          fileName={confirm.item.file.name}
          busy={busy}
          onConfirm={() => void executeDeleteQuality(confirm.item)}
          onCancel={() => {
            if (!busy) setConfirm(null);
          }}
        />
      )}

      {confirm?.kind === "candidate-discard-edit" && (
        <ConfirmDialog
          title="Discard the edit and accept?"
          description={
            <>
              <strong>{confirm.entry.name}</strong> has an edit that has not been reverted. The
              editors render every change from the file kept beside it, so accepting would have your
              next edit start from the pixels this candidate replaced.
              <br />
              <br />
              Accepting discards that record and makes the candidate the new original. The edit
              itself cannot be re-applied afterwards.
            </>
          }
          confirmLabel="Discard edit and accept"
          confirmVariant="danger"
          busy={busy}
          onConfirm={() => void executeSettleCandidate(confirm.entry, "accept", true)}
          onCancel={() => {
            if (!busy) setConfirm(null);
          }}
        />
      )}

      {discard.promptProps && <DiscardChangesDialog {...discard.promptProps} />}
    </div>
  );
}

function QueueListButton({
  item,
  title,
  subtitle,
  active,
  disabled,
  onClick,
}: {
  item: GalleryItem;
  title?: string;
  subtitle: string;
  active: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={classNames("folder-review__item", active && "folder-review__item--active")}
      aria-current={active ? "true" : undefined}
      disabled={disabled}
      onClick={onClick}
    >
      {isAudio(item) ? (
        <span className="folder-review__item-audio" aria-hidden="true">
          <Icon icon={iconAudioLines} />
        </span>
      ) : (
        <img src={galleryItemThumbnailPreviewUrl(item.file)} alt="" loading="lazy" />
      )}
      <span className="folder-review__item-text">
        <strong>{title ?? item.file.name}</strong>
        <small>{subtitle}</small>
      </span>
    </button>
  );
}
