import { describe, expect, it, vi } from "vite-plus/test";
import { resolveCommands } from "@/shared/commands/command";
import { iconCheck, iconCopy } from "@/shared/icons";
import { makeItem } from "@/test/galleryItemDialog";
import type { GalleryCardAction, GalleryItem } from "@/shared/types";
import { CARD_ACTION_IDS } from "@/entities/preferences/cardOptions";
import { CARD_ACTION_COMMANDS, withCardAction } from "./cardActions";

const IMAGE = makeItem("photo.png", { file: { media_type: "image" } });
const VIDEO = makeItem("clip.mp4", { file: { media_type: "video" } });
const MATROSKA = makeItem("clip.mkv", { file: { media_type: "video" } });
const GIF = makeItem("loop.gif", { file: { media_type: "gif" } });
const AUDIO = makeItem("voice.wav", { file: { media_type: "audio" } });
const MODEL = makeItem("style.safetensors", { file: { media_type: "model" } });

function resolveActionIds(
  item: GalleryItem,
  enabledActions: readonly GalleryCardAction[],
  selectionMode: boolean,
): GalleryCardAction[] {
  return resolveCommands(CARD_ACTION_COMMANDS, {
    item,
    enabledActions,
    selectionMode,
    copied: false,
    copiedLabel: "Copied!",
    onOpen: () => {},
    onCopyCaption: () => {},
    onAction: () => {},
  }).map((cmd) => cmd.id.replace(/^card:/, "") as GalleryCardAction);
}

function applies(item: GalleryItem, action: GalleryCardAction): boolean {
  return resolveActionIds(item, [action], false).includes(action);
}

describe("CARD_ACTION_IDS", () => {
  it("matches CARD_ACTION_COMMANDS order", () => {
    expect(CARD_ACTION_IDS).toEqual(CARD_ACTION_COMMANDS.map((command) => command.action));
  });
});

describe("CARD_ACTION_COMMANDS filtering", () => {
  it.each([
    ["star", IMAGE, true],
    ["star", AUDIO, true],
    ["star", MODEL, false],
    ["open_in_video_editor", VIDEO, true],
    ["open_in_video_editor", MATROSKA, false],
    ["open_in_video_editor", GIF, false],
    ["open_in_image_preview", IMAGE, true],
    ["open_in_image_preview", GIF, false],
    ["open_in_image_preview", AUDIO, false],
    ["edit", IMAGE, true],
    ["edit", VIDEO, true],
    ["edit", AUDIO, true],
    ["edit", GIF, false],
    ["save_frame", VIDEO, true],
    ["save_frame", GIF, true],
    ["save_frame", IMAGE, false],
    ["save_frame", AUDIO, false],
  ] as const)("%s on %o is %s", (action, item, expected) => {
    expect(applies(item, action)).toBe(expected);
  });

  it("offers Copy caption only with a caption", () => {
    expect(applies(makeItem("a.png", { caption: { description: "A lake" } }), "copy_caption")).toBe(
      true,
    );
    expect(applies(makeItem("a.png", { caption: { description: "" } }), "copy_caption")).toBe(
      false,
    );
  });

  it("offers the review actions only on files that need them", () => {
    const flagged = makeItem("a.png", {
      review: {
        has_issue_file: true,
        issue_fixes: ["A fix"],
        has_duplicate_file: true,
        quality_findings: [{ check: "noise", severity: "warning", message: "Noisy." }],
      },
      candidate: { has_candidate: true },
    });

    expect(applies(flagged, "resolve_issue")).toBe(true);
    expect(applies(flagged, "review_quality")).toBe(true);
    expect(applies(IMAGE, "review_quality")).toBe(false);
    expect(applies(flagged, "review_candidate")).toBe(true);
    expect(applies(flagged, "resolve_duplicate")).toBe(true);
    expect(applies(IMAGE, "resolve_issue")).toBe(false);
    expect(applies(IMAGE, "review_candidate")).toBe(false);
    expect(applies(IMAGE, "resolve_duplicate")).toBe(false);
  });

  it("follows the catalog's order, not the saved list's", () => {
    expect(resolveActionIds(IMAGE, ["delete", "move_file", "open"], false)).toEqual([
      "open",
      "move_file",
      "delete",
    ]);
  });

  it("is only Open while selecting, whatever is saved", () => {
    expect(resolveActionIds(IMAGE, CARD_ACTION_IDS, true)).toEqual(["open"]);
    expect(resolveActionIds(IMAGE, [], true)).toEqual(["open"]);
  });

  it("is empty when nothing is saved", () => {
    expect(resolveActionIds(IMAGE, [], false)).toEqual([]);
  });
});

describe("withCardAction", () => {
  it("adds an action at its catalog place and removes one", () => {
    const added = withCardAction(["open", "delete"], "rename_file", true);

    expect(added).toEqual(["open", "rename_file", "delete"]);
    expect(withCardAction(added, "open", false)).toEqual(["rename_file", "delete"]);
  });
});

describe("CARD_ACTION_COMMANDS", () => {
  it("resolves actions in catalog order with dynamic star, copy feedback, and danger flags", () => {
    const onOpen = vi.fn<(path: string) => void>();
    const onCopyCaption = vi.fn<(text: string) => void>();
    const onAction = vi.fn<(action: GalleryCardAction, item: GalleryItem) => void>();
    const starredItem = makeItem("photo.png", {
      file: { starred_at: "2026-01-01T00:00:00Z" },
      caption: { description: "Golden hour" },
    });

    const resolved = resolveCommands(CARD_ACTION_COMMANDS, {
      item: starredItem,
      enabledActions: ["delete", "copy_caption", "star", "open"],
      selectionMode: false,
      copied: true,
      copiedLabel: "Copied!",
      onOpen,
      onCopyCaption,
      onAction,
    });

    expect(resolved.map((cmd) => cmd.id)).toEqual([
      "card:star",
      "card:open",
      "card:copy_caption",
      "card:delete",
    ]);
    expect(resolved[0].label).toBe("Unstar");
    expect(resolved[2].label).toBe("Copied!");
    expect(resolved[2].icon).toBe(iconCheck);
    expect(resolved[3].danger).toBe(true);

    resolved.forEach((cmd) => cmd.run());
    expect(onAction).toHaveBeenNthCalledWith(1, "star", starredItem);
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(starredItem.file.path);
    expect(onCopyCaption).toHaveBeenCalledExactlyOnceWith("Golden hour");
    expect(onAction).toHaveBeenNthCalledWith(2, "delete", starredItem);

    const idleCopy = resolveCommands(CARD_ACTION_COMMANDS, {
      item: starredItem,
      enabledActions: ["copy_caption"],
      selectionMode: false,
      copied: false,
      copiedLabel: "Copied!",
      onOpen,
      onCopyCaption,
    });
    expect(idleCopy[0].icon).toBe(iconCopy);

    const selecting = resolveCommands(CARD_ACTION_COMMANDS, {
      item: starredItem,
      enabledActions: ["delete", "star"],
      selectionMode: true,
      copied: false,
      copiedLabel: "Copied!",
      onOpen,
      onCopyCaption,
      onAction,
    });
    expect(selecting.map((cmd) => cmd.id)).toEqual(["card:open"]);
  });
});
