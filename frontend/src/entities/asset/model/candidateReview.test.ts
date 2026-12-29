import { describe, expect, it } from "vite-plus/test";
import {
  buildCandidateReviewQueue,
  candidateStageAspect,
  differenceLabel,
  formatResolutionGain,
  isVideoEntry,
} from "./candidateReview";
import { HOME_PATH, mediaItem } from "@/test/fixtures";

const STAGING_PATH = `${HOME_PATH}\\staging`;

function entry(candidate: { width: number | null; height: number | null }) {
  const [item] = buildCandidateReviewQueue(
    HOME_PATH,
    [],
    [mediaItem("a.png", STAGING_PATH, { file: candidate })],
  );
  return item;
}

describe("candidateStageAspect", () => {
  it("shapes the stage like the candidate", () => {
    expect(candidateStageAspect(entry({ width: 1920, height: 1080 }), null)).toBeCloseTo(16 / 9);
  });

  it("prefers the size the browser measured over the listing's", () => {
    // Listing can be stale; what decoded is on screen, and any other stage stretches it.
    const aspect = candidateStageAspect(entry({ width: 1000, height: 1000 }), {
      width: 800,
      height: 1600,
    });

    expect(aspect).toBeCloseTo(0.5);
  });

  it("falls back to square only while nothing has reported a size", () => {
    expect(candidateStageAspect(entry({ width: null, height: null }), null)).toBe(1);
  });
});

describe("buildCandidateReviewQueue", () => {
  it("pairs a PNG candidate with the JPEG it was made from", () => {
    const source = mediaItem("holiday.jpg", HOME_PATH, {
      candidate: { has_candidate: true, name: "holiday.png" },
    });

    const [item] = buildCandidateReviewQueue(
      HOME_PATH,
      [source],
      [mediaItem("holiday.png", STAGING_PATH)],
    );

    expect(item.source).toBe(source);
    // Accept and reject are keyed by the dataset image, so a staging path here would 404.
    expect(item.path).toBe(source.file.path);
    expect(item.name).toBe("holiday.jpg");
  });

  it("leaves a candidate no source claims orphaned", () => {
    const [item] = buildCandidateReviewQueue(
      HOME_PATH,
      [mediaItem("other.jpg", HOME_PATH)],
      [mediaItem("gone.png", STAGING_PATH)],
    );

    expect(item.source).toBeNull();
    expect(item.name).toBe("gone.png");
  });
});

describe("differenceLabel", () => {
  it("calls a low score composition kept", () => {
    expect(differenceLabel(0)).toBe("composition kept");
    expect(differenceLabel(4.9)).toBe("composition kept");
  });

  // Both edges of the middle band: an off-by-one silently reclassifies borderline results.
  it("spans the middle band from its lower edge to just under its upper one", () => {
    expect(differenceLabel(5)).toBe("noticeably changed");
    expect(differenceLabel(11.9)).toBe("noticeably changed");
  });

  it("calls anything above the top threshold reframed", () => {
    expect(differenceLabel(12)).toBe("reframed");
    expect(differenceLabel(55)).toBe("reframed");
  });
});

describe("isVideoEntry", () => {
  function pair(source: string, candidate: string) {
    const [item] = buildCandidateReviewQueue(
      HOME_PATH,
      [
        mediaItem(source, HOME_PATH, {
          file: { media_type: source.endsWith(".mp4") ? "video" : "image" },
          candidate: { has_candidate: true, name: candidate },
        }),
      ],
      [
        mediaItem(candidate, STAGING_PATH, {
          file: { media_type: candidate.endsWith(".mp4") ? "video" : "image" },
        }),
      ],
    );
    return item;
  }

  it("plays a clip staged for a clip", () => {
    expect(isVideoEntry(pair("clip.mov", "clip.mp4"))).toBe(true);
  });

  it("plays a clip staged for a still", () => {
    expect(isVideoEntry(pair("frame.png", "frame.mp4"))).toBe(true);
  });

  it("plays a still staged for a clip, so the original is still watchable", () => {
    expect(isVideoEntry(pair("clip.mp4", "clip.png"))).toBe(true);
  });

  it("leaves two stills as images", () => {
    expect(isVideoEntry(pair("a.jpg", "a.png"))).toBe(false);
  });
});

describe("formatResolutionGain", () => {
  function sizedPair(
    source: { width: number; height: number } | null,
    candidate: { width: number; height: number },
  ) {
    const sourceItem = source
      ? [
          mediaItem("photo.jpg", HOME_PATH, {
            file: source,
            candidate: { has_candidate: true, name: "photo.png" },
          }),
        ]
      : [];
    const [item] = buildCandidateReviewQueue(HOME_PATH, sourceItem, [
      mediaItem("photo.png", STAGING_PATH, { file: candidate }),
    ]);
    return item;
  }

  it("shows linear scale alongside pixel-area gain when aspect ratio matches", () => {
    expect(
      formatResolutionGain(sizedPair({ width: 1024, height: 576 }, { width: 2048, height: 1152 })),
    ).toBe("2.0× (4.0× pixels)");
    expect(
      formatResolutionGain(sizedPair({ width: 2048, height: 1152 }, { width: 1024, height: 576 })),
    ).toBe("0.5× (0.25× pixels)");
  });

  it("labels pixel-area gain explicitly when aspect ratio changes", () => {
    expect(
      formatResolutionGain(sizedPair({ width: 1000, height: 1000 }, { width: 2000, height: 1000 })),
    ).toBe("2.0× pixels");
  });

  it("omits unchanged, near-identical, or orphaned sizes", () => {
    expect(
      formatResolutionGain(sizedPair({ width: 1024, height: 576 }, { width: 1024, height: 576 })),
    ).toBeNull();
    expect(
      formatResolutionGain(sizedPair({ width: 1000, height: 1000 }, { width: 1020, height: 1020 })),
    ).toBeNull();
    expect(formatResolutionGain(sizedPair(null, { width: 2048, height: 1152 }))).toBeNull();
  });
});
