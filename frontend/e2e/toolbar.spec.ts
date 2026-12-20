import { expect, test } from "@playwright/test";
import { clearWorkspaceFilters, openWorkspace, settleAnimations } from "./workspace";

test.afterEach(async ({ request }) => clearWorkspaceFilters(request));

test("toolbar counts rest on plain digits, with the rolling stack hidden", async ({ page }) => {
  await openWorkspace(page);
  const digits = page.locator(".toolbar .rolling-number__digit");
  await expect(digits.first()).toBeVisible();
  // Under browser zoom a stack left showing snaps its lines to the pixel grid one by one, so
  // some digits sat a pixel off their row; at rest each column shows its digit as text instead.
  await expect
    .poll(() =>
      digits.evaluateAll((columns) =>
        columns.every((column) => {
          const stack = getComputedStyle(column, "::before");
          const digit = getComputedStyle(column, "::after");
          return (
            stack.opacity === "0" &&
            digit.opacity === "1" &&
            digit.visibility === "visible" &&
            getComputedStyle(column).getPropertyValue("--rolling-digit").trim() ===
              column.style.getPropertyValue("--digit")
          );
        }),
      ),
    )
    .toBe(true);
});

test("search expands on focus, retains a query on blur, and collapses when cleared", async ({
  page,
}) => {
  await openWorkspace(page);
  const field = page.locator(".toolbar__search");
  const compact = (await field.boundingBox())!.width;
  await page.keyboard.press("Control+f");
  const search = page.getByRole("searchbox", {
    name: "Search files and folders by name or caption",
  });
  await expect(search).toBeFocused();
  await expect.poll(async () => (await field.boundingBox())!.width).toBeGreaterThan(compact * 3);
  await search.fill("photo");
  await page.getByRole("button", { name: "Tools", exact: true }).click();
  await expect(search).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+f");
  await page.getByRole("button", { name: "Clear search" }).click();
  await page.getByRole("button", { name: "Filter media" }).click();
  await expect.poll(async () => (await field.boundingBox())!.width).toBeLessThan(compact + 1);
});

test("a crowded toolbar keeps one row by showing the folder actions as icons", async ({
  page,
}, testInfo) => {
  // Narrow enough that the stats sit on their own row and the actions still crowd the rest.
  await page.setViewportSize({ width: 800, height: 800 });
  await openWorkspace(page);
  const toolbar = page.locator(".toolbar");
  const tools = page.getByRole("button", { name: "Tools", exact: true });
  // The chevron folds with the label too; this is the text.
  const label = tools.locator(".toolbar__collapsible-label", { hasText: "Tools" });
  // Relative to each other: a notice or banner above the toolbar may move both rows together.
  const rowOffset = () =>
    toolbar.evaluate((element) => {
      const top = (selector: string) =>
        Math.round(element.querySelector(selector)!.getBoundingClientRect().top);
      return top(".toolbar__controls") - top(".toolbar__actions");
    });

  await expect(label).toBeVisible();
  await expect(label).toHaveCSS("position", "static");
  expect(await rowOffset()).toBe(0);

  // A typed query widens the search field past what the labelled actions leave.
  const search = page.getByRole("searchbox", {
    name: "Search files and folders by name or caption",
  });
  await search.fill("photo and a longer query");
  await expect(toolbar).toHaveClass(/toolbar--compact/);
  await expect(label).toHaveCSS("position", "absolute");
  await expect.poll(rowOffset).toBe(0);
  await expect(tools).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("toolbar-compact.png") });

  await page.getByRole("button", { name: "Clear search" }).click();
  await page.getByRole("button", { name: "Filter media" }).click();
  await page.keyboard.press("Escape");
  await expect(toolbar).not.toHaveClass(/toolbar--compact/);
  await expect(label).toHaveCSS("position", "static");
});

test("a narrowing toolbar switches to icons once, without flickering at the threshold", async ({
  page,
}) => {
  // Below the stats breakpoint (1200px) the stats keep their own row, so the row only narrows.
  await page.setViewportSize({ width: 1190, height: 800 });
  await openWorkspace(page);
  await page
    .getByRole("searchbox", { name: "Search files and folders by name or caption" })
    .fill("photo and a longer query");
  const toolbar = page.locator(".toolbar");
  await expect(toolbar).not.toHaveClass(/toolbar--compact/);
  await toolbar.evaluate((element) => {
    let compact = false;
    const flips = { count: 0 };
    new MutationObserver(() => {
      if (element.classList.contains("toolbar--compact") === compact) return;
      compact = !compact;
      flips.count += 1;
    }).observe(element, { attributes: true, attributeFilter: ["class"] });
    Object.assign(window, { toolbarFlips: flips });
  });

  // A mode judged on the wrong widths flips back and forth inside a band a few pixels wide.
  for (let width = 1190; width >= 760; width -= 4) {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
  }

  await expect(toolbar).toHaveClass(/toolbar--compact/);
  const flips = await page.evaluate(
    () => (window as unknown as { toolbarFlips: { count: number } }).toolbarFlips.count,
  );
  expect(flips).toBe(1);
});

