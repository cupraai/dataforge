import { describe, expect, it, vi } from "vite-plus/test";
import { iconFolder } from "@/shared/icons";
import type { QuickActionItem } from "../types";
import {
  browseGroups,
  MAX_RECENT_ROWS,
  MAX_RESULT_ROWS,
  orderQuickActionItems,
  rankQuickActionItems,
  resolveRecentActions,
} from "./quickActionResults";

function item(
  id: string,
  label: string,
  overrides: Partial<QuickActionItem> = {},
): QuickActionItem {
  return {
    id,
    section: "app",
    label,
    icon: iconFolder,
    run: vi.fn<() => void>(),
    ...overrides,
  };
}

const idsOf = (items: readonly QuickActionItem[]) => items.map((entry) => entry.id);

describe("rankQuickActionItems", () => {
  it("returns nothing for a blank query, leaving the full list to the caller", () => {
    expect(rankQuickActionItems([item("a", "Watermark")], "   ")).toEqual([]);
  });

  it("orders label prefix over word start over substring over detail-only", () => {
    const items = [
      item("detail", "Zebra", { detail: "adds a watermark" }),
      item("substring", "Rewatermarked"),
      item("word", "Add watermark"),
      item("prefix", "Watermark"),
    ];

    expect(idsOf(rankQuickActionItems(items, "water"))).toEqual([
      "prefix",
      "word",
      "substring",
      "detail",
    ]);
  });

  it("matches hidden keywords, path segments, and any case", () => {
    expect(
      rankQuickActionItems([item("a", "Rename", { keywords: "batch_rename" })], "batch_rename"),
    ).toHaveLength(1);
    expect(rankQuickActionItems([item("a", "C:\\Data\\shots-2026")], "SHOTS")).toHaveLength(1);
  });

  it("matches a query that spells the starts of successive words", () => {
    const items = [item("caption", "Auto-caption"), item("size", "Sort by File size (largest)")];

    expect(idsOf(rankQuickActionItems(items, "acap"))).toEqual(["caption"]);
    expect(idsOf(rankQuickActionItems(items, "sbfs"))).toEqual(["size"]);
  });

  it("ranks a word-start match below a keyword match", () => {
    const items = [item("fuzzy", "Auto-caption"), item("keyword", "Zebra", { keywords: "acap" })];

    expect(idsOf(rankQuickActionItems(items, "acap"))).toEqual(["keyword", "fuzzy"]);
  });

  it("does not match letters scattered through the middle of words", () => {
    expect(rankQuickActionItems([item("sort", "Sort by Duration (shortest)")], "sunset")).toEqual(
      [],
    );
  });

  it("puts equal matches in section order, and a better match above them all", () => {
    const items = [
      item("folder", "alpha", { section: "goTo" }),
      item("app", "alpha", { section: "app" }),
      item("run", "alpha", { section: "run" }),
      item("exact", "alph", { section: "settings" }),
    ];

    expect(idsOf(rankQuickActionItems(items, "alph"))).toEqual(["exact", "run", "folder", "app"]);
  });

  it(`spends its ${MAX_RESULT_ROWS} rows on the best matches, wherever they sit`, () => {
    const filler = Array.from({ length: MAX_RESULT_ROWS + 5 }, (_, index) =>
      item(`sub-${index}`, `shots ${index} watermarking`, { section: "run" }),
    );
    const exact = item("run:watermark", "Watermark", { section: "settings" });

    const rows = rankQuickActionItems([...filler, exact], "watermark");

    expect(rows).toHaveLength(MAX_RESULT_ROWS);
    expect(rows[0].id).toBe("run:watermark");
  });
});

describe("resolveRecentActions", () => {
  const never = () => null;
  const rename = item("run:batch_rename", "Rename");
  const watermark = item("run:watermark", "Watermark");

  it("repeats the last used rows under ids of their own, most recent first", () => {
    const resolved = resolveRecentActions(
      ["run:batch_rename", "RUN:watermark"],
      [watermark, rename],
      never,
    );

    expect(resolved.map(({ id, repeats }) => [id, repeats])).toEqual([
      ["recent:run:batch_rename", "run:batch_rename"],
      ["recent:run:watermark", "run:watermark"],
    ]);
  });

  it("skips what is gone or cannot run now", () => {
    const off = item("cmd:off", "Off", { disabled: true });

    expect(resolveRecentActions(["job:deleted", "cmd:off"], [off], never)).toEqual([]);
  });

  it("brings back a folder that has dropped out of every live list", () => {
    const old = item("folder:C:\\Old", "Old", { section: "goTo" });

    const [first] = resolveRecentActions(["folder:C:\\Old"], [], () => old);

    expect(first).toMatchObject({ label: "Old", repeats: "folder:C:\\Old" });
  });

  it("stays short, so the jobs under it are in sight", () => {
    const items = Array.from({ length: 8 }, (_, index) => item(`a${index}`, `A${index}`));

    expect(resolveRecentActions(idsOf(items), items, never)).toHaveLength(MAX_RECENT_ROWS);
  });
});

describe("browseGroups", () => {
  it("lists everything that can run now, by section, with blocked jobs in their place", () => {
    const groups = browseGroups(
      [item("recent:cmd:new", "New folder", { repeats: "cmd:new" })],
      [
        item("run:auto", "Auto-caption", { section: "run" }),
        item("run:lint", "Lint captions", { section: "run", disabled: true }),
        item("cmd:new", "New folder"),
        item("cmd:paste", "Paste", { disabled: true }),
        item("job:1", "Photos", { section: "goTo", searchOnly: true }),
      ],
    );

    expect(groups.map((group) => [group.label, idsOf(group.items)])).toEqual([
      ["Recent", ["recent:cmd:new"]],
      ["Run a job", ["run:auto", "run:lint"]],
      ["App", ["cmd:new"]],
    ]);
  });
});

describe("orderQuickActionItems", () => {
  it("sorts by section and keeps each section's own order", () => {
    const ordered = orderQuickActionItems([
      item("folder:b", "B", { section: "goTo" }),
      item("folder:a", "A", { section: "goTo" }),
      item("run:watermark", "Watermark", { section: "run" }),
    ]);

    expect(idsOf(ordered)).toEqual(["run:watermark", "folder:b", "folder:a"]);
  });

  it("keeps the first of two rows for one folder, whatever the case of its path", () => {
    const first = item("folder:C:\\Shots", "Shots", { section: "goTo" });
    const again = item("folder:c:\\shots", "shots", { section: "goTo" });

    expect(orderQuickActionItems([first, again])).toEqual([first]);
  });
});
