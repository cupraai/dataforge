import { describe, expect, it } from "vite-plus/test";
import { HOME_PATH, mediaItem } from "@/test/fixtures";
import { packColumnMasonry, visibleMasonryCards } from "./packColumnMasonry";
import { packJustifiedGrid, visibleJustifiedRows } from "./packJustifiedGrid";
import { largeCardHeight } from "./cardGeometry";

function makeItems(count: number) {
  return Array.from({ length: count }, (_, index) => {
    const portrait = index % 3 === 1;
    const square = index % 3 === 2;
    return mediaItem(`photo_${index}.jpg`, HOME_PATH, {
      file: {
        width: portrait ? 900 : square ? 1200 : 1600,
        height: portrait ? 1600 : square ? 1200 : 900,
      },
      caption: {
        description: index % 5 === 0 ? null : `Caption for photo ${index} with mountain light.`,
        has_description: index % 5 !== 0,
      },
    });
  });
}

describe("packJustifiedGrid", () => {
  it("returns an empty layout when there are no items or zero width", () => {
    expect(packJustifiedGrid([], 1000, 268)).toEqual({ rows: [], positions: [], totalHeight: 0 });
    expect(packJustifiedGrid(makeItems(3), 0, 268)).toEqual({
      rows: [],
      positions: [],
      totalHeight: 0,
    });
  });

  it("justifies full rows to the container width with equal row heights and leaves the last row natural", () => {
    const items = makeItems(8);
    const width = 900;
    const gap = 6;
    const layout = packJustifiedGrid(items, width, 268, gap);

    expect(layout.rows.length).toBeGreaterThanOrEqual(2);
    expect(layout.positions).toHaveLength(items.length);

    // Every full row fills the container width cleanly, and all cells in a row share y and height.
    for (const row of layout.rows.slice(0, -1)) {
      const rightEdge = row.cells.at(-1)!.x + row.cells.at(-1)!.width;
      expect(rightEdge).toBeCloseTo(width, 1);
      for (const cell of row.cells) {
        expect(cell.y).toBeCloseTo(row.top);
        expect(cell.height).toBeCloseTo(row.height);
      }
    }
  });

  it("binary-searches only rows intersecting the viewport window", () => {
    const layout = packJustifiedGrid(makeItems(400), 1000, 268, 6);
    const visible = visibleJustifiedRows(layout, { start: 2000, end: 2600 });

    expect(visible.length).toBeGreaterThan(0);
    expect(visible.length).toBeLessThan(layout.rows.length);
    for (const row of visible) {
      expect(row.top + row.height).toBeGreaterThan(2000);
      expect(row.top).toBeLessThan(2600);
    }
  });

  it("packs and queries 5,000 items cleanly for both justified grid and column masonry", () => {
    const items = makeItems(5000);

    const gridStart = performance.now();
    const grid = packJustifiedGrid(items, 1200, 268, 6);
    const gridVisible = visibleJustifiedRows(grid, { start: 8000, end: 9000 });
    const gridElapsed = performance.now() - gridStart;

    expect(grid.positions).toHaveLength(5000);
    expect(gridVisible.length).toBeGreaterThan(0);
    expect(gridElapsed).toBeLessThan(500);

    const masonryStart = performance.now();
    const masonry = packColumnMasonry(items, {
      columnCount: 4,
      gap: 22,
      heightOf: (item) => largeCardHeight(item, 280, 4),
    });
    const masonryVisible = visibleMasonryCards(masonry, { start: 12000, end: 13200 });
    const masonryElapsed = performance.now() - masonryStart;

    expect(masonry.cards).toHaveLength(5000);
    expect(masonryVisible.length).toBeGreaterThan(0);
    expect(masonryVisible.length).toBeLessThan(80);
    expect(masonryElapsed).toBeLessThan(500);
  });
});
