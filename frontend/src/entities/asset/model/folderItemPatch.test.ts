import { describe, expect, it } from "vite-plus/test";
import { HOME_PATH, homeFolder } from "@/test/fixtures";
import type { CaptionSaveResponse } from "@/shared/types";
import { applyFolderCaptionSave, applyFolderItemRename } from "./folderItemPatch";

describe("applyFolderItemRename", () => {
  it("gives the item its new path and name and leaves the rest of the listing", () => {
    const renamedPath = `${HOME_PATH}\\dusk.png`;

    const renamed = applyFolderItemRename(homeFolder, `${HOME_PATH}\\sunset.png`, renamedPath);

    expect(renamed.items.map((item) => item.file.name)).toEqual([
      "dusk.png",
      "beach.jpg",
      "waves.mp4",
    ]);
    expect(renamed.items[0]).toMatchObject({
      file: { path: renamedPath },
      caption: { description: "Golden hour over the lake" },
    });
    expect(renamed.items.slice(1)).toEqual(homeFolder.items.slice(1));
    expect(renamed.revision).toBe(homeFolder.revision);
  });

  it("does not change the folder it was given", () => {
    applyFolderItemRename(homeFolder, `${HOME_PATH}\\sunset.png`, `${HOME_PATH}\\dusk.png`);

    expect(homeFolder.items[0].file.name).toBe("sunset.png");
  });
});

describe("applyFolderCaptionSave", () => {
  it("returns the same listing reference when the caption update matches the item", () => {
    const target = homeFolder.items[0];
    const unchanged: CaptionSaveResponse = {
      description: target.caption.description ?? null,
      has_description: target.caption.has_description,
      has_caption_file: target.caption.has_caption_file,
      caption_status: target.caption.status,
      caption_revision: target.caption.revision ?? null,
      caption_read_error: target.caption.read_error ?? null,
      caption_file: `${HOME_PATH}\\sunset.txt`,
      issue_fixes: [...target.review.issue_fixes],
      rule_findings: [...target.review.rule_findings],
      has_issue_file: target.review.has_issue_file,
      issue_fixes_revision: target.review.issue_fixes_revision ?? null,
      rule_findings_revision: target.review.rule_findings_revision ?? null,
    };

    expect(applyFolderCaptionSave(homeFolder, target.file.path, unchanged)).toBe(homeFolder);
  });

  it("patches the listing when a caption field changes", () => {
    const target = homeFolder.items[0];
    const changed: CaptionSaveResponse = {
      description: "Updated sunset caption",
      has_description: true,
      has_caption_file: true,
      caption_status: "text",
      caption_file: `${HOME_PATH}\\sunset.txt`,
      issue_fixes: [],
      rule_findings: [],
      has_issue_file: false,
    };

    const next = applyFolderCaptionSave(homeFolder, target.file.path, changed);
    expect(next).not.toBe(homeFolder);
    expect(next.items[0].caption.description).toBe("Updated sunset caption");
  });
});
