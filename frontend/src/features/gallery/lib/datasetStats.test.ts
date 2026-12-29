import { describe, expect, it } from "vite-plus/test";
import { computeDatasetStats } from "./datasetStats";
import { HOME_PATH, mediaItem } from "@/test/fixtures";

function captioned(name: string, description: string) {
  return mediaItem(name, HOME_PATH, {
    caption: { description: description, has_description: true, status: "text" },
  });
}

describe("computeDatasetStats", () => {
  it("counts only the current month in daily buckets across media types", () => {
    const stats = computeDatasetStats(
      [
        mediaItem("clip.mp4", HOME_PATH, {
          file: { created_at: "2026-06-03T12:00:00", modified_at: "2026-09-01T12:00:00" },
        }),
        mediaItem("photo.png", HOME_PATH, { file: { created_at: "2026-06-01T12:00:00" } }),
        mediaItem("audio.wav", HOME_PATH, { file: { created_at: "2026-06-03T15:00:00" } }),
        mediaItem("loop.gif", HOME_PATH, { file: { created_at: "2026-06-03T18:00:00" } }),
        mediaItem("previous.png", HOME_PATH, { file: { created_at: "2026-05-31T23:59:59" } }),
        mediaItem("next.png", HOME_PATH, { file: { created_at: "2026-07-01T00:00:00" } }),
        mediaItem("last-year.png", HOME_PATH, { file: { created_at: "2025-06-03T12:00:00" } }),
      ],
      "day",
      new Date(2026, 5, 15, 12),
    );

    expect(stats.creationTimeline).toHaveLength(30);
    expect(stats.creationTimeline[0]).toEqual({ label: "Jun 1, 2026", count: 1 });
    expect(stats.creationTimeline[1]).toEqual({ label: "Jun 2, 2026", count: 0 });
    expect(stats.creationTimeline[2]).toEqual({ label: "Jun 3, 2026", count: 3 });
    expect(stats.creationTimeline.at(-1)).toEqual({ label: "Jun 30, 2026", count: 0 });
    expect(stats.creationTimeline.reduce((total, bucket) => total + bucket.count, 0)).toBe(4);
    expect(stats.creationTimelineGrouping).toBe("day");
    expect(stats.unknownCreationDate).toBe(0);
  });

  it("counts only the current year in all twelve monthly buckets", () => {
    const stats = computeDatasetStats(
      [
        mediaItem("january.png", HOME_PATH, { file: { created_at: "2026-01-01T00:00:00" } }),
        mediaItem("june.png", HOME_PATH, { file: { created_at: "2026-06-03T12:00:00" } }),
        mediaItem("december.png", HOME_PATH, { file: { created_at: "2026-12-31T23:59:59" } }),
        mediaItem("previous.png", HOME_PATH, { file: { created_at: "2025-12-31T23:59:59" } }),
        mediaItem("next.png", HOME_PATH, { file: { created_at: "2027-01-01T00:00:00" } }),
        mediaItem("same-month.png", HOME_PATH, { file: { created_at: "2025-06-03T12:00:00" } }),
      ],
      "month",
      new Date(2026, 5, 15, 12),
    );

    expect(stats.creationTimeline).toHaveLength(12);
    expect(stats.creationTimeline[0]).toEqual({ label: "Jan 2026", count: 1 });
    expect(stats.creationTimeline[1]).toEqual({ label: "Feb 2026", count: 0 });
    expect(stats.creationTimeline[5]).toEqual({ label: "Jun 2026", count: 1 });
    expect(stats.creationTimeline[11]).toEqual({ label: "Dec 2026", count: 1 });
    expect(stats.creationTimeline.reduce((total, bucket) => total + bucket.count, 0)).toBe(3);
    expect(stats.creationTimelineGrouping).toBe("month");
  });

  it("keeps every year and empty intervening years in yearly buckets", () => {
    const stats = computeDatasetStats(
      [
        mediaItem("a.png", HOME_PATH, { file: { created_at: "2026-01-01T12:00:00" } }),
        mediaItem("b.png", HOME_PATH, { file: { created_at: "2024-12-31T12:00:00" } }),
        mediaItem("c.png", HOME_PATH, { file: { created_at: "2026-12-31T12:00:00" } }),
      ],
      "year",
      new Date(2026, 5, 15, 12),
    );

    expect(stats.creationTimeline).toEqual([
      { label: "2024", count: 1 },
      { label: "2025", count: 0 },
      { label: "2026", count: 2 },
    ]);
    expect(stats.creationTimelineGrouping).toBe("year");
  });

  it("retains automatic grouping while applying the current calendar period", () => {
    const stats = computeDatasetStats(
      [
        mediaItem("a.png", HOME_PATH, { file: { created_at: "2026-01-01T12:00:00" } }),
        mediaItem("b.png", HOME_PATH, { file: { created_at: "2026-06-01T12:00:00" } }),
      ],
      undefined,
      new Date(2026, 5, 15, 12),
    );

    expect(stats.creationTimelineGrouping).toBe("month");
    expect(stats.creationTimeline).toHaveLength(12);
  });

  it("includes leap day and excludes adjacent months in daily buckets", () => {
    const stats = computeDatasetStats(
      [
        mediaItem("before.png", HOME_PATH, { file: { created_at: "2024-01-31T23:59:59" } }),
        mediaItem("leap.png", HOME_PATH, { file: { created_at: "2024-02-29T12:00:00" } }),
        mediaItem("after.png", HOME_PATH, { file: { created_at: "2024-03-01T00:00:00" } }),
      ],
      "day",
      new Date(2024, 1, 15, 12),
    );

    expect(stats.creationTimeline).toHaveLength(29);
    expect(stats.creationTimeline[0]).toEqual({ label: "Feb 1, 2024", count: 0 });
    expect(stats.creationTimeline.at(-1)).toEqual({ label: "Feb 29, 2024", count: 1 });
    expect(stats.creationTimeline.reduce((total, bucket) => total + bucket.count, 0)).toBe(1);
  });

  it("counts missing and invalid creation dates without falling back to modification dates", () => {
    const stats = computeDatasetStats([
      mediaItem("missing.png", HOME_PATH, { file: { modified_at: "2026-06-01T12:00:00Z" } }),
      mediaItem("null.png", HOME_PATH, { file: { created_at: null } }),
      mediaItem("invalid.png", HOME_PATH, { file: { created_at: "invalid" } }),
    ]);

    expect(stats.creationTimeline).toEqual([]);
    expect(stats.unknownCreationDate).toBe(3);
    expect(computeDatasetStats([]).creationTimeline).toEqual([]);
  });

  it("uses local calendar dates for creation timestamps with a timezone", () => {
    const timestamp = "2026-06-01T23:30:00-08:00";
    const label = new Date(timestamp).toLocaleDateString("en", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
    const stats = computeDatasetStats(
      [mediaItem("photo.png", HOME_PATH, { file: { created_at: timestamp } })],
      "day",
      new Date(timestamp),
    );

    expect(stats.creationTimeline.find((bucket) => bucket.label === label)).toEqual({
      label,
      count: 1,
    });
  });

  it("counts caption coverage", () => {
    const stats = computeDatasetStats([
      captioned("one.png", "a dog"),
      mediaItem("two.png", HOME_PATH),
      mediaItem("three.png", HOME_PATH, { review: { has_issue_file: true } }),
    ]);

    expect(stats).toMatchObject({ total: 3, captioned: 1 });
  });

  it("summarizes caption length", () => {
    const stats = computeDatasetStats([
      captioned("one.png", "a".repeat(10)),
      captioned("two.png", "a".repeat(100)),
      captioned("three.png", "a".repeat(400)),
    ]);

    expect(stats.captionLength).toEqual({ min: 10, median: 100, max: 400 });
  });

  it("has no caption length stats when nothing is captioned", () => {
    const stats = computeDatasetStats([mediaItem("one.png", HOME_PATH)]);

    expect(stats.captionLength).toBeNull();
  });

  it("ranks words, ignoring stop words and case", () => {
    const stats = computeDatasetStats([
      captioned("one.png", "A brown dog in the park"),
      captioned("two.png", "a brown dog, running"),
      captioned("three.png", "The park at dawn"),
    ]);

    expect(stats.topWords.slice(0, 3)).toEqual([
      { word: "brown", count: 2 },
      { word: "dog", count: 2 },
      { word: "park", count: 2 },
    ]);
    expect(stats.topWords.map((entry) => entry.word)).not.toContain("the");
  });

  it("counts a word once per caption, however often the caption repeats it", () => {
    const stats = computeDatasetStats([
      captioned("one.png", "Water beside water under water"),
      captioned("two.png", "calm water"),
    ]);

    expect(stats.topWords[0]).toEqual({ word: "water", count: 2 });
  });

  it("counts only prose words from Ideogram JSON captions, excluding boxes, colors, and keys", () => {
    const sunsetJson = JSON.stringify({
      high_level_description: "A calm lake beneath a hazy mountain range at golden hour.",
      style_description: {
        aesthetics: "serene, minimal, warm",
        lighting: "soft orange glow across the sky",
        medium: "photograph",
        color_palette: ["#E9A866", "#3D3A44", "#55453D"],
      },
      compositional_deconstruction: {
        background: "Pale peach horizon above calm ripples.",
        elements: [
          {
            type: "obj",
            bbox: [345, 490, 420, 570],
            desc: "Bright setting sun over the mountain ridge.",
          },
          {
            type: "obj",
            bbox: [375, 0, 505, 1000],
            desc: "Layered mountain silhouette.",
          },
        ],
      },
    });
    const stats = computeDatasetStats([
      captioned("sunset.jpg", sunsetJson),
      captioned("lake.jpg", "Calm mountain lake at golden hour"),
    ]);

    const words = stats.topWords.map((entry) => entry.word);
    expect(stats.topWords.find((entry) => entry.word === "mountain")).toEqual({
      word: "mountain",
      count: 2,
    });
    expect(stats.topWords.find((entry) => entry.word === "lake")).toEqual({
      word: "lake",
      count: 2,
    });
    expect(words).toContain("serene");
    expect(words).toContain("silhouette");
    for (const noise of [
      "345",
      "490",
      "420",
      "570",
      "375",
      "505",
      "1000",
      "e9a866",
      "3d3a44",
      "55453d",
      "bbox",
      "obj",
      "type",
      "desc",
      "color",
      "palette",
      "compositional",
      "deconstruction",
      "high",
      "level",
      "description",
      "style",
      "medium",
      "elements",
      "photograph",
    ]) {
      expect(words).not.toContain(noise);
    }
    expect(stats.captionLength).toEqual({
      min: "Calm mountain lake at golden hour".length,
      median: Math.round(
        ("Calm mountain lake at golden hour".length +
          "A calm lake beneath a hazy mountain range at golden hour.".length) /
          2,
      ),
      max: "A calm lake beneath a hazy mountain range at golden hour.".length,
    });
  });

  it("handles malformed and non-Ideogram JSON captions without throwing", () => {
    const stats = computeDatasetStats([
      captioned("broken.jpg", '{"high_level_description": "unterminated'),
      captioned("custom.jpg", '{"subject": "lantern"}'),
    ]);

    expect(stats.captioned).toBe(2);
    expect(stats.topWords.map((entry) => entry.word)).toContain("lantern");
  });

  it("ranks file endings by how often they appear", () => {
    const stats = computeDatasetStats([
      mediaItem("one.png", HOME_PATH),
      mediaItem("two.png", HOME_PATH),
      mediaItem("three.jpg", HOME_PATH),
      mediaItem("clip.mp4", HOME_PATH),
      mediaItem("take.mp4", HOME_PATH),
      mediaItem("other.mov", HOME_PATH),
    ]);

    expect(stats.formats).toEqual([
      { label: ".mp4", count: 2 },
      { label: ".png", count: 2 },
      { label: ".jpg", count: 1 },
      { label: ".mov", count: 1 },
    ]);
  });

  it("buckets known aspect ratios and leaves unknown dimensions out", () => {
    const stats = computeDatasetStats([
      mediaItem("square.png", HOME_PATH, { file: { width: 1024, height: 1024 } }),
      mediaItem("four-three.png", HOME_PATH, { file: { width: 1440, height: 1080 } }),
      mediaItem("three-two.png", HOME_PATH, { file: { width: 1500, height: 1000 } }),
      mediaItem("wide.png", HOME_PATH, { file: { width: 1920, height: 1080 } }),
      mediaItem("three-four.png", HOME_PATH, { file: { width: 1080, height: 1440 } }),
      mediaItem("two-three.png", HOME_PATH, { file: { width: 1000, height: 1500 } }),
      mediaItem("tall.png", HOME_PATH, { file: { width: 1080, height: 1920 } }),
      mediaItem("ultrawide.png", HOME_PATH, { file: { width: 2560, height: 1080 } }),
      mediaItem("panorama.png", HOME_PATH, { file: { width: 3000, height: 1000 } }),
      mediaItem("clip.mkv", HOME_PATH, { file: { width: null, height: null } }),
    ]);

    expect(stats.aspectRatios).toEqual([
      { label: "1:1", count: 1 },
      { label: "4:3", count: 1 },
      { label: "3:4", count: 1 },
      { label: "3:2", count: 1 },
      { label: "2:3", count: 1 },
      { label: "16:9", count: 1 },
      { label: "9:16", count: 1 },
      { label: "21:9", count: 1 },
      { label: "Other", count: 1 },
    ]);
  });

  it("snaps near-square images to 1:1 rather than inventing a fourth-odd ratio", () => {
    const stats = computeDatasetStats([
      mediaItem("almost.png", HOME_PATH, { file: { width: 1024, height: 1000 } }),
    ]);

    expect(stats.aspectRatios.find((bucket) => bucket.label === "1:1")?.count).toBe(1);
    expect(stats.aspectRatios.find((bucket) => bucket.label === "Other")?.count).toBe(0);
  });

  it("handles an empty folder", () => {
    const stats = computeDatasetStats([]);

    expect(stats.total).toBe(0);
    expect(stats.topWords).toEqual([]);
    expect(stats.captionLength).toBeNull();
  });
});
