import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  collectAdjacentDialogMediaTargets,
  schedulePrefetchDialogMedia,
} from "@/entities/asset/dialogMediaPrefetch";
import { buildCandidateReviewQueue } from "@/entities/asset/model/candidateReview";
import { isResolvableIssueItem } from "@/entities/asset/model/issues";
import { hasQualityFindings } from "@/entities/asset/model/quality";
import { mediaCacheKey } from "@/entities/asset/model/thumbnail";
import { useComfyWorkflowFlag } from "@/entities/comfy/useComfyWorkflowFlag";
import { fetchFolder } from "@/entities/folder/api/folderContents";
import { REVIEW_QUEUES, type ReviewQueueId } from "@/entities/navigation/folderHistory";
import { fetchDuplicateGroups } from "@/features/review/duplicates";
import { useCandidateDetails } from "@/features/review/useCandidateDetails";
import { formatApiError, isFolderNotFoundError } from "@/shared/api/http";
import { useChanged } from "@/shared/hooks/useChanged";
import type { DuplicateGroup, GalleryItem } from "@/shared/types";
import { sortDuplicateMembers, stagingFolderPath } from "./reviewHelpers";
import { EMPTY_DONE, EMPTY_INDICES, QUEUE_META } from "./reviewQueueMeta";

interface UseReviewQueuesOptions {
  folderPath: string;
  loading: boolean;
  allItems: readonly GalleryItem[];
  items: readonly GalleryItem[];
  reviewPaths: ReadonlySet<string> | null;
  queue: ReviewQueueId | undefined;
  focusPath: string | null;
  onConsumeFocusPath: (() => void) | undefined;
  counts: Record<ReviewQueueId, number>;
  settledQualityPaths: ReadonlySet<string>;
}

/** Derives queue lists, queries, active item, keeper selection, focus jump, and media prefetch. */
export function useReviewQueues({
  folderPath,
  loading,
  allItems,
  items,
  reviewPaths,
  queue,
  focusPath,
  onConsumeFocusPath,
  counts,
  settledQualityPaths,
}: UseReviewQueuesOptions) {
  const queryClient = useQueryClient();
  const firstNonEmpty = REVIEW_QUEUES.find((id) => counts[id] > 0) ?? "issues";
  const [stickyQueue, setStickyQueue] = useState<ReviewQueueId>(() => queue ?? firstNonEmpty);
  const [indices, setIndices] = useState<Record<ReviewQueueId, number>>(EMPTY_INDICES);
  const [doneByQueue, setDoneByQueue] = useState<Record<ReviewQueueId, number>>(EMPTY_DONE);
  const [keeperSelection, setKeeperSelection] = useState<{
    groupId: string;
    path: string;
  } | null>(null);

  // Stay on a queue after clearing it so the user sees "Queue cleared" and "Next queue".
  if (useChanged(folderPath)) {
    setStickyQueue(queue ?? firstNonEmpty);
    setIndices(EMPTY_INDICES);
    setDoneByQueue(EMPTY_DONE);
    setKeeperSelection(null);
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
  const listedRef = useRef({ folderPath, allItems, candidateCount: counts.candidates });
  useEffect(() => {
    const listed = listedRef.current;
    listedRef.current = { folderPath, allItems, candidateCount: counts.candidates };
    if (listed.folderPath !== folderPath) return;
    if (listed.allItems !== allItems) {
      void queryClient.invalidateQueries({ queryKey: duplicatesQueryKey });
      void queryClient.invalidateQueries({ queryKey: candidatesQueryKey });
    } else if (listed.candidateCount !== counts.candidates) {
      void queryClient.invalidateQueries({ queryKey: candidatesQueryKey });
    }
  }, [
    allItems,
    candidatesQueryKey,
    counts.candidates,
    duplicatesQueryKey,
    folderPath,
    queryClient,
  ]);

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

  const candidateDetails = useCandidateDetails(activeCandidateEntry);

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

  const markDone = useCallback((queueId: ReviewQueueId) => {
    setDoneByQueue((current) => ({ ...current, [queueId]: current[queueId] + 1 }));
  }, []);

  const setIndexForQueue = useCallback((queueId: ReviewQueueId, nextIndex: number) => {
    setIndices((current) => ({ ...current, [queueId]: nextIndex }));
  }, []);

  return {
    activeQueue,
    setStickyQueue,
    meta,
    doneByQueue,
    markDone,
    setIndexForQueue,
    setKeeperSelection,
    duplicatesQueryKey,
    duplicatesQuery,
    candidatesQueryKey,
    candidatesQuery,
    issueItems,
    qualityItems,
    duplicateGroups,
    deletesToTrash,
    candidateEntries,
    activeQueueLoading,
    activeQueueError,
    queueCounts,
    activeLength,
    clampedIndex,
    activeIssueItem,
    activeQualityItem,
    activeDuplicateGroup,
    activeCandidateEntry,
    activeKey,
    duplicateGroupRanked,
    selectedKeeperPath,
    activeKeeper,
    activeKeeperIndex,
    activeDiscardMembers,
    candidateDetails,
    hasComfyWorkflow,
  };
}
