import { useMemo } from "react";
import { REVIEW_QUEUES, type ReviewQueueId } from "@/features/folder/lib/folderHistory";
import { ScopeNote } from "@/features/gallery/components/ScopeNote";
import { isCandidateItem } from "@/features/gallery/lib/candidateReview";
import { isDuplicateItem } from "@/features/gallery/lib/duplicates";
import { isResolvableIssueItem } from "@/features/gallery/lib/issues";
import { hasQualityFindings } from "@/features/gallery/lib/quality";
import type { ReviewScope } from "@/features/gallery/lib/reviewScope";
import { galleryItemThumbnailPreviewUrl } from "@/features/gallery/lib/thumbnail";
import {
  iconBadgeCheck,
  iconCheck,
  iconCopyCheck,
  iconMessageWarning,
  iconPlay,
  iconSquareExclamationPoint,
  type AppIcon,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatCount } from "@/shared/lib/format";
import type { GalleryItem, JobType } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { EmptyState } from "@/shared/ui/EmptyState";
import { Icon } from "@/shared/ui/Icon";

interface QueueMeta {
  id: ReviewQueueId;
  label: string;
  emptyTitle: string;
  icon: AppIcon;
  startJobType: JobType;
  startJobLabel: string;
  reviewLabel: string;
}

const QUEUE_META: Record<ReviewQueueId, QueueMeta> = {
  issues: {
    id: "issues",
    label: "Caption issues",
    emptyTitle: "No caption issues",
    icon: iconMessageWarning,
    startJobType: "verify_captions",
    startJobLabel: "Verify captions...",
    reviewLabel: "Review caption issues",
  },
  quality: {
    id: "quality",
    label: "Quality",
    emptyTitle: "No quality findings",
    icon: iconBadgeCheck,
    startJobType: "check_quality",
    startJobLabel: "Check quality...",
    reviewLabel: "Review quality findings",
  },
  duplicates: {
    id: "duplicates",
    label: "Duplicates",
    emptyTitle: "No duplicate groups",
    icon: iconCopyCheck,
    startJobType: "find_duplicates",
    startJobLabel: "Find duplicates...",
    reviewLabel: "Review duplicates",
  },
  candidates: {
    id: "candidates",
    label: "Candidates",
    emptyTitle: "No pending candidates",
    icon: iconSquareExclamationPoint,
    startJobType: "comfy_run",
    startJobLabel: "Run ComfyUI workflow...",
    reviewLabel: "Review candidates",
  },
};

interface FolderReviewViewProps {
  items: readonly GalleryItem[];
  queue?: ReviewQueueId;
  onSelectQueue: (queue: ReviewQueueId) => void;
  scope?: ReviewScope;
  counts: Record<ReviewQueueId, number>;
  onStartQueue: (queue: ReviewQueueId) => void;
  onOpenItemInQueue: (queue: ReviewQueueId, item: GalleryItem) => void;
  onRequestJob: (jobType: JobType) => void;
}

/**
 * Folder Review tab hosting all four review queues behind one route (`/review?path=...&queue=...`).
 * Step 6 replaces the launcher cards with the inline decision stage and DecisionBar.
 */
export function FolderReviewView({
  items,
  queue,
  onSelectQueue,
  scope,
  counts,
  onStartQueue,
  onOpenItemInQueue,
  onRequestJob,
}: FolderReviewViewProps) {
  const firstNonEmpty = REVIEW_QUEUES.find((id) => counts[id] > 0) ?? "issues";
  const activeQueue = queue ?? firstNonEmpty;
  const meta = QUEUE_META[activeQueue];
  const activeCount = counts[activeQueue];

  const queueItems = useMemo(() => {
    if (activeQueue === "issues") return items.filter(isResolvableIssueItem);
    if (activeQueue === "quality") return items.filter(hasQualityFindings);
    if (activeQueue === "duplicates") return items.filter(isDuplicateItem);
    return items.filter(isCandidateItem);
  }, [activeQueue, items]);

  const nextNonEmpty = REVIEW_QUEUES.find((id) => id !== activeQueue && counts[id] > 0);

  return (
    <div className="folder-review" role="region" aria-label="Review queues">
      <aside className="folder-review__queues" aria-label="Queues">
        <div className="folder-review__kinds" role="tablist" aria-label="Review queues">
          {REVIEW_QUEUES.map((id) => {
            const entry = QUEUE_META[id];
            const count = counts[id];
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
                onClick={() => onSelectQueue(id)}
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

        {queueItems.length > 0 && (
          <div className="folder-review__list">
            {queueItems.map((item) => (
              <button
                key={item.path}
                type="button"
                className="folder-review__item"
                onClick={() => onOpenItemInQueue(activeQueue, item)}
              >
                <img src={galleryItemThumbnailPreviewUrl(item)} alt="" loading="lazy" />
                <span>
                  <strong>{item.name}</strong>
                  <small>
                    {activeQueue === "issues"
                      ? "Caption issue"
                      : activeQueue === "quality"
                        ? "Quality finding"
                        : activeQueue === "duplicates"
                          ? "Duplicate group"
                          : "Pending candidate"}
                  </small>
                </span>
              </button>
            ))}
          </div>
        )}
      </aside>

      <div className="folder-review__main">
        {activeCount === 0 ? (
          <EmptyState
            buddy
            title={meta.emptyTitle}
            description="Run a check to fill this queue."
            action={
              <div className="folder-review__empty-actions">
                <Button onClick={() => onRequestJob(meta.startJobType)}>
                  {meta.startJobLabel}
                </Button>
                {nextNonEmpty && (
                  <Button variant="primary" onClick={() => onSelectQueue(nextNonEmpty)}>
                    Next queue
                  </Button>
                )}
              </div>
            }
          />
        ) : (
          <div className="folder-review__stage">
            <header className="folder-review__header">
              <div>
                <h2>
                  {meta.label}{" "}
                  <span className="folder-review__count">{formatCount(activeCount)}</span>
                </h2>
                {scope && <ScopeNote scope={scope} />}
              </div>
              <Button variant="primary" icon={iconPlay} onClick={() => onStartQueue(activeQueue)}>
                {meta.reviewLabel}
              </Button>
            </header>

            <div className="folder-review__grid">
              {queueItems.map((item) => (
                <button
                  key={item.path}
                  type="button"
                  className="folder-review__card"
                  onClick={() => onOpenItemInQueue(activeQueue, item)}
                >
                  <div className="folder-review__thumb">
                    <img
                      src={galleryItemThumbnailPreviewUrl(item)}
                      alt={item.name}
                      loading="lazy"
                    />
                  </div>
                  <span className="folder-review__card-name">{item.name}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
