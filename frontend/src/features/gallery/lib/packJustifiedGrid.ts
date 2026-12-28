import { mediaAspectRatio } from "@/features/gallery/lib/cardGeometry";
import { JUSTIFIED_GAP_PX } from "@/entities/folder/layout";
import type { GalleryItem } from "@/shared/types";

const GRID_MIN_ASPECT = 0.55;
const GRID_MAX_ASPECT = 2.6;
const AUDIO_GRID_ASPECT = 1.5;

export interface JustifiedCell<T> {
  item: T;
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface JustifiedRow<T> {
  top: number;
  height: number;
  cells: JustifiedCell<T>[];
}

export interface JustifiedGridLayout<T> {
  rows: JustifiedRow<T>[];
  positions: JustifiedCell<T>[];
  totalHeight: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function itemGridAspect(item: GalleryItem): number {
  if (item.file.media_type === "audio") return AUDIO_GRID_ASPECT;
  return clamp(mediaAspectRatio(item.file), GRID_MIN_ASPECT, GRID_MAX_ASPECT);
}

/**
 * Justified equal-height rows for Pictures-only view: fits full rows edge-to-edge while preserving
 * each file's aspect ratio. The final incomplete row keeps the target height instead of stretching.
 */
export function packJustifiedGrid(
  items: readonly GalleryItem[],
  containerWidth: number,
  pictureSize: number,
  gap = JUSTIFIED_GAP_PX,
): JustifiedGridLayout<GalleryItem> {
  if (items.length === 0 || containerWidth <= 0) {
    return { rows: [], positions: [], totalHeight: 0 };
  }

  const target = Math.max(90, pictureSize * 0.62);
  const rows: JustifiedRow<GalleryItem>[] = [];
  const positions: JustifiedCell<GalleryItem>[] = Array(items.length);
  let y = 0;
  let pending: { item: GalleryItem; index: number; ar: number }[] = [];
  let arSum = 0;

  const flush = (fit: boolean) => {
    if (pending.length === 0) return;
    const rawHeight = fit
      ? Math.min(target * 1.35, (containerWidth - gap * (pending.length - 1)) / arSum)
      : target;
    const height = Math.max(60, rawHeight);
    let x = 0;
    const cells: JustifiedCell<GalleryItem>[] = [];
    for (const entry of pending) {
      const width = entry.ar * height;
      const cell: JustifiedCell<GalleryItem> = {
        item: entry.item,
        index: entry.index,
        x,
        y,
        width,
        height,
      };
      cells.push(cell);
      positions[entry.index] = cell;
      x += width + gap;
    }
    rows.push({ top: y, height, cells });
    y += height + gap;
    pending = [];
    arSum = 0;
  };

  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const ar = itemGridAspect(item);
    pending.push({ item, index, ar });
    arSum += ar;
    if (arSum * target + gap * (pending.length - 1) >= containerWidth) {
      flush(true);
    }
  }
  flush(false);

  return {
    rows,
    positions,
    totalHeight: y > 0 ? y - gap : 0,
  };
}

export function visibleJustifiedRows<T>(
  layout: JustifiedGridLayout<T>,
  view: { start: number; end: number },
): JustifiedRow<T>[] {
  const { rows } = layout;
  if (rows.length === 0) return [];

  let low = 0;
  let high = rows.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    const row = rows[middle];
    if (row.top + row.height > view.start) high = middle;
    else low = middle + 1;
  }

  const visible: JustifiedRow<T>[] = [];
  for (let i = low; i < rows.length; i += 1) {
    const row = rows[i];
    if (row.top >= view.end) break;
    visible.push(row);
  }
  return visible;
}
