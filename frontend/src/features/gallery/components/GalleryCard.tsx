import { memo, type CSSProperties, type MouseEvent } from "react";
import { formatAspectRatio } from "@/features/gallery/lib/aspectRatio";
import { DEFAULT_CARD_OPTIONS } from "@/features/gallery/lib/cardOptions";
import { getCardCaptionDisplay, getCardModifierClass } from "@/features/gallery/lib/captionStatus";
import {
  iconAudioLines,
  iconCheck,
  iconCopyCheck,
  iconMessageDashed,
  iconMessageSquareWarning,
  iconOctagonAlert,
  iconPencil,
  iconPlay,
  iconColumns2,
  iconStamp,
  iconStar,
  iconTriangleAlert,
} from "@/shared/icons";
import {
  isAudio,
  isEditableVideo,
  isGif,
  isMotion,
  isVideo,
} from "@/features/gallery/lib/itemKind";
import { useHoverVideoPreview } from "@/features/gallery/hooks/useHoverVideoPreview";
import { selectionIntentFor } from "@/features/gallery/lib/selectionIntent";
import { isStarred } from "@/features/starred/lib/starPatch";
import type {
  CardBadgeMode,
  GalleryCardAction,
  GalleryDisplayMode,
  GalleryItem,
} from "@/shared/types";
import { classNames } from "@/shared/lib/classNames";
import { captionPreviewText } from "@/shared/lib/ideogramCaption";
import { formatDurationSeconds, formatMegapixels } from "@/shared/lib/format";
import { CardBadge, type CardBadgeVariant } from "./CardBadge";
import { hasQualityFindings, worstQualitySeverity } from "@/features/gallery/lib/quality";
import { GalleryCardActions } from "./GalleryCardActions";
import { GalleryCardMedia } from "./GalleryCardMedia";
import { Icon } from "@/shared/ui/Icon";
import { MiddleTruncate } from "@/shared/ui/MiddleTruncate";
import type { AppIcon } from "@/shared/icons";

type GalleryCardMode = Exclude<GalleryDisplayMode, "list">;

interface CardMark {
  key: string;
  icon: AppIcon;
  label: string;
  variant: CardBadgeVariant;
}

function stateMarksFor(item: GalleryItem): CardMark[] {
  const marks: CardMark[] = [];
  if (isStarred(item)) {
    marks.push({ key: "starred", icon: iconStar, label: "Starred", variant: "starred" });
  }
  if (item.has_issue_file) {
    marks.push({
      key: "issue",
      icon: iconMessageSquareWarning,
      label: "Caption issue",
      variant: "issue",
    });
  }
  if (hasQualityFindings(item)) {
    const error = worstQualitySeverity(item.quality_findings) === "error";
    marks.push({
      key: "quality",
      icon: iconOctagonAlert,
      label: "Quality",
      variant: error ? "quality-error" : "quality",
    });
  }
  if (item.has_duplicate_file) {
    marks.push({ key: "duplicate", icon: iconCopyCheck, label: "Duplicate", variant: "duplicate" });
  }
  if (item.has_candidate) {
    marks.push({ key: "candidate", icon: iconColumns2, label: "Candidate", variant: "candidate" });
  }
  if (item.has_backup) {
    marks.push({ key: "edited", icon: iconPencil, label: "Edited", variant: "edited" });
  }
  if (item.has_watermarked_copy) {
    marks.push({
      key: "watermarked",
      icon: iconStamp,
      label: "Watermarked",
      variant: "watermarked",
    });
  }
  return marks;
}

interface GalleryCardProps {
  inspected?: boolean;
  item: GalleryItem;
  onSelect: (path: string) => void;
  /** Double-clicking a card opens it in Focus view. */
  onOpenFocus?: (path: string) => void;
  displayMode?: GalleryCardMode;
  /** 0 hides the caption and its status line. */
  captionLines?: number;
  showMegapixels?: boolean;
  /** Adds the aspect ratio beside the megapixels. */
  showAspectRatio?: boolean;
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
  onOpenFocus,
  displayMode = "large",
  captionLines = displayMode === "small" ? 0 : DEFAULT_CARD_OPTIONS.largeCaptionLines,
  showMegapixels = true,
  showAspectRatio = false,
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

