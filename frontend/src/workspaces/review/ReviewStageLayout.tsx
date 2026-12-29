import { useCallback, useMemo } from "react";
import {
  isOrphanedCandidate,
  type CandidateReviewEntry,
} from "@/entities/asset/model/candidateReview";
import type { VocabularyEntry } from "@/entities/caption/captionVocabulary";
import type { ReviewQueueId } from "@/entities/navigation/folderHistory";
import type { useGalleryItemCaption } from "@/features/captions/useGalleryItemCaption";
import type { useCandidateDetails } from "@/features/review/useCandidateDetails";
import type { MediaResolution } from "@/features/viewer/useMediaResolution";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import type { DuplicateGroup, GalleryItem } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { DecisionBar } from "@/shared/ui/DecisionBar";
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
import type { sortDuplicateMembers } from "./reviewHelpers";
import type { PendingAction } from "./reviewQueueMeta";

interface ReviewStageLayoutProps {
  activeQueue: ReviewQueueId;
  activeLength: number;
  clampedIndex: number;
  doneCount: number;
  busy: boolean;
  pending: PendingAction;
  actionError: string | null;
  anyOverlayOpen: boolean;
  activeIssueItem: GalleryItem | undefined;
  activeQualityItem: GalleryItem | undefined;
  activeDuplicateGroup: DuplicateGroup | undefined;
  activeCandidateEntry: CandidateReviewEntry | undefined;
  duplicateGroupRanked: ReturnType<typeof sortDuplicateMembers> | null;
  selectedKeeperPath: string | null;
  activeKeeper: GalleryItem | null;
  activeKeeperIndex: number;
  activeDiscardMembers: GalleryItem[];
  deletesToTrash: boolean;
  candidateDetails: ReturnType<typeof useCandidateDetails>;
  hasComfyWorkflow: boolean;
  compareMode: CandidateCompareMode;
  keepMetadata: boolean;
  issueCaption: ReturnType<typeof useGalleryItemCaption>;
  captionCompletions: readonly VocabularyEntry[];
  getResolution: (item: GalleryItem) => MediaResolution | undefined;
  onResolution: (width: number, height: number, path: string) => void;
  onSelectKeeper: (groupId: string, path: string) => void;
  onInspectComfyWorkflow: (target: GalleryItem) => void;
  onCompareModeChange: (mode: CandidateCompareMode) => void;
  onKeepMetadataChange: (keep: boolean) => void;
  onFixInEditor: (item: GalleryItem) => void;
  onGoTo: (index: number) => void;
  onResolveIssue: () => void;
  onRequestResolveDuplicate: () => void;
  onDismissDuplicate: () => void;
  onKeepQuality: () => void;
  onRequestDeleteQuality: () => void;
  onRequestAcceptCandidate: () => void;
  onRejectCandidate: () => void;
}

