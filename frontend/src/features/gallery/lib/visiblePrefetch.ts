import { useEffect, useMemo, useRef } from "react";
import type { Virtualizer } from "@tanstack/react-virtual";
import { useThumbnailRuntime } from "@/entities/asset/thumbnails/thumbnailContext";
import {
  galleryItemThumbnailFallbackUrl,
  galleryItemThumbnailPreviewUrl,
} from "@/entities/asset/model/thumbnail";
import { useThumbnailEpoch } from "@/entities/asset/thumbnails/thumbnailEpoch";
import type { ThumbnailDemand } from "@/entities/asset/thumbnails/thumbnailStore";
import type { GalleryItem } from "@/shared/types";

export type RowAt = (index: number) => readonly GalleryItem[];
type Neighbors = { before?: number; after?: number };
export interface IndexRange {
  min: number;
  max: number;
}

export function collectGalleryPreviewTargets(
  rowAt: RowAt,
  rowCount: number,
  virtualItems: { index: number }[],
  neighbors: Neighbors = {},
  epoch = 0,
  visibleRange?: IndexRange | null,
): ThumbnailDemand[] {
  if (!virtualItems.length) return [];
  const min = virtualItems[0].index;
  const max = virtualItems[virtualItems.length - 1].index;
  const visMin = visibleRange ? visibleRange.min : min;
  const visMax = visibleRange ? visibleRange.max : max;
  const start = Math.max(0, min - (neighbors.before ?? 1));
  const end = Math.min(rowCount - 1, max + (neighbors.after ?? 3));
  const targets: ThumbnailDemand[] = [];
  for (let index = start; index <= end; index += 1) {
    for (const item of rowAt(index)) {
      targets.push({
        url: galleryItemThumbnailPreviewUrl(item.file, epoch),
        fallbackUrl: galleryItemThumbnailFallbackUrl(item.file),
        priority: index >= visMin && index <= visMax ? "visible" : "prefetch",
      });
    }
  }
  return targets;
}

function usePrefetchTargets(
  scrollElement: HTMLElement | null,
  targets: readonly ThumbnailDemand[],
) {
  const { store } = useThumbnailRuntime();
  const consumer = useRef({});
  useEffect(() => {
    store.setDemand(consumer.current, targets);
  }, [store, targets]);
  useEffect(() => {
    const owner = consumer.current;
    return () => store.setDemand(owner, []);
  }, [store]);
  useEffect(() => {
    if (!scrollElement) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => {
      store.setScrolling(true);
      clearTimeout(timer);
      timer = setTimeout(() => store.setScrolling(false), 150);
    };
    // Capturing: the gallery counts as scrolling before the rows a scroll reveals ask for theirs.
    scrollElement.addEventListener("scroll", onScroll, { passive: true, capture: true });
    return () => {
      scrollElement.removeEventListener("scroll", onScroll, { capture: true });
      clearTimeout(timer);
      store.setScrolling(false);
    };
  }, [store, scrollElement]);
}

export function useGalleryItemPrefetch(
  scrollElement: HTMLElement | null,
  items: GalleryItem[],
  range: IndexRange | null,
  neighbors?: Neighbors,
  visibleRange?: IndexRange | null,
): void {
  const min = range?.min;
  const max = range?.max;
  const visMin = visibleRange?.min;
  const visMax = visibleRange?.max;
  const epoch = useThumbnailEpoch();
  const targets = useMemo(
    () =>
      collectGalleryPreviewTargets(
        (index) => (items[index] ? [items[index]] : []),
        items.length,
        min === undefined || max === undefined ? [] : [{ index: min }, { index: max }],
        neighbors,
        epoch,
        visMin === undefined || visMax === undefined ? undefined : { min: visMin, max: visMax },
      ),
    [items, min, max, neighbors, epoch, visMin, visMax],
  );
  usePrefetchTargets(scrollElement, targets);
}

export function useGalleryVisiblePrefetch(
  scrollElement: HTMLElement | null,
  rowAt: RowAt,
  rowCount: number,
  virtualizer: Virtualizer<HTMLElement, Element>,
  neighbors?: Neighbors,
): void {
  const virtualItems = virtualizer.getVirtualItems();
  const min = virtualItems[0]?.index;
  const max = virtualItems.at(-1)?.index;
  // Separate on-screen rows from virtualizer overscan so scrolling loads visible cards first.
  const viewHeight = virtualizer.scrollRect?.height ?? scrollElement?.clientHeight ?? 0;
  const viewStart = virtualizer.scrollOffset ?? scrollElement?.scrollTop ?? 0;
  let visMin = min;
  let visMax = max;
  if (virtualItems.length > 0 && viewHeight > 0) {
    const viewEnd = viewStart + viewHeight;
    let firstVisible: number | undefined;
    let lastVisible: number | undefined;
    for (const item of virtualItems) {
      if (typeof item.end === "number" && item.end > viewStart && item.start < viewEnd) {
        if (firstVisible === undefined) firstVisible = item.index;
        lastVisible = item.index;
      }
    }
    if (firstVisible !== undefined && lastVisible !== undefined) {
      visMin = firstVisible;
      visMax = lastVisible;
    }
  }
  const epoch = useThumbnailEpoch();
  const targets = useMemo(
    () =>
      collectGalleryPreviewTargets(
        rowAt,
        rowCount,
        min === undefined || max === undefined ? [] : [{ index: min }, { index: max }],
        neighbors,
        epoch,
        visMin === undefined || visMax === undefined ? undefined : { min: visMin, max: visMax },
      ),
    [rowAt, rowCount, min, max, neighbors, epoch, visMin, visMax],
  );
  usePrefetchTargets(scrollElement, targets);
}