test("the sort control is a round menu button that names the order", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openWorkspace(page);
  const trigger = page.getByRole("button", { name: "Sort media" });
  const box = (await trigger.boundingBox())!;
  expect(Math.round(box.width)).toBe(Math.round(box.height));

  await trigger.click();
  const menu = page.getByRole("menu", { name: "Sort" });
  // The order is a saved preference shared by every spec on this backend: start from the default.
  await menu.getByRole("menuitemradio", { name: "Date modified" }).click();
  await menu.getByRole("menuitemradio", { name: "Newest first" }).click();
  await expect(menu.getByRole("menuitemradio", { name: "Newest first" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(trigger).not.toHaveClass(/toolbar__sort-menu-trigger--sorted/);
  await page.screenshot({ path: testInfo.outputPath("sort-menu.png") });
  await menu.getByRole("menuitemradio", { name: "Name" }).click();
  await expect(menu.getByRole("menuitemradio", { name: "A to Z" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await page.keyboard.press("Escape");

  await expect(menu).toBeHidden();
  await expect(trigger).toHaveClass(/toolbar__sort-menu-trigger--sorted/);
  await trigger.hover();
  await expect(page.getByRole("tooltip")).toHaveText("Sorted by Name (A–Z)");

  // Leave the default behind for the specs after this one.
  await trigger.click();
  await menu.getByRole("menuitemradio", { name: "Date modified" }).click();
  await page.keyboard.press("Escape");
  await expect(trigger).not.toHaveClass(/toolbar__sort-menu-trigger--sorted/);
});

test("an invalid regular expression says so instead of matching literally", async ({
  page,
}, testInfo) => {
  await openWorkspace(page);
  const search = page.getByRole("searchbox", {
    name: "Search files and folders by name or caption",
  });
  await search.fill("photo[");
  await page.getByRole("button", { name: "Toggle regular expression search" }).click();

  await expect(search).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByRole("tooltip")).toContainText("Invalid regular expression");
  await expect(page.getByText("Fix the pattern, or turn off regular expressions")).toBeVisible();
  await expect(page.getByRole("button", { name: "View photo.png", exact: true })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("invalid-regex.png") });

  await search.fill("photo[.]?");
  await expect(search).not.toHaveAttribute("aria-invalid");
  await expect(page.getByRole("button", { name: "View photo.png", exact: true })).toBeVisible();
});

test("search explains its icons in a tooltip", async ({ page }) => {
  // Jobs and notifications that earlier specs left on the backend arrive as count badges after
  // the toolbar renders. They widen the buttons at its right end and slide the right-aligned sort
  // button under a pointer parked on the search icon too early.
  const badgesLoaded = Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname === "/api/jobs"),
    page.waitForResponse((response) => new URL(response.url()).pathname === "/api/notifications"),
  ]);
  await openWorkspace(page);
  await badgesLoaded;
  await page.locator(".toolbar__search-icon").hover();
  const tooltip = page.getByRole("tooltip");
  await expect(tooltip).toContainText("Include file and folder names");
  await expect(tooltip).toContainText("Use regular expressions");
  for (const icon of await tooltip.locator("svg").all()) {
    expect((await icon.boundingBox())!.width).toBeLessThanOrEqual(12);
  }
});

test("Invert turns the file filters around without moving the counts or the width", async ({
  page,
}) => {
  await openWorkspace(page);
  await page.getByRole("button", { name: "Filter media" }).click();
  const menu = page.getByRole("menu", { name: "Filters" });
  const files = menu.getByRole("group", { name: "Files" });
  // The visible pill, not the hidden one that holds room for the inverse's count.
  const pill = (name: RegExp) =>
    menu.getByRole("menuitemradio", { name }).locator(".menu__count:not(.menu__reserve)");
  const countRight = (name: RegExp) =>
    pill(name).evaluate((element) => Math.round(element.getBoundingClientRect().right));
  const pillWidth = (name: RegExp) =>
    pill(name).evaluate((element) => (element as HTMLElement).offsetWidth);

  // The panel scales in; every check below reads its resting layout.
  await expect(menu).toBeVisible();
  await settleAnimations(page);
  await expect
    .poll(async () => (await countRight(/^Edited files/)) - (await countRight(/^Images/)))
    .toBe(0);
  // A one-digit count keeps a one-digit pill, whatever room the row holds for its inverse.
  expect(await pillWidth(/^Edited files/)).toBe(await pillWidth(/^Images/));
  // Layout width: the panel's opening scale would skew a bounding box.
  const width = () => menu.evaluate((element) => (element as HTMLElement).offsetWidth);
  const closedWidth = await width();

  const invert = files.getByRole("menuitemcheckbox", { name: "Invert file filters" });
  await invert.focus();
  await page.keyboard.press("Enter");
  await expect(invert).toHaveAttribute("aria-checked", "true");
  const unedited = files.getByRole("menuitemradio", { name: /^Unedited files/ });
  await expect
    .poll(async () => (await countRight(/^Unedited files/)) - (await countRight(/^Images/)))
    .toBe(0);
  // Every row already holds room for its inverse, so the longer labels don't widen the panel.
  await expect.poll(width).toBe(closedWidth);

  await unedited.click();
  await expect(unedited).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("button", { name: /^Remove file filter:/ })).toHaveText("Unedited");

  // With a filter in force, Invert flips it straight back.
  await invert.click();
  await expect(files.getByRole("menuitemradio", { name: /^Edited files/ })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(page.getByRole("button", { name: /^Remove file filter:/ })).toHaveText("Edited");
});
