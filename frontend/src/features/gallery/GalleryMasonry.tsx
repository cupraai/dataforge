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
import { galleryLayoutFor } from "@/entities/folder/layout";
import {
  galleryColumnWidth,
  largeCardBox,
  largeCardHeight,
} from "@/features/gallery/lib/cardGeometry";
import type { GalleryScrollHandle } from "@/features/gallery/lib/galleryScrollHandle";
import {
  packColumnMasonry,
  visibleMasonryCards,
  type PackedMasonryCard,
  type PackedMasonryLayout,
} from "@/features/gallery/lib/packColumnMasonry";
import { useGalleryItemPrefetch } from "@/features/gallery/lib/visiblePrefetch";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import type { CardBadgeMode, GalleryCardAction, GalleryItem } from "@/shared/types";
import { GalleryBackToTop } from "./GalleryBackToTop";
import { GalleryCard } from "./GalleryCard";

interface GalleryMasonryProps {
  items: GalleryItem[];
  onSelect: (path: string) => void;
  onOpenFocus?: (path: string) => void;
  /** 0 hides the caption and its status line. */
  captionLines: number;
  showMegapixels: boolean;
  showAspectRatio: boolean;
  badges: CardBadgeMode;
  cardActions: readonly GalleryCardAction[];
  pictureSize?: number;
  scrollHandleRef?: Ref<GalleryScrollHandle>;
  onVisibleRangeChange?: (range: readonly [number, number]) => void;
  onCardAction?: (action: GalleryCardAction, item: GalleryItem) => void;
  onCopyCaptionFailed?: () => void;
}

const UNMEASURED: PackedMasonryLayout<GalleryItem> = {
  cards: [],
  lanes: [],
  columnCount: 1,
  totalHeight: 0,
};

export function GalleryMasonry({
  items,
  onSelect,
  onOpenFocus,
  captionLines,
  showMegapixels,
  showAspectRatio,
  badges,
  cardActions,
  pictureSize = PICTURE_SIZE_DEFAULT,
  scrollHandleRef,
  onVisibleRangeChange,
  onCardAction,
  onCopyCaptionFailed,
}: GalleryMasonryProps) {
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
  const layout = galleryLayoutFor("large");
  const { columnCount, width } = useGalleryColumns(listRef, "large", pictureSize);
  const { scrollElement, scrollMargin } = useGalleryScrollMargin(listRef, [
    items.length,
    columnCount,
    width,
    pictureSize,
  ]);
  const { visible: backToTopVisible, scrollToTop } = useGalleryBackToTop(scrollElement);
  const { viewport, scrollTo } = useScrollViewport(scrollElement);

  const columnWidth = galleryColumnWidth(width, columnCount, layout.gap);

  // Width arrives from a layout effect; a guessed width gives scroll restore a stale layout.
  const packed = useMemo(
    () =>
      columnWidth > 0
        ? packColumnMasonry(items, {
            columnCount,
            gap: layout.gapY,
            heightOf: (item) => largeCardHeight(item, columnWidth, captionLines),
          })
        : UNMEASURED,
    [captionLines, columnCount, columnWidth, items, layout.gapY],
  );

  const indexByPath = useMemo(
    () => new Map(items.map((item, index) => [item.file.path, index])),
    [items],
  );
  useInspectedCardAnchor(
    scrollElement,
    inspectedPath,
    `${columnCount}:${width}:${pictureSize}`,
    (path) => {
      const card = packed.cards[indexByPath.get(path) ?? -1];
      return card ? scrollMargin + card.top : null;
    },
    scrollTo,
  );

  useImperativeHandle(
    scrollHandleRef,
    () => ({
      scrollToIndex(index: number) {
        const card = packed.cards[index];
        if (!card) return;
        scrollTo(index === 0 ? 0 : Math.max(0, scrollMargin + card.top - 12));
      },
    }),
    [packed.cards, scrollMargin, scrollTo],
  );

  const overscanPx = layout.overscan * layout.rowEstimate;
  const viewHeight = viewport.height > 0 ? viewport.height : overscanPx;
  const viewTop = viewport.scrollTop - scrollMargin;
  const visibleCards = visibleMasonryCards(packed, {
    start: viewTop - overscanPx,
    end: viewTop + viewHeight + overscanPx,
  });

  const prefetchNeighbors = useMemo(
    () => ({ before: columnCount, after: columnCount * 3 }),
    [columnCount],
  );
  const prefetchRange =
    visibleCards.length === 0
      ? null
      : { min: visibleCards[0].index, max: visibleCards[visibleCards.length - 1].index };
  // Give only genuinely on-screen cards "visible" priority; overscan cards load as "prefetch".
  let visibleRange = prefetchRange;
  if (visibleCards.length > 0 && viewport.height > 0) {
    const viewEnd = viewTop + viewHeight;
    let visMin: number | undefined;
    let visMax: number | undefined;
    for (const card of visibleCards) {
      if (card.top + card.height > viewTop && card.top < viewEnd) {
        if (visMin === undefined) visMin = card.index;
        visMax = card.index;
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

  useGalleryItemPrefetch(scrollElement, items, prefetchRange, prefetchNeighbors, visibleRange);

  return (
    <>
      <div ref={listRef} className="gallery-virtual gallery-virtual--large">
        <div className="gallery-virtual__inner" style={{ height: `${packed.totalHeight}px` }}>
          {visibleCards.map((card) => (
            <MasonryCard
              key={card.item.file.path}
              card={card}
              columnWidth={columnWidth}
              captionLines={captionLines}
              showMegapixels={showMegapixels}
              showAspectRatio={showAspectRatio}
              badges={badges}
              gap={layout.gap}
              onSelect={onSelect}
              onOpenFocus={onOpenFocus}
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

interface MasonryCardProps {
  card: PackedMasonryCard<GalleryItem>;
  columnWidth: number;
  captionLines: number;
  showMegapixels: boolean;
  showAspectRatio: boolean;
  badges: CardBadgeMode;
  gap: number;
  onSelect: (path: string) => void;
  onOpenFocus?: (path: string) => void;
  onToggleSelect: (path: string) => void;
  onExtendSelect: (path: string) => void;
  cardActions: readonly GalleryCardAction[];
  onCopyCaptionFailed?: () => void;
  onAction?: (action: GalleryCardAction, item: GalleryItem) => void;
}

function MasonryCard({
  card,
  columnWidth,
  captionLines,
  showMegapixels,
  showAspectRatio,
  badges,
  gap,
  onSelect,
  onOpenFocus,
  onToggleSelect,
  onExtendSelect,
  cardActions,
  onCopyCaptionFailed,
  onAction,
}: MasonryCardProps) {
  const path = card.item.file.path;
  const selectionMode = useSelectionMode();
  const selected = useIsPathSelected(path);
  const inspected = useIsPathInspected(path);
  const box = largeCardBox(card.item, columnWidth, captionLines);

  return (
    <div
      className="gallery-masonry-item"
      data-lane={String(card.lane)}
      style={
        {
          top: `${card.top}px`,
          left: `${card.lane * (columnWidth + gap)}px`,
          width: `${columnWidth}px`,
          height: `${card.height}px`,
          "--card-media-h": `${box.media}px`,
          "--card-body-h": `${box.body}px`,
        } as CSSProperties
      }
    >
      <GalleryCard
        item={card.item}
        onSelect={onSelect}
        onOpenFocus={onOpenFocus}
        displayMode="large"
        captionLines={box.captionLines}
        showMegapixels={showMegapixels}
        showAspectRatio={showAspectRatio}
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