/** Renders the active review stage, 380 px decision panel, progress strip, and DecisionBar. */
export function ReviewStageLayout({
  activeQueue,
  activeLength,
  clampedIndex,
  doneCount,
  busy,
  pending,
  actionError,
  anyOverlayOpen,
  activeIssueItem,
  activeQualityItem,
  activeDuplicateGroup,
  activeCandidateEntry,
  duplicateGroupRanked,
  selectedKeeperPath,
  activeKeeper,
  activeKeeperIndex,
  activeDiscardMembers,
  deletesToTrash,
  candidateDetails,
  hasComfyWorkflow,
  compareMode,
  keepMetadata,
  issueCaption,
  captionCompletions,
  getResolution,
  onResolution,
  onSelectKeeper,
  onInspectComfyWorkflow,
  onCompareModeChange,
  onKeepMetadataChange,
  onFixInEditor,
  onGoTo,
  onResolveIssue,
  onRequestResolveDuplicate,
  onDismissDuplicate,
  onKeepQuality,
  onRequestDeleteQuality,
  onRequestAcceptCandidate,
  onRejectCandidate,
}: ReviewStageLayoutProps) {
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

  const activeCandidateOrphaned = activeCandidateEntry
    ? isOrphanedCandidate(activeCandidateEntry)
    : false;

  const primaryConfig = (() => {
    if (activeQueue === "issues") {
      return {
        label: "Resolve",
        busy: pending === "resolve-issue",
        busyLabel: "Resolving...",
        disabled: busy || issueCaption.captionLocked,
        onClick: onResolveIssue,
      };
    }
    if (activeQueue === "duplicates") {
      return {
        label: `Keep ${activeKeeperIndex + 1}, delete ${activeDiscardMembers.length}`,
        busy: pending === "resolve-duplicate",
        busyLabel: "Deleting...",
        disabled: busy || activeDiscardMembers.length === 0,
        onClick: onRequestResolveDuplicate,
      };
    }
    if (activeQueue === "quality") {
      return {
        label: "Keep file",
        busy: pending === "keep-quality",
        busyLabel: "Keeping...",
        disabled: busy,
        onClick: onKeepQuality,
      };
    }
    return {
      label: "Accept result",
      busy: pending === "accept-candidate",
      busyLabel: "Accepting...",
      disabled: busy || !activeCandidateEntry || activeCandidateOrphaned,
      onClick: onRequestAcceptCandidate,
    };
  })();

  const secondaryActions = (() => {
    if (activeQueue === "duplicates") {
      return (
        <Button
          busy={pending === "dismiss-duplicate"}
          busyLabel="Clearing..."
          disabled={busy}
          onClick={onDismissDuplicate}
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
          onClick={onRequestDeleteQuality}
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
          onClick={onRejectCandidate}
        >
          Reject
        </Button>
      );
    }
    return null;
  })();

  return (
    <>
      <div className="folder-review__stage">
        {activeQueue === "issues" && activeIssueItem && (
          <ReviewMediaStage
            item={activeIssueItem}
            zoomKeys={!anyOverlayOpen && !busy}
            onResolution={onResolution}
          />
        )}
        {activeQueue === "quality" && activeQualityItem && (
          <ReviewMediaStage
            item={activeQualityItem}
            zoomKeys={!anyOverlayOpen && !busy}
            onResolution={onResolution}
          />
        )}
        {activeQueue === "duplicates" && duplicateGroupRanked && activeDuplicateGroup && (
          <DuplicateCompareStage
            members={duplicateGroupRanked.sorted}
            selectedPath={selectedKeeperPath}
            suggestion={duplicateGroupRanked.suggestion}
            disabled={busy}
            onSelect={(path) => onSelectKeeper(activeDuplicateGroup.group, path)}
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
              onInspectComfyWorkflow={() => onInspectComfyWorkflow(activeIssueItem)}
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
              onInspectComfyWorkflow={() => onInspectComfyWorkflow(activeQualityItem)}
              busy={busy}
              error={actionError}
              onFixInEditor={() => onFixInEditor(activeQualityItem)}
            />
          )}
          {activeQueue === "candidates" && activeCandidateEntry && (
            <CandidateReviewPanel
              entry={activeCandidateEntry}
              details={candidateDetails}
              hasComfyWorkflow={hasComfyWorkflow}
              onInspectComfyWorkflow={() => {
                const target = activeCandidateEntry.candidate ?? activeCandidateEntry.source;
                if (target) onInspectComfyWorkflow(target);
              }}
              compareMode={compareMode}
              onCompareModeChange={onCompareModeChange}
              keepMetadata={keepMetadata}
              onKeepMetadataChange={onKeepMetadataChange}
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
        onBack={() => onGoTo(clampedIndex - 1)}
        onSkip={() => onGoTo(clampedIndex + 1)}
        primaryLabel={primaryConfig.label}
        primaryBusy={primaryConfig.busy}
        primaryBusyLabel={primaryConfig.busyLabel}
        primaryDisabled={primaryConfig.disabled}
        onPrimary={primaryConfig.onClick}
        secondaryActions={secondaryActions}
        note={
          activeQueue === "candidates" && !activeCandidateOrphaned
            ? "Replaces the source for good."
            : undefined
        }
      />
    </>
  );
}
