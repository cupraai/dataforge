import { useEffect, useMemo, useRef, type CSSProperties } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { loadableKind } from "@/entities/asset/model/loadableKind";
import { galleryThumbnailPreviewUrl } from "@/entities/asset/model/thumbnail";
import { MediaPreview } from "@/entities/asset/ui/MediaPreview";
import { iconCheck } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatDurationSeconds } from "@/shared/lib/format";
import { groupIntoRows, rowCacheKey } from "@/shared/lib/groupIntoRows";
import type { GalleryItem } from "@/shared/types";
import { Icon } from "@/shared/ui/Icon";
import { MiddleTruncate } from "@/shared/ui/MiddleTruncate";

/** Close to a row's height, until it is measured. */
const ROW_ESTIMATE = 176;
const ROW_GAP = 8;

interface MediaTileGridProps {
  items: readonly GalleryItem[];
  value: string | null;
  active: number;
  listId: string;
  optionId: (index: number) => string;
  label: string;
  /** The search field's arrow keys move by as many. */
  columns: number;
  emptyText: string;
  onActivate: (index: number) => void;
  onPick: (item: GalleryItem) => void;
}

/**
 * Files to pick from by their picture, moved through from a search field that keeps the focus.
 * Only the rows in view are drawn: a folder can hold thousands of files.
 */
export function MediaTileGrid({
  items,
  value,
  active,
  listId,
  optionId,
  label,
  columns,
  emptyText,
  onActivate,
  onPick,
}: MediaTileGridProps) {
  // Owned here: a parent's ref attaches after the virtualizer first looks for it, and the
  // list would open empty.
  const scrollRef = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => groupIntoRows([...items], columns), [items, columns]);
  // Flags TanStack Virtual for the React Compiler, which this app does not use.
  // oxlint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_ESTIMATE,
    gap: ROW_GAP,
    overscan: 2,
    getItemKey: (index) => rowCacheKey((rows[index] ?? []).map((item) => item.file)),
  });

  // Keeps the keyboard's tile in view, and opens on the chosen one.
  const { scrollToIndex } = virtualizer;
  const activeRow = Math.floor(active / columns);
  useEffect(() => {
    if (rows.length > 0) scrollToIndex?.(activeRow, { align: "auto" });
  }, [activeRow, rows.length, scrollToIndex]);

  return (
    <div ref={scrollRef} className="media-tiles">
      {items.length === 0 ? (
        <p className="media-tiles__empty">{emptyText}</p>
      ) : (
        <div
          id={listId}
          role="listbox"
          aria-label={label}
          className="media-tiles__list"
          style={
            { height: `${virtualizer.getTotalSize()}px`, "--columns": columns } as CSSProperties
          }
        >
          {virtualizer.getVirtualItems().map((row) => (
            <div
              key={row.key}
              ref={virtualizer.measureElement}
              data-index={row.index}
              role="presentation"
              className="media-tiles__row"
              style={{ transform: `translateY(${row.start}px)` }}
            >
              {(rows[row.index] ?? []).map((item, column) => {
                const index = row.index * columns + column;
                const chosen = item.file.path === value;
                return (
                  /* oxlint-disable-next-line
                     jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus
                     -- activedescendant option; the search field keeps focus */
                  <div
                    key={item.file.path}
                    id={optionId(index)}
                    role="option"
                    aria-selected={chosen}
                    aria-setsize={items.length}
                    aria-posinset={index + 1}
                    aria-label={item.file.name}
                    className={classNames(
                      "media-tiles__tile",
                      index === active && "media-tiles__tile--active",
                      chosen && "media-tiles__tile--chosen",
                    )}
                    onPointerMove={() => onActivate(index)}
                    onClick={() => onPick(item)}
                  >
                    <span className="media-tiles__media">
                      {/* The gallery's own thumbnail, so it is usually cached already. */}
                      <MediaPreview
                        kind={loadableKind(item.file.media_type) ?? "image"}
                        src={galleryThumbnailPreviewUrl(
                          item.file.path,
                          item.file.modified_at,
                          item.file.size,
                        )}
                      />
                      {item.file.duration != null && (
                        <span className="media-tiles__duration">
                          {formatDurationSeconds(item.file.duration)}
                        </span>
                      )}
                      {chosen && (
                        <span className="media-tiles__check" aria-hidden="true">
                          <Icon icon={iconCheck} />
                        </span>
                      )}
                    </span>
                    <MiddleTruncate text={item.file.name} className="media-tiles__name" />
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
