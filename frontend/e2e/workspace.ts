import fs from "node:fs";
import path from "node:path";
import { expect, type APIRequestContext, type Page } from "@playwright/test";
import type { FolderResponse } from "../src/shared/types";
import { runDirectory } from "./runDirectory";

/** Built by scripts/e2e_backend.py inside this run's own folder. */
export const WORKSPACE = path.join(runDirectory(), "workspace");

/**
 * Runs every entrance and fade to its end, so a measurement reads the resting layout: a folder's
 * cards rise in after it loads and dialogs scale in. Loops such as spinners keep running.
 */
export async function settleAnimations(page: Page) {
  await page.evaluate(() => {
    for (const animation of document.getAnimations()) {
      if (animation.effect?.getComputedTiming().endTime !== Infinity) animation.finish();
    }
  });
}

/**
 * Filters are saved per folder on the backend every spec shares: a spec that picks one clears
 * them afterwards, or later specs open a workspace that hides its media.
 */
export async function clearWorkspaceFilters(request: APIRequestContext) {
  const response = await request.put("/api/preferences/gallery-display", {
    data: {
      caption_filter: "all",
      media_type_filter: "all",
      file_filter: "all",
      ranges: {},
      folder_path: WORKSPACE,
    },
  });
  expect(response.ok()).toBe(true);
}

/** Opens the workspace trimmed to one image and one video, with no subfolders. */
export async function openWorkspace(page: Page) {
  await page.route("**/api/folders/contents?**", async (route) => {
    const response = await route.fetch();
    const folder = (await response.json()) as FolderResponse;
    const items = folder.items.filter(
      (item) => item.name === "photo.png" || item.name === "clip.mp4",
    );
    await route.fulfill({
      json: { ...folder, items, item_count: items.length, subfolders: [], subfolder_count: 0 },
    });
  });
  await page.goto(`/?path=${encodeURIComponent(WORKSPACE)}`);
}

export interface ModelRequest {
  model: string;
  messages: { role: string; content: string | ContentPart[] }[];
}

export interface ContentPart {
  type: string;
  text?: string;
  image_url?: { url: string };
}

/**
 * Every request the stand-in model answered this run, in order. Earlier specs' requests are in it
 * too, so a spec counts them first and reads only what follows.
 */
export function readModelRequests(): ModelRequest[] {
  const log = path.join(WORKSPACE, "model-requests.json");
  return fs.existsSync(log) ? JSON.parse(fs.readFileSync(log, "utf-8")) : [];
}

export function imageParts(request: ModelRequest): ContentPart[] {
  const user = request.messages.find((message) => message.role === "user");
  const content = Array.isArray(user?.content) ? user.content : [];
  return content.filter((part) => part.type === "image_url");
}

export function systemText(request: ModelRequest): string {
  const system = request.messages.find((message) => message.role === "system");
  return typeof system?.content === "string" ? system.content : "";
}

/** A clean finish leaves no activity strip, so the outcome is read from the jobs drawer. */
/** Scoped to the test's folder: an earlier test's job of the same type may still be listed. */
export async function expectJobCompleted(
  page: Page,
  jobLabel: string,
  folder: string,
  timeout: number,
) {
  await page.getByRole("button", { name: /^Open automation jobs/ }).click();
  const drawer = page.getByRole("dialog", { name: "Automation jobs" });
  const card = drawer
    .getByRole("article", { name: `${jobLabel} job for ${path.basename(folder)}`, exact: true })
    .first();
  await expect(card).toContainText("Completed", { timeout });
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
}
