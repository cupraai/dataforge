import { memo, useRef, type CSSProperties, type MouseEvent } from "react";
import { formatAspectRatio } from "@/features/gallery/lib/aspectRatio";
import { largeCardShowsTags } from "@/features/gallery/lib/cardGeometry";
import { DEFAULT_CARD_OPTIONS } from "@/features/gallery/lib/cardOptions";
import { getCardCaptionDisplay, getCardModifierClass } from "@/features/gallery/lib/captionStatus";
import {
  iconAudioLines,
  iconCheck,
  iconFileImage,
  iconCopyCheck,
  iconMessageDashed,
  iconMessageWarning,
  iconPencil,
  iconBadgeCheck,
  iconSquareExclamationPoint,
  iconStamp,
  iconTriangleAlert,
  iconVideo,
} from "@/shared/icons";
import {
  isAudio,
  isEditableVideo,
  isGif,
  isMotion,
  isVideo,
} from "@/features/gallery/lib/itemKind";
import { useHoverVideoPreview } from "@/features/gallery/hooks/useHoverVideoPreview";
import { useWrappedCount } from "@/features/gallery/hooks/useWrappedCount";
import { selectionIntentFor } from "@/features/gallery/lib/selectionIntent";
import type {
  CardBadgeMode,
  GalleryCardAction,
  GalleryDisplayMode,
  GalleryItem,
} from "@/shared/types";
import { classNames } from "@/shared/lib/classNames";
import { formatDurationSeconds, formatMegapixels } from "@/shared/lib/format";
import { CardBadge } from "./CardBadge";
import { hasQualityFindings, worstQualitySeverity } from "@/features/gallery/lib/quality";
import { GalleryCardActions } from "./GalleryCardActions";
import { GalleryCardMedia } from "./GalleryCardMedia";
import { Badge } from "@/shared/ui/Badge";
import { Icon } from "@/shared/ui/Icon";
import { MiddleTruncate } from "@/shared/ui/MiddleTruncate";
import { Tooltip } from "@/shared/ui/Tooltip";

type GalleryCardMode = Exclude<GalleryDisplayMode, "list">;

interface GalleryCardProps {
  inspected?: boolean;
  item: GalleryItem;
  onSelect: (path: string) => void;
  displayMode?: GalleryCardMode;
  /** 0 hides the caption and its status pill. */
  captionLines?: number;
  showMegapixels?: boolean;
  /** Adds the aspect ratio beside the megapixels. */
  showAspectRatio?: boolean;
  /** Large cards only: the strongest tags in one row at the bottom. */
  showTags?: boolean;
  badges?: CardBadgeMode;
  selectionMode?: boolean;
  selected?: boolean;
  onToggleSelect?: (path: string) => void;
  onExtendSelect?: (path: string) => void;
  /** Must keep its identity, as both callbacks below must: the card is memoized. */
  cardActions?: readonly GalleryCardAction[];
  onCopyCaptionFailed?: () => void;
  onAction?: (action: GalleryCardAction, item: GalleryItem) => void;
}

