import type { KeeperChoice } from "@/features/gallery/lib/duplicates";
import { isVideo } from "@/features/gallery/lib/itemKind";
import { galleryItemMediaUrl } from "@/features/gallery/lib/thumbnail";
import { classNames } from "@/shared/lib/classNames";
import { formatCount, formatFileSize } from "@/shared/lib/format";
import type { GalleryItem } from "@/shared/types";
import { Tooltip } from "@/shared/ui/Tooltip";
import { DUPLICATE_SUGGESTION_TAG, formatWordCount } from "./reviewHelpers";

interface DuplicateCompareStageProps {
  members: readonly GalleryItem[];
  selectedPath: string | null;
  suggestion: KeeperChoice | null;
  disabled?: boolean;
  onSelect: (path: string) => void;
}

/** Side-by-side duplicate cards with number keycaps, Keep/Delete verdict, and comparison facts. */
export function DuplicateCompareStage({
  members,
  selectedPath,
  suggestion,
  disabled = false,
  onSelect,
}: DuplicateCompareStageProps) {
  return (
    <div className="review-dupes" role="radiogroup" aria-label="Which file to keep">
      {members.map((member, index) => {
        const selected = member.path === selectedPath;
        const aspectRatio = member.width && member.height ? member.width / member.height : 4 / 3;
        const suggestedTag =
          suggestion?.path === member.path ? DUPLICATE_SUGGESTION_TAG[suggestion.reason] : null;
        return (
          <button
            key={member.path}
            type="button"
            role="radio"
            aria-checked={selected}
            className={classNames("review-dupes__card", selected && "review-dupes__card--keep")}
            disabled={disabled}
            onClick={() => onSelect(member.path)}
          >
            {isVideo(member) ? (
              <video
                className="review-dupes__media"
                src={galleryItemMediaUrl(member)}
                style={{ aspectRatio }}
                autoPlay
                loop
                muted
                playsInline
                preload="metadata"
              />
            ) : (
              <img
                className="review-dupes__media"
                src={galleryItemMediaUrl(member)}
                alt={member.name}
                style={{ aspectRatio }}
                loading="lazy"
                draggable={false}
              />
            )}

            <div className="review-dupes__head">
              {index < 9 && <kbd className="kbd">{index + 1}</kbd>}
              <Tooltip content={member.name} whenTruncated>
                <b className="review-dupes__name">{member.name}</b>
              </Tooltip>
              {suggestedTag && <span className="review-dupes__tag">{suggestedTag}</span>}
              <span className="review-dupes__grow" aria-hidden="true" />
              <span className="review-dupes__verdict">{selected ? "Keep" : "Delete"}</span>
            </div>

            <dl className="review-dupes__facts">
              <div>
                <dt>Dimensions</dt>
                <dd>
                  {member.width && member.height
                    ? `${formatCount(member.width)} × ${formatCount(member.height)}`
                    : "Unknown"}
                </dd>
              </div>
              <div>
                <dt>File size</dt>
                <dd>{member.size != null ? formatFileSize(member.size) : "Unknown"}</dd>
              </div>
              <div>
                <dt>Caption</dt>
                <dd>{formatWordCount(member.description)}</dd>
              </div>
            </dl>
          </button>
        );
      })}
    </div>
  );
}
