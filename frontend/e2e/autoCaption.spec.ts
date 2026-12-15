import { copyFile, mkdtemp, readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  WORKSPACE,
  expectJobCompleted,
  imageParts,
  readModelRequests,
  systemText,
} from "./workspace";

// Answered by the stand-in model in scripts/e2e_backend.py.
const CAPTION =
  "A red hatchback is parked on a gravel driveway beside a low stone wall, with a row of " +
  "birch trees standing behind it and a wooden gate left open at the far end. Late " +
  "afternoon light rakes across the gravel and throws long shadows toward the camera, and " +
  "a bicycle leans against the wall on the left.";

const SYSPROMPT = "Describe the scene plainly, in one paragraph.";

test("auto-captions a still and a clip, and shows both captions back", async ({ page }) => {
  // Other specs leave files in the workspace, which the job would caption too. The folder inherits
  // the workspace's .sysprompt.
  const folder = await mkdtemp(path.join(WORKSPACE, "auto-caption-"));
  for (const name of ["photo.png", "clip.mp4"]) {
    await copyFile(path.join(WORKSPACE, name), path.join(folder, name));
  }
  const requestCount = readModelRequests().length;
  // The folder rides the URL, so the run opens on the fixture with no browsing to drive.
  await page.goto(`/?path=${encodeURIComponent(folder)}`);

  await expect(page.getByText("photo.png")).toBeVisible();
  await expect(page.getByText("clip.mp4")).toBeVisible();

  await page.getByRole("button", { name: "Tools", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Auto-caption/ }).click();
  const dialog = page.getByRole("dialog", { name: "Auto-caption" });
  await dialog.getByRole("button", { name: "Start auto-caption" }).click();

  // Two real decodes and two model round trips; the poll that reports it is on its own clock.
  await expectJobCompleted(page, "Auto-caption", folder, 90_000);

  // Read back through the listing, retried, since it is re-read only after the job is done.
  await expect(page.locator(".card__description")).toHaveText([CAPTION, CAPTION]);

  // No trailing newline: auto-caption saves with trailing_newline=False.
  expect(await readFile(path.join(folder, "photo.txt"), "utf-8")).toBe(CAPTION);
  expect(await readFile(path.join(folder, "clip.txt"), "utf-8")).toBe(CAPTION);

  const requests = readModelRequests().slice(requestCount);
  expect(requests).toHaveLength(2);

  for (const request of requests) {
    expect(systemText(request)).toContain(SYSPROMPT);
    for (const part of imageParts(request)) {
      expect(part.image_url?.url).toMatch(/^data:image\/jpeg;base64,/);
    }
  }

  // The clip is sampled across its length; a still is sent as the one frame it has.
  const frameCounts = requests.map((request) => imageParts(request).length).sort((a, b) => a - b);
  expect(frameCounts[0]).toBe(1);
  expect(frameCounts[1]).toBeGreaterThan(1);
});
