import { useCallback, useEffect, useMemo, useState, type RefObject } from "react";
import { buildCaptionVocabulary } from "@/entities/caption/captionVocabulary";
import type { ReviewScope } from "@/entities/folder/reviewScope";
import { REVIEW_QUEUES, type ReviewQueueId } from "@/entities/navigation/folderHistory";
import type { EmbeddedGenerateWorkflow } from "@/entities/operation/types";
import { useGalleryItemCaption } from "@/features/captions/useGalleryItemCaption";
import { useKeepCandidateMetadata } from "@/features/review/useKeepCandidateMetadata";
import { useMediaResolution } from "@/features/viewer/useMediaResolution";
import { useChanged } from "@/shared/hooks/useChanged";
import { useDiscardChanges } from "@/shared/hooks/useDiscardChanges";
import type { WorkspaceAction, WorkspaceTransition } from "@/shared/hooks/useWorkspaceTransitions";
import { iconLoader2 } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatCount } from "@/shared/lib/format";
import { readStored, writeStored } from "@/shared/lib/storage";
import type { CaptionSaveResponse, GalleryItem, OperationId } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { EmptyState } from "@/shared/ui/EmptyState";
import { Icon } from "@/shared/ui/Icon";
import type { CandidateCompareMode } from "./CandidateCompareStage";
import { ReviewOverlays } from "./ReviewOverlays";
import { ReviewQueueSidebar } from "./ReviewQueueSidebar";
import { ReviewStageLayout } from "./ReviewStageLayout";
import { pluralize } from "./reviewHelpers";
import type { ActiveConfirm, PendingAction } from "./reviewQueueMeta";
import { useFolderReviewActions } from "./useFolderReviewActions";
import { useReviewQueues } from "./useReviewQueues";

const COMPARE_MODE_STORAGE_KEY = "review-candidate-compare-mode";
const COMPARE_MODES: readonly CandidateCompareMode[] = ["slide", "side", "hold"];