  const handlePickClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (event.shiftKey && onExtendSelect) {
      onExtendSelect(item.path);
      return;
    }
    onToggleSelect?.(item.path);
  };

  const marks = badges === "hidden" ? [] : stateMarksFor(item);
  const marksOnPic =
    marks.length > 0 && (badges === "full" || (displayMode === "small" && badges === "compact"));
  const marksInline = displayMode === "large" && badges === "compact" && marks.length > 0;
  const mediaLength = formatDurationSeconds(item.duration);
  const mediaTag = itemIsVideo
    ? { icon: iconPlay, label: mediaLength || "Video" }
    : itemIsAudio
      ? { icon: iconAudioLines, label: mediaLength || "Audio" }
      : itemIsGif
        ? { icon: null, label: "GIF" }
        : null;

  const meta =
    displayMode === "large" && item.width && item.height
      ? [
          showAspectRatio && formatAspectRatio(item.width, item.height),
          showMegapixels && formatMegapixels(item.width, item.height),
        ]
          .filter(Boolean)
          .join(" · ")
      : null;

  return (
    <div
      className={classNames(
        "card-cell",
        `card-cell--${displayMode}`,
        selected && "card-cell--selected",
        selectionMode && "card-cell--selecting",
        inspected && "card-cell--inspected",
      )}
    >
      <button
        data-inspected={inspected || undefined}
        type="button"
        className={classNames(
          "card",
          `card--${displayMode}`,
          badges === "compact" && "card--compact-badges",
          getCardModifierClass(item),
          isMotion(item) && "card--video",
          itemIsAudio && "card--audio",
          selected && "card--selected",
        )}
        {...hoverHandlers}
        onClick={handleClick}
        onDoubleClick={() => {
          if (!selectionMode) onOpenFocus?.(item.path);
        }}
        onDragStart={(event) => event.preventDefault()}
        aria-label={
          selectionMode ? `${selected ? "Deselect" : "Select"} ${item.name}` : `View ${item.name}`
        }
        aria-pressed={selectionMode ? selected : undefined}
      >
        <div className="card__frame">
          <div
            className={classNames(
              "card__media",
              (item.width ?? 0) > 0 && (item.height ?? 0) > 0 && "card__media--fitted",
            )}
          >
            <GalleryCardMedia item={item} previewing={previewing} />
            {mediaTag && (
              <span className="card__tag" aria-hidden="true">
                {mediaTag.icon && <Icon icon={mediaTag.icon} className="card__tag-icon" />}
                <span>{mediaTag.label}</span>
              </span>
            )}
            {marksOnPic && (
              <span className="card__marks card__marks--on-pic" aria-hidden="true">
                {marks.map((mark) => (
                  <CardBadge
                    key={mark.key}
                    icon={mark.icon}
                    compact={badges === "compact"}
                    label={mark.label}
                    variant={mark.variant}
                  />
                ))}
              </span>
            )}
          </div>
        </div>

        {displayMode === "large" && (
          <div className="card__body">
            <span className="card__head">
              <MiddleTruncate text={item.name} className="card__title" />
              {marksInline && (
                <span className="card__marks card__marks--inline">
                  {marks.map((mark) => (
                    <CardBadge
                      key={mark.key}
                      icon={mark.icon}
                      compact
                      inline
                      label={mark.label}
                      variant={mark.variant}
                    />
                  ))}
                </span>
              )}
              {meta && <span className="card__meta">{meta}</span>}
            </span>
            {captionLines === 0 ? null : item.description ? (
              <p
                className="card__description"
                style={{ "--card-caption-lines": captionLines } as CSSProperties}
              >
                {captionPreviewText(item.description)}
              </p>
            ) : captionDisplay ? (
              <div
                className={`card__caption-status card__caption-status--${captionDisplay.variant}`}
              >
                <Icon icon={statusIcon} className="card__caption-status__icon" />
                <span>{captionDisplay.message}</span>
              </div>
            ) : null}
          </div>
        )}
      </button>

      {onToggleSelect && (
        <button
          type="button"
          role="checkbox"
          className={classNames("card__pick", selected && "card__pick--selected")}
          aria-label={`Select ${item.name}`}
          aria-checked={selected}
          tabIndex={selectionMode || selected ? 0 : -1}
          onClick={handlePickClick}
        >
          <Icon icon={iconCheck} className="card__pick-icon" />
        </button>
      )}

      {!selectionMode && (
        <GalleryCardActions
          item={item}
          displayMode={displayMode}
          selectionMode={selectionMode}
          cardActions={cardActions}
          onOpen={onSelect}
          onCopyCaptionFailed={onCopyCaptionFailed}
          onAction={onAction}
        />
      )}
    </div>
  );
});
