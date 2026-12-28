import { useVirtualizer } from "@tanstack/react-virtual";
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, type Ref } from "react";
import {
  useIsPathSelected,
  useSelectionMode,
  useSelectionStore,
} from "@/entities/asset/selectionStore";
import { useInspectedPath, useIsPathInspected } from "@/entities/navigation/viewerStore";
import { galleryLayoutFor } from "@/entities/folder/layout";
import type { GalleryScrollHandle } from "@/features/gallery/lib/galleryScrollHandle";
import { useGalleryVisiblePrefetch } from "@/features/gallery/lib/visiblePrefetch";
import { useGalleryBackToTop } from "@/features/gallery/hooks/useGalleryBackToTop";
import { useGalleryScrollMargin } from "@/features/gallery/hooks/useGalleryScrollMargin";
import { useInspectedCardAnchor } from "@/features/gallery/hooks/useInspectedCardAnchor";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import type { GalleryItem } from "@/shared/types";
import { GalleryBackToTop } from "./GalleryBackToTop";
import { hasDurations } from "@/features/gallery/lib/listRowCells";
import { GalleryListRow } from "./GalleryListRow";

interface GalleryUniformGridProps {
  items: GalleryItem[];
  onSelect: (path: string) => void;
  onOpenFocus?: (path: string) => void;
  /** List rows only: show caption text in the Caption column. */
  captionPreview?: boolean;
  scrollHandleRef?: Ref<GalleryScrollHandle>;
  onVisibleRangeChange?: (range: readonly [number, number]) => void;
}

/** Virtualized list view (48px rows), keeping only rows near the viewport in the DOM. */
export function GalleryUniformGrid({
  items,
  onSelect,
  onOpenFocus,
  captionPreview = true,
  scrollHandleRef,
  onVisibleRangeChange,
}: GalleryUniformGridProps) {
  const toggleSelectedPath = useSelectionStore((state) => state.toggle);
  const selectRange = useSelectionStore((state) => state.selectRange);
  const itemsRef = useLatestRef(items);
  const extendSelectionTo = useCallback(
    (path: string) => {
      selectRange(
        itemsRef.current.map((item) => item.file.path),
        path,
      );
    },
    [itemsRef, selectRange],
  );
  const inspectedPath = useInspectedPath();
  const listRef = useRef<HTMLDivElement>(null);
  const layout = galleryLayoutFor("list");
  const { scrollElement, scrollMargin } = useGalleryScrollMargin(listRef, [items.length]);

  // Flags TanStack Virtual for the React Compiler, which this app does not use.
  // oxlint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollElement,
    estimateSize: () => layout.rowEstimate,
    gap: layout.gap,
    overscan: layout.overscan,
    scrollMargin,
    getItemKey: (index) => items[index]?.file.path ?? index,
    indexAttribute: "data-row-index",
    enabled: items.length > 0,
  });

  const indexByPath = useMemo(
    () => new Map(items.map((item, index) => [item.file.path, index])),
    [items],
  );
  useInspectedCardAnchor(
    scrollElement,
    inspectedPath,
    "list",
    (path) => {
      const index = indexByPath.get(path);
      if (index === undefined) return null;
      virtualizer.getTotalSize();
      return virtualizer.measurementsCache[index]?.start ?? null;
    },
    (offset) => virtualizer.scrollToOffset(offset),
  );

  useImperativeHandle(
    scrollHandleRef,
    () => ({
      scrollToIndex(index: number) {
        if (index < 0 || index >= items.length) return;
        virtualizer.scrollToOffset(
          index === 0 ? 0 : Math.max(0, scrollMargin + index * layout.rowEstimate - 12),
        );
      },
    }),
    [items.length, layout.rowEstimate, scrollMargin, virtualizer],
  );

  const virtualItems = virtualizer.getVirtualItems();
  // The rows on screen; `virtualItems` also holds those drawn ahead.
  const visStart = virtualizer.range?.startIndex ?? 0;
  const visEnd = virtualizer.range ? virtualizer.range.endIndex + 1 : 0;
  useEffect(() => {
    onVisibleRangeChange?.([visStart, visEnd]);
  }, [onVisibleRangeChange, visEnd, visStart]);

  const timed = useMemo(() => hasDurations(items), [items]);
  const rowAt = useCallback((index: number) => (items[index] ? [items[index]] : []), [items]);
  useGalleryVisiblePrefetch(scrollElement, rowAt, items.length, virtualizer);
  const { visible: backToTopVisible, scrollToTop } = useGalleryBackToTop(scrollElement);

  return (
    <>
      <div ref={listRef} className="gallery-virtual gallery-virtual--list">
        <div
          className="gallery-virtual__inner"
          style={{ height: `${virtualizer.getTotalSize()}px` }}
        >
          {virtualItems.map((virtualRow) => {
            const item = items[virtualRow.index];
            if (!item) return null;
            return (
              <div
                key={virtualRow.key}
                data-row-index={virtualRow.index}
                className="gallery-row gallery-row--list"
                style={{ top: `${virtualRow.start - scrollMargin}px` }}
              >
                <ListRowSlot
                  item={item}
                  onSelect={onSelect}
                  onOpenFocus={onOpenFocus}
                  onToggleSelect={toggleSelectedPath}
                  onExtendSelect={extendSelectionTo}
                  captionPreview={captionPreview}
                  timed={timed}
                />
              </div>
            );
          })}
        </div>
      </div>
      <GalleryBackToTop visible={backToTopVisible} onClick={scrollToTop} />
    </>
  );
}

function ListRowSlot({
  item,
  onSelect,
  onOpenFocus,
  onToggleSelect,
  onExtendSelect,
  captionPreview,
  timed,
}: {
  item: GalleryItem;
  onSelect: (path: string) => void;
  onOpenFocus?: (path: string) => void;
  onToggleSelect: (path: string) => void;
  onExtendSelect: (path: string) => void;
  captionPreview: boolean;
  timed: boolean;
}) {
  const path = item.file.path;
  const selectionMode = useSelectionMode();
  const selected = useIsPathSelected(path);
  const inspected = useIsPathInspected(path);

  return (
    <GalleryListRow
      inspected={inspected}
      item={item}
      onSelect={onSelect}
      onOpenFocus={onOpenFocus}
      selectionMode={selectionMode}
      selected={selected}
      onToggleSelect={onToggleSelect}
      onExtendSelect={onExtendSelect}
      captionPreview={captionPreview}
      timed={timed}
    />
  );
}
