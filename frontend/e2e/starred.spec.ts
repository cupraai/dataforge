import path from "node:path";
import { expect, test } from "@playwright/test";
import { WORKSPACE, clearWorkspaceFilters, openWorkspace, settleAnimations } from "./workspace";

const PHOTO = path.join(WORKSPACE, "photo.png");
const CLIP = path.join(WORKSPACE, "clip.mp4");

// Stars and filters are saved on the backend every spec shares, so each test leaves none behind.
test.afterEach(async ({ request }) => {
  const unstar = [PHOTO, CLIP].map((path) => ({ path, starred_at: null }));
  const response = await request.post("/api/stars", { data: { stars: unstar } });
  expect(response.ok()).toBe(true);
  await clearWorkspaceFilters(request);
});

test("a card's Star action stars the file, and the filter and the Starred gallery find it", async ({
  page,
}, testInfo) => {
  await openWorkspace(page);
  const card = page.getByRole("button", { name: "View photo.png", exact: true });
  await expect(card).toBeVisible();
  const toolbarTop = async () => (await page.locator(".toolbar").boundingBox())!.y;
  const folderToolbarTop = await toolbarTop();

  // Star is on the actions bar by default, and a starred file wears a badge with no hover.
  const bar = page.getByRole("toolbar", { name: "Actions for photo.png" });
  const badge = card.locator(".card__badge--starred");
  await expect(badge).toHaveCount(0);
  await card.hover();
  await bar.getByRole("button", { name: "Star", exact: true }).click();
  await expect(bar.getByRole("button", { name: "Unstar", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.mouse.move(0, 0);
  await expect(badge).toBeVisible();
  await settleAnimations(page);
  await page.screenshot({ path: testInfo.outputPath("starred-card.png") });

  await page.getByRole("button", { name: "Filter media" }).click();
  const files = page.getByRole("menu", { name: "Filters" }).getByRole("group", { name: "Files" });
  await files.getByRole("menuitemradio", { name: /^Starred files/ }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "View clip.mp4", exact: true })).toHaveCount(0);
  await expect(card).toBeVisible();
  await page.getByRole("button", { name: /^Remove file filter:/ }).click();

  await page.getByRole("button", { name: "Starred", exact: true }).click();
  await expect(page).toHaveURL(/\/starred$/);
  await expect(page.getByRole("button", { name: "View photo.png", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "View clip.mp4", exact: true })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Folder path" })).toHaveCount(0);
  // The Starred title holds the breadcrumb row's height, and newest-starred is its resting order.
  expect(await toolbarTop()).toBe(folderToolbarTop);
  await expect(page.getByRole("button", { name: "Sort media" })).not.toHaveClass(/--sorted/);
  await settleAnimations(page);
  await page.screenshot({ path: testInfo.outputPath("starred-gallery.png") });
});

test("Show in folder opens a starred file where it lives", async ({ page, request }) => {
  const response = await request.post("/api/stars", {
    data: { stars: [{ path: CLIP, starred_at: new Date().toISOString() }] },
  });
  expect(response.ok()).toBe(true);
  await page.goto("/starred");

  await page.getByRole("button", { name: "View clip.mp4", exact: true }).click();
  const viewer = page.getByRole("complementary", { name: "Viewing clip.mp4" });
  await viewer.getByRole("button", { name: "Show clip.mp4 in its folder" }).click();

  await expect(page).not.toHaveURL(/\/starred$/);
  await expect(page.getByRole("navigation", { name: "Folder path" })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Viewing clip.mp4" })).toBeVisible();
});
