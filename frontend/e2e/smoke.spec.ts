import fs from "node:fs";
import { copyFile, mkdtemp, readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { runDirectory } from "./runDirectory";

/** Built by scripts/e2e_backend.py inside this run's own folder. */
const WORKSPACE = path.join(runDirectory(), "workspace");

// Answered by the stand-in model in scripts/e2e_backend.py.
const CAPTION =
  "A red hatchback is parked on a gravel driveway beside a low stone wall, with a row of " +
  "birch trees standing behind it and a wooden gate left open at the far end. Late " +
  "afternoon light rakes across the gravel and throws long shadows toward the camera, and " +
  "a bicycle leans against the wall on the left.";

// The workspace's .sysprompt, which the test's folder inherits.
const SYSPROMPT = "Describe the scene plainly, in one paragraph.";

interface ContentPart {
  type: string;
  text?: string;
  image_url?: { url: string };
}

interface ModelRequest {
  messages: { role: string; content: string | ContentPart[] }[];
}

/** Every request the stand-in model answered this run, a retried attempt's included. */
function readModelRequests(): ModelRequest[] {
  const log = path.join(WORKSPACE, "model-requests.json");
  return fs.existsSync(log) ? (JSON.parse(fs.readFileSync(log, "utf-8")) as ModelRequest[]) : [];
}

function imageParts(request: ModelRequest): ContentPart[] {
  const user = request.messages.find((message) => message.role === "user");
  const content = Array.isArray(user?.content) ? user.content : [];
  return content.filter((part) => part.type === "image_url");
}

function systemText(request: ModelRequest): string {
  const system = request.messages.find((message) => message.role === "system");
  return typeof system?.content === "string" ? system.content : "";
}

/** A clean finish leaves no activity strip, so the outcome is read from the jobs drawer. */
async function expectJobCompleted(page: Page, folder: string, timeout: number) {
  await page.getByRole("button", { name: /^Open automation jobs/ }).click();
  const drawer = page.getByRole("dialog", { name: "Automation jobs" });
  const card = drawer.getByRole("article", {
    name: `Auto-caption job for ${path.basename(folder)}`,
    exact: true,
  });
  await expect(card).toContainText("Completed", { timeout });
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
}

test("opens a folder, auto-captions it with the vision model and keeps the result", async ({
  page,
}) => {
  // A fresh folder per attempt, so a retry starts uncaptioned.
  const folder = await mkdtemp(path.join(WORKSPACE, "smoke-"));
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
  await expectJobCompleted(page, folder, 90_000);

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

  // A fresh load reads the captions from their sidecars and the job from the test database.
  await page.reload();
  await expect(page.locator(".card__description")).toHaveText([CAPTION, CAPTION]);
  await expectJobCompleted(page, folder, 10_000);
});