export const GalleryCard = memo(function GalleryCard({
  inspected = false,
  item,
  onSelect,
  displayMode = "large",
  captionLines = displayMode === "small"
    ? DEFAULT_CARD_OPTIONS.smallCaptionLines
    : DEFAULT_CARD_OPTIONS.largeCaptionLines,
  showMegapixels = true,
  showAspectRatio = false,
  showTags = false,
  badges = DEFAULT_CARD_OPTIONS.badges,
  selectionMode = false,
  selected = false,
  onToggleSelect,
  onExtendSelect,
  cardActions = DEFAULT_CARD_OPTIONS.cardActions,
  onCopyCaptionFailed,
  onAction,
}: GalleryCardProps) {
  const captionDisplay = getCardCaptionDisplay(item);
  const statusIcon = captionDisplay?.variant === "warning" ? iconTriangleAlert : iconMessageDashed;
  const itemIsVideo = isVideo(item);
  const itemIsGif = isGif(item);
  const itemIsAudio = isAudio(item);
  // The editable set is exactly what a <video> element can decode.
  const { previewing, hoverHandlers } = useHoverVideoPreview(isEditableVideo(item));
  const tagsShown = displayMode === "large" && largeCardShowsTags(item, showTags);
  const tagListRef = useRef<HTMLSpanElement>(null);
  const hiddenTags = useWrappedCount(tagListRef, tagsShown ? item.tags : null);

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    const intent = selectionIntentFor(event, selectionMode);

    if (intent === "range" && onExtendSelect) {
      onExtendSelect(item.path);
      return;
    }
    if (intent !== "open" && onToggleSelect) {
      onToggleSelect(item.path);
      return;
    }
    onSelect(item.path);
  };

  // Compact badges drop word labels to icons, but keep a length or a GIF mark: the icon alone
  // cannot say either.
  const showBadges = badges !== "hidden";
  const compactBadges = badges === "compact";
  const fileBadgesShown =
    showBadges &&
    (itemIsVideo || itemIsAudio || itemIsGif || item.has_backup || item.has_watermarked_copy);
  const qualityFlagged = hasQualityFindings(item);
  const findingBadgesShown =
    showBadges &&
    (item.has_issue_file || item.has_candidate || item.has_duplicate_file || qualityFlagged);
  const mediaLength = formatDurationSeconds(item.duration);
  const meta =
    item.width && item.height
      ? [
          showMegapixels && formatMegapixels(item.width, item.height),
          showAspectRatio && formatAspectRatio(item.width, item.height),
        ]
          .filter(Boolean)
          .join(" · ")
      : null;

  return (
    <div className="card-cell">
      <button
        data-inspected={inspected || undefined}
        type="button"
        className={classNames(
          "card",
          `card--${displayMode}`,
          compactBadges && "card--compact-badges",
          getCardModifierClass(item),
          isMotion(item) && "card--video",
          selected && "card--selected",
        )}
        {...hoverHandlers}
        onClick={handleClick}
        onDragStart={(event) => event.preventDefault()}
        aria-label={
          selectionMode ? `${selected ? "Deselect" : "Select"} ${item.name}` : `View ${item.name}`
        }
        aria-pressed={selectionMode ? selected : undefined}
      >
        <div
          className={classNames(
            "card__media",
            displayMode === "large" &&
              (item.width ?? 0) > 0 &&
              (item.height ?? 0) > 0 &&
              "card__media--fitted",
          )}
        >
          <GalleryCardMedia
            item={item}
            previewing={previewing}
            backdrop={displayMode === "small"}
          />
          {selectionMode && (
            <span className="card__selection-indicator" aria-hidden="true">
              {selected && <Icon icon={iconCheck} className="card__selection-indicator-icon" />}
            </span>
          )}
          {/* The file's own facts on the left; caption and dataset findings on the right. */}
          {(fileBadgesShown || findingBadgesShown) && (
            <span className="card__badges">
              {fileBadgesShown && (
                <span className="card__file-badges">
                  {itemIsVideo && (
                    <CardBadge
                      icon={iconVideo}
                      compact={compactBadges && !mediaLength}
                      label={mediaLength || "Video"}
                      variant="video"
                      numeric={!!mediaLength}
                    />
                  )}
                  {itemIsAudio && (
                    <CardBadge
                      icon={iconAudioLines}
                      compact={compactBadges && !mediaLength}
                      label={mediaLength || "Audio"}
                      variant="audio"
                      numeric={!!mediaLength}
                    />
                  )}
                  {itemIsGif && (
                    <CardBadge icon={iconFileImage} compact={false} label="GIF" variant="gif" />
                  )}
                  {item.has_backup && (
                    <CardBadge
                      icon={iconPencil}
                      compact={compactBadges}
                      label="Edited"
                      variant="edited"
                    />
                  )}
                  {item.has_watermarked_copy && (
                    <CardBadge
                      icon={iconStamp}
                      compact={compactBadges}
                      label="Watermarked"
                      variant="watermarked"
                    />
                  )}
                </span>
              )}
              {findingBadgesShown && (
                <span className="card__badge-stack">
                  {item.has_issue_file && (
                    <CardBadge
                      icon={iconMessageWarning}
                      compact={compactBadges}
                      label="Issue"
                      variant="issue"
                    />
                  )}
                  {item.has_candidate && (
                    <CardBadge
                      icon={iconSquareExclamationPoint}
                      compact={compactBadges}
                      label="Candidate"
                      variant="candidate"
                    />
                  )}
                  {item.has_duplicate_file && (
                    <CardBadge
                      icon={iconCopyCheck}
                      compact={compactBadges}
                      label="Duplicate"
                      variant="duplicate"
                    />
                  )}
                  {qualityFlagged && (
                    <CardBadge
                      icon={iconBadgeCheck}
                      compact={compactBadges}
                      label="Quality"
                      variant={
                        worstQualitySeverity(item.quality_findings) === "error"
                          ? "quality-error"
                          : "quality"
                      }
                    />
                  )}
                </span>
              )}
            </span>
          )}
        </div>
        <div className="card__body">
          <span className="card__head">
            <MiddleTruncate text={item.name} className="card__title" />
            {meta && <span className="card__meta">{meta}</span>}
          </span>
          {tagsShown && (
            <span className="card__tags">
              {/* Every tag, strongest first: the ones that do not fit wrap out of sight. */}
              <span ref={tagListRef} className="card__tag-list">
                {item.tags.map((tag) => (
                  <Badge key={tag.label} uppercase={false} className="card__tag">
                    {tag.label}
                  </Badge>
                ))}
              </span>
              {hiddenTags > 0 && (
                <Tooltip
                  content={item.tags
                    .slice(item.tags.length - hiddenTags)
                    .map((tag) => tag.label)
                    .join(", ")}
                  placement="top"
                >
                  <Badge tone="placeholder" uppercase={false} className="card__tags-more">
                    +{hiddenTags} more
                  </Badge>
                </Tooltip>
              )}
            </span>
          )}
          {captionLines === 0 ? null : item.description ? (
            <p
              className="card__description"
              style={{ "--card-caption-lines": captionLines } as CSSProperties}
            >
              {item.description}
            </p>
          ) : captionDisplay ? (
            <div className={`card__caption-status card__caption-status--${captionDisplay.variant}`}>
              <Icon icon={statusIcon} className="card__caption-status__icon" />
              <span>{captionDisplay.message}</span>
            </div>
          ) : null}
        </div>
      </button>
      <GalleryCardActions
        item={item}
        displayMode={displayMode}
        selectionMode={selectionMode}
        cardActions={cardActions}
        onOpen={onSelect}
        onCopyCaptionFailed={onCopyCaptionFailed}
        onAction={onAction}
      />
    </div>
  );
});
