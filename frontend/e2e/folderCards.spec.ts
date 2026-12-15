import { copyFile, mkdir, mkdtemp, utimes } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { settleAnimations, WORKSPACE } from "./workspace";

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

// Each layout as fractions of the tile, ignoring the 1px gaps between cells.
const LAYOUTS: Record<string, [number, number, number, number][]> = {
  one: [[0, 0, 1, 1]],
  two: [
    [0, 0, 0.5, 1],
    [0.5, 0, 0.5, 1],
  ],
  three: [
    [0, 0, 0.5, 1],
    [0.5, 0, 0.5, 0.5],
    [0.5, 0.5, 0.5, 0.5],
  ],
  many: [
    [0, 0, 0.5, 0.5],
    [0.5, 0, 0.5, 0.5],
    [0, 0.5, 0.5, 0.5],
    [0.5, 0.5, 0.5, 0.5],
  ],
};

test("folder card covers fill their tile in every layout", async ({ page }) => {
  await mkdir(WORKSPACE, { recursive: true });
  const root = await mkdtemp(path.join(WORKSPACE, "folder-cards-"));
  const sizes: [string, number][] = [
    ["empty", 0],
    ["one", 1],
    ["two", 2],
    ["three", 3],
    ["many", 6],
  ];
  for (const [name, count] of sizes) {
    await mkdir(path.join(root, name));
    for (let index = 0; index < count; index += 1) {
      const target = path.join(root, name, `item-${index}.png`);
      await copyFile(path.join(WORKSPACE, "photo.png"), target);
      const when = new Date(2024, 0, 1 + index);
      await utimes(target, when, when);
    }
  }

  await page.goto(`/?path=${encodeURIComponent(root)}`);
  const card = (name: string) => page.getByRole("button", { name: new RegExp(`^${name}\\b`) });
  await expect(card("many").locator(".folder-card__cover-cell")).toHaveCount(4);
  await settleAnimations(page);

  await expect(card("empty").locator(".folder-card__icon").first()).toBeVisible();
  for (const [name, layout] of Object.entries(LAYOUTS)) {
    const tile = (await card(name).locator(".folder-card__tile").boundingBox()) as Box;
    const cells = await card(name)
      .locator(".folder-card__cover-cell")
      .evaluateAll((nodes) =>
        nodes.map((node) => {
          const rect = node.getBoundingClientRect();
          return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
        }),
      );
    expect(cells).toHaveLength(layout.length);
    cells.forEach((cell, index) => {
      const [x, y, width, height] = layout[index];
      expect(Math.abs(cell.x - (tile.x + x * tile.width))).toBeLessThanOrEqual(1);
      expect(Math.abs(cell.y - (tile.y + y * tile.height))).toBeLessThanOrEqual(1);
      expect(Math.abs(cell.width - width * tile.width)).toBeLessThanOrEqual(1);
      expect(Math.abs(cell.height - height * tile.height)).toBeLessThanOrEqual(1);
    });
  }

  const heights = await page
    .locator(".folder-card")
    .evaluateAll((cards) => cards.map((node) => node.getBoundingClientRect().height));
  expect(new Set(heights).size).toBe(1);
});
