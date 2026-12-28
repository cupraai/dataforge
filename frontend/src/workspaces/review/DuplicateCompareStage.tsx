import type { KeeperChoice } from "@/entities/asset/model/duplicates";
import { isVideo } from "@/entities/asset/model/itemKind";
import { galleryItemMediaUrl } from "@/entities/asset/model/thumbnail";
import { classNames } from "@/shared/lib/classNames";
import { formatDimensions, formatFileSize } from "@/shared/lib/format";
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
        const selected = member.file.path === selectedPath;
        const aspectRatio =
          member.file.width && member.file.height ? member.file.width / member.file.height : 4 / 3;
        const suggestedTag =
          suggestion?.path === member.file.path
            ? DUPLICATE_SUGGESTION_TAG[suggestion.reason]
            : null;
        return (
          <button
            key={member.file.path}
            type="button"
            role="radio"
            aria-checked={selected}
            className={classNames("review-dupes__card", selected && "review-dupes__card--keep")}
            disabled={disabled}
            onClick={() => onSelect(member.file.path)}
          >
            {isVideo(member) ? (
              <video
                className="review-dupes__media"
                src={galleryItemMediaUrl(member.file)}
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
                src={galleryItemMediaUrl(member.file)}
                alt={member.file.name}
                style={{ aspectRatio }}
                loading="lazy"
                draggable={false}
              />
            )}

            <div className="review-dupes__head">
              {index < 9 && <kbd className="kbd">{index + 1}</kbd>}
              <Tooltip content={member.file.name} whenTruncated>
                <b className="review-dupes__name">{member.file.name}</b>
              </Tooltip>
              {suggestedTag && <span className="review-dupes__tag">{suggestedTag}</span>}
              <span className="review-dupes__grow" aria-hidden="true" />
              <span className="review-dupes__verdict">{selected ? "Keep" : "Delete"}</span>
            </div>

            <dl className="review-dupes__facts">
              <div>
                <dt>Dimensions</dt>
                <dd>
                  {member.file.width && member.file.height
                    ? formatDimensions(member.file.width, member.file.height)
                    : "Unknown"}
                </dd>
              </div>
              <div>
                <dt>File size</dt>
                <dd>{member.file.size != null ? formatFileSize(member.file.size) : "Unknown"}</dd>
              </div>
              <div>
                <dt>Caption</dt>
                <dd>{formatWordCount(member.caption.description)}</dd>
              </div>
            </dl>
          </button>
        );
      })}
    </div>
  );
}