function readCompareMode(): CandidateCompareMode {
  const stored = readStored(COMPARE_MODE_STORAGE_KEY);
  return COMPARE_MODES.find((mode) => mode === stored) ?? "slide";
}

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
  onRequestJob: (jobType: OperationId) => void;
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
  const { recordResolution, getResolution } = useMediaResolution();
  const { keepMetadata, setKeepMetadata } = useKeepCandidateMetadata();

  const [pending, setPending] = useState<PendingAction>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ActiveConfirm>(null);
  const [comfyWorkflowTarget, setComfyWorkflowTarget] = useState<GalleryItem | null>(null);
  const [compareMode, setCompareModeState] = useState<CandidateCompareMode>(readCompareMode);
  const setCompareMode = useCallback((mode: CandidateCompareMode) => {
    setCompareModeState(mode);
    writeStored(COMPARE_MODE_STORAGE_KEY, mode);
  }, []);
  // Leaves the queue at once; the listing that follows says whether it is still flagged.
  const [settledQualityPaths, setSettledQualityPaths] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  if (useChanged(items) && settledQualityPaths.size > 0) setSettledQualityPaths(new Set());
  if (useChanged(folderPath)) {
    setPending(null);
    setActionError(null);
    setConfirm(null);
    setComfyWorkflowTarget(null);
    setSettledQualityPaths(new Set());
  }

  const queues = useReviewQueues({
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
  });
  const { activeQueue, activeKey, activeLength, clampedIndex, meta } = queues;

  if (useChanged(`${activeQueue}:${activeKey ?? ""}`)) {
    setActionError(null);
    setConfirm(null);
    setComfyWorkflowTarget(null);
  }

  // Caption issues editor state (autosave off: Ctrl+Enter resolves and saves atomically).
  const issueCaption = useGalleryItemCaption({
    item: queues.activeIssueItem,
    onCaptionSaved,
    autoSave: false,
  });
  const captionCompletions = useMemo(() => buildCaptionVocabulary([...allItems]), [allItems]);

  const busy = pending !== null;
  const localOverlayOpen = confirm !== null || comfyWorkflowTarget !== null;
  const discard = useDiscardChanges({
    unsavedChanges: activeQueue === "issues" && issueCaption.hasUnsavedChanges,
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

  const actions = useFolderReviewActions({
    folderPath,
    items,
    activeQueue,
    activeLength,
    clampedIndex,
    activeIssueItem: queues.activeIssueItem,
    activeQualityItem: queues.activeQualityItem,
    activeDuplicateGroup: queues.activeDuplicateGroup,
    activeCandidateEntry: queues.activeCandidateEntry,
    duplicateGroupRanked: queues.duplicateGroupRanked,
    activeKeeper: queues.activeKeeper,
    activeDiscardMembers: queues.activeDiscardMembers,
    deletesToTrash: queues.deletesToTrash,
    qualityItems: queues.qualityItems,
    duplicatesData: queues.duplicatesQuery.data,
    candidatesData: queues.candidatesQuery.data,
    duplicatesQueryKey: queues.duplicatesQueryKey,
    candidatesQueryKey: queues.candidatesQueryKey,
    issueCaptionText: issueCaption.caption,
    issueCaptionLocked: issueCaption.captionLocked,
    baseRevisionFor: issueCaption.baseRevisionFor,
    keepMetadata,
    busy,
    anyOverlayOpen,
    setPending,
    setActionError,
    setConfirm,
    setStickyQueue: queues.setStickyQueue,
    setIndexForQueue: queues.setIndexForQueue,
    setKeeperSelection: queues.setKeeperSelection,
    setSettledQualityPaths,
    markDone: queues.markDone,
    requestDiscard,
    onSelectQueue,
    onCaptionSaved,
    onItemsDeleted,
    onRefreshFolder,
    onEditItem,
  });

  const doneCount = queues.doneByQueue[activeQueue];
  const openCount = REVIEW_QUEUES.reduce((sum, id) => sum + queues.queueCounts[id], 0);
  const hiddenCount = scope && scope.kind !== "folder" ? Math.max(0, folderCount - openCount) : 0;
  const nextNonEmpty = REVIEW_QUEUES.find((id) => id !== activeQueue && queues.queueCounts[id] > 0);
  const hasActiveItem = !queues.activeQueueLoading && !queues.activeQueueError && activeLength > 0;

  return (
    <div className="folder-review" role="region" aria-label="Review queues">
      <ReviewQueueSidebar
        activeQueue={activeQueue}
        activeKey={activeKey}
        queueCounts={queues.queueCounts}
        scope={scope}
        openCount={openCount}
        folderCount={folderCount}
        hasActiveItem={hasActiveItem}
        clampedIndex={clampedIndex}
        busy={busy}
        issueItems={queues.issueItems}
        duplicateGroups={queues.duplicateGroups}
        qualityItems={queues.qualityItems}
        candidateEntries={queues.candidateEntries}
        onSelectQueue={actions.selectQueueGuarded}
        onShowAll={onShowAll}
        onGoTo={actions.goTo}
      />

      <main
        className={classNames(
          "folder-review__main",
          !hasActiveItem && "folder-review__main--empty",
        )}
      >
        {queues.activeQueueLoading ? (
          <div className="folder-review__loading" role="status">
            <Icon icon={iconLoader2} className="folder-review__spinner" />
            <span>Loading {meta.label.toLowerCase()}...</span>
          </div>
        ) : queues.activeQueueError ? (
          <EmptyState
            title={`Could not load ${meta.label.toLowerCase()}`}
            description={queues.activeQueueError}
            action={
              <Button
                onClick={() => {
                  if (activeQueue === "duplicates") void queues.duplicatesQuery.refetch();
                  else if (activeQueue === "candidates") void queues.candidatesQuery.refetch();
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
                  : activeQueue === "duplicates" &&
                      (queues.duplicatesQuery.data?.stale.length ?? 0) > 0
                    ? `${pluralize(queues.duplicatesQuery.data!.stale.length, "duplicate finding")} had no partner left to compare. Re-run Find duplicates to rebuild.`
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
                      <Button
                        variant="primary"
                        onClick={() => actions.selectQueueGuarded(nextNonEmpty)}
                      >
                        Next queue
                      </Button>
                    )}
                  </>
                )}
              </div>
            }
          />
        ) : (
          <ReviewStageLayout
            activeQueue={activeQueue}
            activeLength={activeLength}
            clampedIndex={clampedIndex}
            doneCount={doneCount}
            busy={busy}
            pending={pending}
            actionError={actionError}
            anyOverlayOpen={anyOverlayOpen}
            activeIssueItem={queues.activeIssueItem}
            activeQualityItem={queues.activeQualityItem}
            activeDuplicateGroup={queues.activeDuplicateGroup}
            activeCandidateEntry={queues.activeCandidateEntry}
            duplicateGroupRanked={queues.duplicateGroupRanked}
            selectedKeeperPath={queues.selectedKeeperPath}
            activeKeeper={queues.activeKeeper}
            activeKeeperIndex={queues.activeKeeperIndex}
            activeDiscardMembers={queues.activeDiscardMembers}
            deletesToTrash={queues.deletesToTrash}
            candidateDetails={queues.candidateDetails}
            hasComfyWorkflow={queues.hasComfyWorkflow}
            compareMode={compareMode}
            keepMetadata={keepMetadata}
            issueCaption={issueCaption}
            captionCompletions={captionCompletions}
            getResolution={getResolution}
            onResolution={recordResolution}
            onSelectKeeper={(groupId, path) => queues.setKeeperSelection({ groupId, path })}
            onInspectComfyWorkflow={setComfyWorkflowTarget}
            onCompareModeChange={setCompareMode}
            onKeepMetadataChange={setKeepMetadata}
            onFixInEditor={actions.editQualityItem}
            onGoTo={actions.goTo}
            onResolveIssue={() => void actions.handleResolveIssue()}
            onRequestResolveDuplicate={actions.requestResolveDuplicate}
            onDismissDuplicate={() => void actions.handleDismissDuplicate()}
            onKeepQuality={() => void actions.handleKeepQuality()}
            onRequestDeleteQuality={actions.requestDeleteQuality}
            onRequestAcceptCandidate={actions.requestAcceptCandidate}
            onRejectCandidate={actions.handleRejectCandidate}
          />
        )}
      </main>

      <ReviewOverlays
        comfyWorkflowTarget={comfyWorkflowTarget}
        onCloseComfyWorkflow={() => setComfyWorkflowTarget(null)}
        onGenerateFromWorkflow={onGenerateFromWorkflow}
        confirm={confirm}
        busy={busy}
        onCancelConfirm={() => {
          if (!busy) setConfirm(null);
        }}
        onConfirmDuplicatePermanent={(group, keepPath, discardMembers) =>
          void actions.executeResolveDuplicate(group, keepPath, discardMembers)
        }
        onConfirmQualityDelete={(item) => void actions.executeDeleteQuality(item)}
        onConfirmCandidateDiscardEdit={(entry) =>
          void actions.executeSettleCandidate(entry, "accept", true)
        }
        discardPromptProps={discard.promptProps}
      />
    </div>
  );
}
