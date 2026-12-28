import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  type CSSProperties,
  type Ref,
} from "react";
import {
  useIsPathSelected,
  useSelectionMode,
  useSelectionStore,
} from "@/entities/asset/selectionStore";
import { useInspectedPath, useIsPathInspected } from "@/entities/navigation/viewerStore";
import { PICTURE_SIZE_DEFAULT } from "@/features/gallery/hooks/usePictureSize";
import { useGalleryBackToTop } from "@/features/gallery/hooks/useGalleryBackToTop";
import { useGalleryColumns } from "@/features/gallery/hooks/useGalleryColumns";
import { useGalleryScrollMargin } from "@/features/gallery/hooks/useGalleryScrollMargin";
import { useInspectedCardAnchor } from "@/features/gallery/hooks/useInspectedCardAnchor";
import { useScrollViewport } from "@/features/gallery/hooks/useScrollViewport";
import type { GalleryScrollHandle } from "@/features/gallery/lib/galleryScrollHandle";
import { JUSTIFIED_GAP_PX } from "@/entities/folder/layout";
import {
  packJustifiedGrid,
  visibleJustifiedRows,
  type JustifiedCell,
} from "@/features/gallery/lib/packJustifiedGrid";
import { useGalleryItemPrefetch } from "@/features/gallery/lib/visiblePrefetch";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import type { CardBadgeMode, GalleryCardAction, GalleryItem } from "@/shared/types";
import { GalleryBackToTop } from "./GalleryBackToTop";
import { GalleryCard } from "./GalleryCard";

interface GalleryJustifiedGridProps {
  items: GalleryItem[];
  onSelect: (path: string) => void;
  onOpenFocus?: (path: string) => void;
  badges: CardBadgeMode;
  cardActions: readonly GalleryCardAction[];
  pictureSize?: number;
  scrollHandleRef?: Ref<GalleryScrollHandle>;
  onVisibleRangeChange?: (range: readonly [number, number]) => void;
  onCardAction?: (action: GalleryCardAction, item: GalleryItem) => void;
  onCopyCaptionFailed?: () => void;
}

const OVERSCAN_PX = 500;

