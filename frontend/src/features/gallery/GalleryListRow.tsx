import { memo, type MouseEvent } from "react";
import { rowMarkers } from "@/features/gallery/lib/listRowCells";
import { isAudio } from "@/entities/asset/model/itemKind";
import { selectionIntentFor } from "@/features/gallery/lib/selectionIntent";
import { iconAudioLines, iconCheck } from "@/shared/icons";
import type { GalleryItem } from "@/shared/types";
import { captionLength } from "@/entities/asset/model/captionLength";
import { classNames } from "@/shared/lib/classNames";
import { captionPreviewText } from "@/entities/caption/ideogramCaption";
import {
  formatCount,
  formatDimensions,
  formatDurationSeconds,
  formatFileSize,
  formatShortDate,
} from "@/shared/lib/format";
import { Icon } from "@/shared/ui/Icon";
import { MiddleTruncate } from "@/shared/ui/MiddleTruncate";
import { GalleryCardMedia } from "./GalleryCardMedia";
import { Tooltip } from "@/shared/ui/Tooltip";

interface GalleryListRowProps {
  inspected?: boolean;
  item: GalleryItem;
  onSelect: (path: string) => void;
  onOpenFocus?: (path: string) => void;
  selectionMode?: boolean;
  selected?: boolean;
  onToggleSelect?: (path: string) => void;
  onExtendSelect?: (path: string) => void;
  /** Shows the caption text in the Caption column. Defaults to true in the list table. */
  captionPreview?: boolean;
  /** Adds the Duration column, for a list with videos or audio. */
  timed?: boolean;
}

/** A fact this file does not have; an empty cell would read as not loaded yet. */
const NO_VALUE = "–";

export const GalleryListRow = memo(function GalleryListRow({
  inspected = false,
  item,
  onSelect,
  onOpenFocus,
  selectionMode = false,
  selected = false,
  onToggleSelect,
  onExtendSelect,
  captionPreview = true,
  timed = false,
}: GalleryListRowProps) {
  const markers = rowMarkers(item);
  const itemIsAudio = isAudio(item);
  const preview = item.caption.description ? captionPreviewText(item.caption.description) : "";
  const captionLen = item.caption.description ? formatCount(captionLength(item)) : NO_VALUE;
  const dimensions =
    item.file.width && item.file.height
      ? formatDimensions(item.file.width, item.file.height)
      : NO_VALUE;
  const size = item.file.size ? formatFileSize(item.file.size) : "";
  const modified = formatShortDate(item.file.modified_at);

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    const intent = selectionIntentFor(event, selectionMode);

    if (intent === "range" && onExtendSelect) {
      onExtendSelect(item.file.path);
      return;
    }
    if (intent !== "open" && onToggleSelect) {
      onToggleSelect(item.file.path);
      return;
    }
    onSelect(item.file.path);
  };

  const handlePickClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (event.shiftKey && onExtendSelect) {
      onExtendSelect(item.file.path);
      return;
    }
    onToggleSelect?.(item.file.path);
  };

  return (
    <div
      className={classNames(
        "gallery-list-row-wrap",
        selected && "gallery-list-row-wrap--selected",
        inspected && "gallery-list-row-wrap--inspected",
      )}
    >
      <button
        type="button"
        role="checkbox"
        className={classNames("gallery-list-row__pick", selected && "gallery-list-row__pick--on")}
        aria-label={`Select ${item.file.name}`}
        aria-checked={selected}
        disabled={!onToggleSelect}
        onClick={handlePickClick}
      >
        <Icon icon={iconCheck} className="gallery-list-row__pick-icon" />
      </button>

      <button
        data-inspected={inspected || undefined}
        type="button"
        className={classNames(
          "gallery-list-row",
          timed && "gallery-list-row--timed",
          selected && "gallery-list-row--selected",
        )}
        onClick={handleClick}
        onDoubleClick={() => {
          if (!selectionMode) onOpenFocus?.(item.file.path);
        }}
        onDragStart={(event) => event.preventDefault()}
        aria-label={
          selectionMode
            ? `${selected ? "Deselect" : "Select"} ${item.file.name}`
            : `View ${item.file.name}`
        }
        aria-pressed={selectionMode ? selected : undefined}
      >
        <span className="gallery-list-row__check-slot" aria-hidden="true" />
        <span className="gallery-list-row__thumb" aria-hidden="true">
          {itemIsAudio ? (
            <Icon icon={iconAudioLines} className="gallery-list-row__audio-icon" />
          ) : (
            <GalleryCardMedia item={item.file} />
          )}
        </span>
        <MiddleTruncate text={item.file.name} className="gallery-list-row__name" />
        <span className="gallery-list-row__markers">
          {markers.map((marker) => (
            <Tooltip key={marker.key} content={marker.label}>
              <span
                className={`gallery-list-row__marker gallery-list-row__marker--${marker.variant}`}
              >
                <Icon icon={marker.icon} className="gallery-list-row__marker-icon" />
              </span>
            </Tooltip>
          ))}
        </span>
        <span
          className={classNames(
            "gallery-list-row__caption",
            (!preview || !captionPreview) && "gallery-list-row__caption--none",
          )}
        >
          {preview ? (captionPreview ? preview : "Captioned") : "No caption"}
        </span>
        <span className="gallery-list-row__meta-item gallery-list-row__meta-item--characters">
          {captionLen}
        </span>
        <span className="gallery-list-row__meta-item">{dimensions}</span>
        {timed && (
          <span className="gallery-list-row__meta-item">
            {formatDurationSeconds(item.file.duration) || NO_VALUE}
          </span>
        )}
        <span className="gallery-list-row__meta-item">{size}</span>
        <span className="gallery-list-row__meta-item gallery-list-row__meta-item--modified">
          {modified}
        </span>
      </button>
    </div>
  );
});
