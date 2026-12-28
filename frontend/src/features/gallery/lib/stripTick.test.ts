import { describe, expect, it } from "vite-plus/test";
import { HOME_PATH, mediaItem } from "@/test/fixtures";
import { galleryItemToStripTick } from "./stripTick";

describe("galleryItemToStripTick", () => {
  it("encodes caption length as tick height and priority state as tone", () => {
    const uncaptioned = galleryItemToStripTick(
      mediaItem("empty.png", HOME_PATH, { caption: { description: null, has_description: false } }),
    );
    expect(uncaptioned.height).toBe(0);
    expect(uncaptioned.tone).toBe("none");
    expect(uncaptioned.detail).toContain("No caption");

    const captioned = galleryItemToStripTick(
      mediaItem("good.png", HOME_PATH, {
        caption: { description: "A ".repeat(220), has_description: true },
      }),
    );
    expect(captioned.height).toBe(1);
    expect(captioned.tone).toBe("ok");
    expect(captioned.thumbnailUrl).toContain("/api/thumbnail");

    const errorQuality = galleryItemToStripTick(
      mediaItem("bad.png", HOME_PATH, {
        caption: { description: "Dark frame" },
        review: { quality_findings: [{ check: "dark", severity: "error", message: "Too dark." }] },
      }),
    );
    expect(errorQuality.tone).toBe("attn");

    const issue = galleryItemToStripTick(
      mediaItem("issue.png", HOME_PATH, {
        caption: { description: "Lake" },
        review: { has_issue_file: true },
      }),
    );
    expect(issue.tone).toBe("attn");
    expect(issue.detail).toContain("Caption issue");

    const candidate = galleryItemToStripTick(
      mediaItem("cand.png", HOME_PATH, {
        caption: { description: "Lake" },
        candidate: { has_candidate: true },
      }),
    );
    expect(candidate.tone).toBe("cand");
    expect(candidate.detail).toContain("Candidate");
  });

  it("omits thumbnail URLs for audio files", () => {
    const audio = galleryItemToStripTick(
      mediaItem("voice.wav", HOME_PATH, {
        file: { media_type: "audio" },
        caption: { description: "Speech" },
      }),
    );
    expect(audio.thumbnailUrl).toBeUndefined();
  });
});
