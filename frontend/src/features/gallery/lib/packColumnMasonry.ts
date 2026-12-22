export interface PackedMasonryCard<T> {
  item: T;
  index: number;
  lane: number;
  top: number;
  height: number;
}

export interface PackedMasonryLayout<T> {
  cards: PackedMasonryCard<T>[];
  lanes: PackedMasonryCard<T>[][];
  columnCount: number;
  totalHeight: number;
}

/**
 * Shortest-column masonry: each item goes into the leftmost shortest lane so tall portraits do not
 * open large voids in neighboring columns. Each lane is kept in ascending `top` order for binary
 * search visibility queries.
 */
export function packColumnMasonry<T>(
  items: readonly T[],
  options: {
    columnCount: number;
    gap: number;
    heightOf: (item: T, index: number) => number;
  },
): PackedMasonryLayout<T> {
  const columnCount = Math.max(1, options.columnCount);
  const lanes: PackedMasonryCard<T>[][] = Array.from({ length: columnCount }, () => []);
  if (items.length === 0) return { cards: [], lanes, columnCount, totalHeight: 0 };

  const columnHeights = Array.from({ length: columnCount }, () => 0);
  const cards = items.map((item, index) => {
    let lane = 0;
    for (let candidate = 1; candidate < columnCount; candidate += 1) {
      if (columnHeights[candidate] < columnHeights[lane] - 0.5) {
        lane = candidate;
      }
    }
    const height = Math.max(0, options.heightOf(item, index));
    const top = columnHeights[lane];
    columnHeights[lane] = top + height + options.gap;
    const card: PackedMasonryCard<T> = { item, index, lane, top, height };
    lanes[lane].push(card);
    return card;
  });

  const totalHeight = Math.max(
    0,
    ...columnHeights.map((height) => (height > 0 ? height - options.gap : 0)),
  );

  return { cards, lanes, columnCount, totalHeight };
}

function firstBelowInLane<T>(laneCards: readonly PackedMasonryCard<T>[], start: number): number {
  let low = 0;
  let high = laneCards.length;

  while (low < high) {
    const middle = (low + high) >> 1;
    const card = laneCards[middle];
    if (card.top + card.height > start) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }

  return low;
}

export function visibleMasonryCards<T>(
  layout: PackedMasonryLayout<T>,
  view: { start: number; end: number },
): PackedMasonryCard<T>[] {
  const visible: PackedMasonryCard<T>[] = [];

  for (const laneCards of layout.lanes) {
    const first = firstBelowInLane(laneCards, view.start);
    for (let slot = first; slot < laneCards.length; slot += 1) {
      const card = laneCards[slot];
      if (card.top >= view.end) break;
      visible.push(card);
    }
  }

  return visible.sort((left, right) => left.index - right.index);
}