/** Pictures-only view: justified equal-height rows separated by 6px gaps, zero text below tiles. */
export function GalleryJustifiedGrid({
  items,
  onSelect,
  onOpenFocus,
  badges,
  cardActions,
  pictureSize = PICTURE_SIZE_DEFAULT,
  scrollHandleRef,
  onVisibleRangeChange,
  onCardAction,
  onCopyCaptionFailed,
}: GalleryJustifiedGridProps) {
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
  const { width } = useGalleryColumns(listRef, "small", pictureSize);
  const { scrollElement, scrollMargin } = useGalleryScrollMargin(listRef, [
    items.length,
    width,
    pictureSize,
  ]);
  const { visible: backToTopVisible, scrollToTop } = useGalleryBackToTop(scrollElement);
  const { viewport, scrollTo } = useScrollViewport(scrollElement);

  const packed = useMemo(
    () => packJustifiedGrid(items, width, pictureSize, JUSTIFIED_GAP_PX),
    [items, pictureSize, width],
  );

  const indexByPath = useMemo(
    () => new Map(items.map((item, index) => [item.file.path, index])),
    [items],
  );
  useInspectedCardAnchor(
    scrollElement,
    inspectedPath,
    `${width}:${pictureSize}`,
    (path) => {
      const cell = packed.positions[indexByPath.get(path) ?? -1];
      return cell ? scrollMargin + cell.y : null;
    },
    scrollTo,
  );

  useImperativeHandle(
    scrollHandleRef,
    () => ({
      scrollToIndex(index: number) {
        const cell = packed.positions[index];
        if (!cell) return;
        scrollTo(index === 0 ? 0 : Math.max(0, scrollMargin + cell.y - 12));
      },
    }),
    [packed.positions, scrollMargin, scrollTo],
  );

  const viewHeight = viewport.height > 0 ? viewport.height : OVERSCAN_PX * 2;
  const viewTop = viewport.scrollTop - scrollMargin;
  const visibleRows = visibleJustifiedRows(packed, {
    start: viewTop - OVERSCAN_PX,
    end: viewTop + viewHeight + OVERSCAN_PX,
  });

  const visibleCells = visibleRows.flatMap((row) => row.cells);
  const prefetchRange =
    visibleCells.length === 0
      ? null
      : { min: visibleCells[0].index, max: visibleCells[visibleCells.length - 1].index };
  let visibleRange = prefetchRange;
  if (visibleCells.length > 0 && viewport.height > 0) {
    const viewEnd = viewTop + viewHeight;
    let visMin: number | undefined;
    let visMax: number | undefined;
    for (const cell of visibleCells) {
      if (cell.y + cell.height > viewTop && cell.y < viewEnd) {
        if (visMin === undefined) visMin = cell.index;
        visMax = cell.index;
      }
    }
    if (visMin !== undefined && visMax !== undefined) {
      visibleRange = { min: visMin, max: visMax };
    }
  }

  const visStart = visibleRange?.min ?? 0;
  const visEnd = visibleRange ? visibleRange.max + 1 : 0;
  useEffect(() => {
    onVisibleRangeChange?.([visStart, visEnd]);
  }, [onVisibleRangeChange, visEnd, visStart]);

  const prefetchNeighbors = useMemo(() => ({ before: 6, after: 18 }), []);
  useGalleryItemPrefetch(scrollElement, items, prefetchRange, prefetchNeighbors, visibleRange);

  return (
    <>
      <div ref={listRef} className="gallery-virtual gallery-virtual--small">
        <div className="gallery-virtual__inner" style={{ height: `${packed.totalHeight}px` }}>
          {visibleCells.map((cell) => (
            <JustifiedCard
              key={cell.item.file.path}
              cell={cell}
              onSelect={onSelect}
              onOpenFocus={onOpenFocus}
              badges={badges}
              onToggleSelect={toggleSelectedPath}
              onExtendSelect={extendSelectionTo}
              cardActions={cardActions}
              onCopyCaptionFailed={onCopyCaptionFailed}
              onAction={onCardAction}
            />
          ))}
        </div>
      </div>
      <GalleryBackToTop visible={backToTopVisible} onClick={scrollToTop} />
    </>
  );
}

interface JustifiedCardProps {
  cell: JustifiedCell<GalleryItem>;
  onSelect: (path: string) => void;
  onOpenFocus?: (path: string) => void;
  badges: CardBadgeMode;
  onToggleSelect: (path: string) => void;
  onExtendSelect: (path: string) => void;
  cardActions: readonly GalleryCardAction[];
  onCopyCaptionFailed?: () => void;
  onAction?: (action: GalleryCardAction, item: GalleryItem) => void;
}

function JustifiedCard({
  cell,
  onSelect,
  onOpenFocus,
  badges,
  onToggleSelect,
  onExtendSelect,
  cardActions,
  onCopyCaptionFailed,
  onAction,
}: JustifiedCardProps) {
  const path = cell.item.file.path;
  const selectionMode = useSelectionMode();
  const selected = useIsPathSelected(path);
  const inspected = useIsPathInspected(path);

  return (
    <div
      className="gallery-justified-item"
      style={
        {
          top: `${cell.y}px`,
          left: `${cell.x}px`,
          width: `${cell.width}px`,
          height: `${cell.height}px`,
          "--card-media-h": `${cell.height}px`,
        } as CSSProperties
      }
    >
      <GalleryCard
        item={cell.item}
        onSelect={onSelect}
        onOpenFocus={onOpenFocus}
        displayMode="small"
        captionLines={0}
        badges={badges}
        selectionMode={selectionMode}
        selected={selected}
        inspected={inspected}
        onToggleSelect={onToggleSelect}
        onExtendSelect={onExtendSelect}
        cardActions={cardActions}
        onCopyCaptionFailed={onCopyCaptionFailed}
        onAction={onAction}
      />
    </div>
  );
}
