import { useVirtualizer } from "@tanstack/react-virtual";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { galleryLayoutFor, type GalleryModeLayout } from "@/features/gallery/lib/layout";
import { groupIntoRows, rowCacheKey } from "@/features/gallery/lib/groupIntoRows";
import { useGalleryVisiblePrefetch } from "@/features/gallery/lib/visiblePrefetch";
import { useGalleryBackToTop } from "@/features/gallery/hooks/useGalleryBackToTop";
import { useGalleryColumns } from "@/features/gallery/hooks/useGalleryColumns";
import { useGalleryScrollMargin } from "@/features/gallery/hooks/useGalleryScrollMargin";
import { useInspectedCardAnchor } from "@/features/gallery/hooks/useInspectedCardAnchor";
import { useGallerySelectionContext } from "@/features/gallery/context/GallerySelectionContext";
import type {
  CardBadgeMode,
  GalleryCardAction,
  GalleryDisplayMode,
  GalleryItem,
} from "@/shared/types";
import { GalleryBackToTop } from "./GalleryBackToTop";
import { GalleryCard } from "./GalleryCard";
import { GalleryListRow } from "./GalleryListRow";

interface GalleryUniformGridProps {
  items: GalleryItem[];
  onSelect: (path: string) => void;
  displayMode: Exclude<GalleryDisplayMode, "large">;
  /** Small cards only; 0 hides the caption and its status pill. */
  captionLines: number;
  /** Small cards only. */
  showMegapixels: boolean;
  /** List rows only. */
  captionPreview: boolean;
  /** Small cards only. */
  badges: CardBadgeMode;
  /** Small cards only. */
  cardActions: readonly GalleryCardAction[];
}

function estimateRowSize(
  row: GalleryItem[],
  layout: GalleryModeLayout,
  captionLines: number,
): number {
  return captionLines > 0 && row.some((item) => Boolean(item.description))
    ? layout.captionRowEstimate
    : layout.rowEstimate;
}

export function GalleryUniformGrid({
  items,
  onSelect,
  displayMode,
  captionLines,
  showMegapixels,
  captionPreview,
  badges,
  cardActions,
}: GalleryUniformGridProps) {
  const {
    selectionMode,
    selectedPaths,
    toggleSelectedPath,
    extendSelectionTo,
    inspectedPath,
    runCardAction,
    actions: { notifyCopyCaptionFailed },
  } = useGallerySelectionContext();
  const listRef = useRef<HTMLDivElement>(null);
  const layout = galleryLayoutFor(displayMode);
  const { columnCount } = useGalleryColumns(listRef, displayMode);
  const rowCount = Math.ceil(items.length / columnCount);
  // The mode too: list mode adds column headings to the section header above the list.
  const { scrollElement, scrollMargin } = useGalleryScrollMargin(listRef, [
    items.length,
    columnCount,
    displayMode,
  ]);

  const rows = useMemo(() => groupIntoRows(items, columnCount), [columnCount, items]);

  // Flags TanStack Virtual for the React Compiler, which this app does not use.
  // oxlint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollElement,
    estimateSize: (index) => estimateRowSize(rows[index] ?? [], layout, captionLines),
    gap: layout.gap,
    overscan: layout.overscan,
    scrollMargin,
    getItemKey: (index) => rowCacheKey(rows[index] ?? []),
    indexAttribute: "data-row-index",
    enabled: rowCount > 0,
  });

  // Row keys are path-based; a mode or caption switch at the same column count would reuse old
  // heights.
  const { measure } = virtualizer;
  useEffect(() => {
    measure();
  }, [captionLines, displayMode, measure]);

  const indexByPath = useMemo(
    () => new Map(items.map((item, index) => [item.path, index])),
    [items],
  );
  // Row starts already include the scroll margin.
  useInspectedCardAnchor(
    scrollElement,
    inspectedPath,
    String(columnCount),
    (path) => {
      const index = indexByPath.get(path);
      if (index === undefined) return null;
      // Rows measured this commit reach the cache only when it is rebuilt, which the total size does.
      virtualizer.getTotalSize();
      return virtualizer.measurementsCache[Math.floor(index / columnCount)]?.start ?? null;
    },
    // Through the virtualizer, whose own size corrections would start from the offset it last read.
    (offset) => virtualizer.scrollToOffset(offset),
  );

  const rowAt = useCallback((index: number) => rows[index] ?? [], [rows]);
  useGalleryVisiblePrefetch(scrollElement, rowAt, rows.length, virtualizer);
  const { visible: backToTopVisible, scrollToTop } = useGalleryBackToTop(scrollElement);

  return (
    <>
      <div ref={listRef} className={`gallery-virtual gallery-virtual--${displayMode}`}>
        <div
          className="gallery-virtual__inner"
          style={{ height: `${virtualizer.getTotalSize()}px` }}
        >
          {virtualizer.getVirtualItems().map((virtualRow) => {
            const rowItems = rows[virtualRow.index] ?? [];

            return (
              <div
                key={virtualRow.key}
                ref={virtualizer.measureElement}
                data-row-index={virtualRow.index}
                className="gallery-row"
                style={{
                  gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))`,
                  top: `${virtualRow.start - scrollMargin}px`,
                }}
              >
                {rowItems.map((item) =>
                  displayMode === "list" ? (
                    <GalleryListRow
                      inspected={inspectedPath === item.path}
                      key={item.path}
                      item={item}
                      onSelect={onSelect}
                      selectionMode={selectionMode}
                      selected={selectedPaths.has(item.path)}
                      onToggleSelect={toggleSelectedPath}
                      onExtendSelect={extendSelectionTo}
                      captionPreview={captionPreview}
                    />
                  ) : (
                    <GalleryCard
                      inspected={inspectedPath === item.path}
                      key={item.path}
                      item={item}
                      onSelect={onSelect}
                      displayMode={displayMode}
                      captionLines={captionLines}
                      showMegapixels={showMegapixels}
                      badges={badges}
                      selectionMode={selectionMode}
                      selected={selectedPaths.has(item.path)}
                      onToggleSelect={toggleSelectedPath}
                      onExtendSelect={extendSelectionTo}
                      cardActions={cardActions}
                      onCopyCaptionFailed={notifyCopyCaptionFailed}
                      onAction={runCardAction}
                    />
                  ),
                )}
              </div>
            );
          })}
        </div>
      </div>
      <GalleryBackToTop visible={backToTopVisible} onClick={scrollToTop} />
    </>
  );
}
