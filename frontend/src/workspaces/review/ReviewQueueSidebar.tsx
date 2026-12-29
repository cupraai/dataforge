import { useEffect, useRef } from "react";
import {
  isOrphanedCandidate,
  type CandidateReviewEntry,
} from "@/entities/asset/model/candidateReview";
import { isAudio } from "@/entities/asset/model/itemKind";
import { hasQualityFindings, qualitySummary } from "@/entities/asset/model/quality";
import { galleryItemThumbnailPreviewUrl } from "@/entities/asset/model/thumbnail";
import type { ReviewScope } from "@/entities/folder/reviewScope";
import { REVIEW_QUEUES, type ReviewQueueId } from "@/entities/navigation/folderHistory";
import { iconAudioLines, iconCheck } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatCount } from "@/shared/lib/format";
import type { DuplicateGroup, GalleryItem } from "@/shared/types";
import { Icon } from "@/shared/ui/Icon";
import { issueSubtitle, pluralize, sortDuplicateMembers } from "./reviewHelpers";
import { QUEUE_META } from "./reviewQueueMeta";

interface ReviewQueueSidebarProps {
  activeQueue: ReviewQueueId;
  activeKey: string | undefined;
  queueCounts: Record<ReviewQueueId, number>;
  scope: ReviewScope | undefined;
  openCount: number;
  folderCount: number;
  hasActiveItem: boolean;
  clampedIndex: number;
  busy: boolean;
  issueItems: readonly GalleryItem[];
  duplicateGroups: readonly DuplicateGroup[];
  qualityItems: readonly GalleryItem[];
  candidateEntries: readonly CandidateReviewEntry[];
  onSelectQueue: (queue: ReviewQueueId) => void;
  onShowAll: (() => void) | undefined;
  onGoTo: (index: number) => void;
}

export function ReviewQueueSidebar({
  activeQueue,
  activeKey,
  queueCounts,
  scope,
  openCount,
  folderCount,
  hasActiveItem,
  clampedIndex,
  busy,
  issueItems,
  duplicateGroups,
  qualityItems,
  candidateEntries,
  onSelectQueue,
  onShowAll,
  onGoTo,
}: ReviewQueueSidebarProps) {
  const listRef = useRef<HTMLDivElement>(null);

  // Keep the active queue item visible inside the left rail list.
  useEffect(() => {
    const activeButton = listRef.current?.querySelector<HTMLElement>('[aria-current="true"]');
    if (activeButton && typeof activeButton.scrollIntoView === "function") {
      activeButton.scrollIntoView({ block: "nearest" });
    }
  }, [activeKey, activeQueue]);

  return (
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
                onClick={() => onGoTo(idx)}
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
                  onClick={() => onGoTo(idx)}
                />
              );
            })}

          {activeQueue === "quality" &&
            qualityItems.map((item, idx) => (
              <QueueListButton
                key={item.file.path}
                item={item}
                subtitle={
                  hasQualityFindings(item) ? qualitySummary(item.review.quality_findings) : ""
                }
                active={idx === clampedIndex}
                disabled={busy}
                onClick={() => onGoTo(idx)}
              />
            ))}

          {activeQueue === "candidates" &&
            candidateEntries.map((entry, idx) => {
              const thumbItem = entry.source ?? entry.candidate;
              const preset = entry.source?.candidate.preset ?? entry.candidate.candidate.preset;
              const subtitle =
                preset ??
                (isOrphanedCandidate(entry) ? "Original file missing" : "Pending candidate");
              return (
                <QueueListButton
                  key={entry.path}
                  item={thumbItem}
                  title={entry.name}
                  subtitle={subtitle}
                  active={idx === clampedIndex}
                  disabled={busy}
                  onClick={() => onGoTo(idx)}
                />
              );
            })}
        </div>
      )}
    </aside>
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
