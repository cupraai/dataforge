import { describe, expect, it } from "vite-plus/test";
import { mediaItem } from "@/test/fixtures";
import type { SizeFit } from "@/shared/types";
import { resizePlan, setCaptionsPlan, trimPlan } from "./jobPlans";

const ONE_MP: SizeFit = { megapixels: 1, multiple: 16, mode: "larger" };

function image(name: string, width: number, height: number, hasBackup = false) {
  return mediaItem(name, "C:\\Media", { width, height, has_backup: hasBackup });
}

describe("resizePlan", () => {
  it("counts what shrinks, what is only trimmed to the grid and what is left alone", () => {
    const items = [
      image("large.png", 4000, 3000),
      image("larger.jpg", 6000, 4000),
      image("odd.png", 500, 501),
      image("exact.png", 512, 512),
      image("tiny.png", 8, 8),
      mediaItem("notes.mp3", "C:\\Media", { media_type: "audio" }),
    ];

    expect(resizePlan(items, ONE_MP)).toBe(
      "2 files to shrink, 1 file only trimmed to the grid. Left alone: 1 already fits, 1 smaller than one cell.",
    );
  });

  it("enlarges smaller files when told to", () => {
    expect(resizePlan([image("small.png", 512, 512)], { ...ONE_MP, mode: "smaller" })).toBe(
      "1 file to enlarge.",
    );
  });

  it("hedges when edited files are in scope", () => {
    expect(resizePlan([image("edited.png", 4000, 3000, true)], ONE_MP)).toBe(
      "1 file to shrink. Edited files may differ.",
    );
  });

  it("says nothing without files it could measure", () => {
    expect(
      resizePlan([mediaItem("unknown.png", "C:\\Media", { width: null, height: null })], ONE_MP),
    ).toBeNull();
  });
});

describe("trimPlan", () => {
  const video = (name: string, duration: number) => mediaItem(name, "C:\\Media", { duration });

  it("counts the videos that play longer than the length", () => {
    expect(trimPlan([video("a.mp4", 12), video("b.mp4", 3), video("c.mov", 6)], 5)).toBe(
      "2 of 3 videos play longer than 5 s.",
    );
    expect(trimPlan([video("a.mp4", 3)], 5)).toBe("None of the 1 video plays longer than 5 s.");
  });

  it("says nothing without videos", () => {
    expect(trimPlan([image("a.png", 10, 10)], 5)).toBeNull();
  });
});

describe("setCaptionsPlan", () => {
  const items = [
    mediaItem("a.png", "C:\\Media", { has_description: true, caption_status: "text" }),
    mediaItem("b.png", "C:\\Media", { has_description: false, caption_status: "unreadable" }),
    mediaItem("c.png", "C:\\Media", { has_description: false, caption_status: "none" }),
  ];

  it("says whether the captions already there are kept or replaced", () => {
    expect(setCaptionsPlan(items, false)).toBe(
      "2 files already have captions, which will be kept.",
    );
    expect(setCaptionsPlan(items.slice(0, 1), true)).toBe(
      "1 file already has a caption, which will be replaced.",
    );
  });

  it("says nothing when no file has a caption", () => {
    expect(setCaptionsPlan(items.slice(2), true)).toBeNull();
  });
});
