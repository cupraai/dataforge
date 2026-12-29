import { describe, expect, it } from "vite-plus/test";
import { mediaItem, type MediaItemOverrides } from "@/test/fixtures";
import type { FolderChangesResponse, FolderResponse, GalleryItem, Subfolder } from "@/shared/types";
import { applyFolderDelta } from "./applyFolderDelta";

function item(name: string, overrides: MediaItemOverrides = {}): GalleryItem {
  return mediaItem(name, "C:\\datasets\\sample", overrides);
}

function folder(items: GalleryItem[]): FolderResponse {
  return {
    path: "C:\\datasets\\sample",
    home: "C:\\Users\\sample",
    parent: "C:\\datasets",
    breadcrumbs: [],
    subfolders: [],
    items,
    has_sysprompt: false,
    sysprompt_applies: false,
    has_caption_backup: false,
    has_caption_rules: false,
    note: "",
    item_count: items.length,
    subfolder_count: 0,
    orphaned_candidate_count: 0,
    revision: 1,
  };
}

function delta(overrides: Partial<FolderChangesResponse> = {}): FolderChangesResponse {
  return {
    full: false,
    revision: 2,
    changed: [],
    removed: [],
    stale_subfolders: [],
    orphaned_candidate_count: 0,
    ...overrides,
  };
}

describe("applyFolderDelta", () => {
  it("replaces a changed item without moving it", () => {
    const current = folder([item("a.png"), item("b.png"), item("c.png")]);
    const captioned = item("b.png", {
      caption: {
        description: "A caption.",
        has_description: true,
        has_caption_file: true,
        status: "text",
      },
    });

    const next = applyFolderDelta(current, delta({ changed: [captioned] }));

    expect(next.items.map((entry) => entry.file.name)).toEqual(["a.png", "b.png", "c.png"]);
    expect(next.items[1].caption.description).toBe("A caption.");
    expect(next.revision).toBe(2);
  });

  it("drops removed items and keeps the count honest", () => {
    const current = folder([item("a.png"), item("b.png")]);

    const next = applyFolderDelta(current, delta({ removed: ["C:\\datasets\\sample\\a.png"] }));

    expect(next.items.map((entry) => entry.file.name)).toEqual(["b.png"]);
    expect(next.item_count).toBe(1);
  });

  it("appends an item it has not seen before", () => {
    const current = folder([item("a.png")]);

    const next = applyFolderDelta(current, delta({ changed: [item("b.png")] }));

    expect(next.items.map((entry) => entry.file.name)).toEqual(["a.png", "b.png"]);
    expect(next.item_count).toBe(2);
  });

  it("handles an add and a remove in one delta", () => {
    const current = folder([item("a.png"), item("b.png")]);

    const next = applyFolderDelta(
      current,
      delta({ changed: [item("c.png")], removed: ["C:\\datasets\\sample\\a.png"] }),
    );

    expect(next.items.map((entry) => entry.file.name)).toEqual(["b.png", "c.png"]);
    expect(next.item_count).toBe(2);
  });

  it("keeps the same object when nothing moved, so React can skip the render", () => {
    const current = folder([item("a.png")]);

    expect(applyFolderDelta(current, delta({ revision: 1 }))).toBe(current);
  });

  it("still advances the revision when only unlisted entries changed", () => {
    const current = folder([item("a.png")]);

    const next = applyFolderDelta(current, delta());

    expect(next).not.toBe(current);
    expect(next.revision).toBe(2);
    expect(next.items).toEqual(current.items);
  });

  // The folder read invalidates subfolder stats; the delta itself never blanks what is on screen.
  it("keeps stale subfolder counts on screen", () => {
    const counted = (name: string): Subfolder => ({
      name,
      path: `C:\\datasets\\sample\\${name}`,
      hidden: false,
      file_count: 4,
      captioned_count: 2,
      issue_count: 1,
      duplicate_count: 0,
      cover: [],
    });
    const current = {
      ...folder([item("a.png")]),
      subfolders: [counted("album"), counted("staging")],
    };

    const next = applyFolderDelta(
      current,
      delta({ stale_subfolders: ["C:\\datasets\\sample\\staging"] }),
    );

    expect(next.subfolders).toBe(current.subfolders);
    expect(next.revision).toBe(2);
  });

  it("updates orphaned_candidate_count on staging-only deltas without item changes", () => {
    const current = { ...folder([item("a.png")]), orphaned_candidate_count: 1 };

    const next = applyFolderDelta(
      current,
      delta({
        stale_subfolders: ["C:\\datasets\\sample\\staging"],
        orphaned_candidate_count: 0,
      }),
    );

    expect(next.orphaned_candidate_count).toBe(0);
    expect(next.revision).toBe(2);
  });
});
