import { describe, expect, it } from "vite-plus/test";
import { makeClip, makeProject, makeSource, makeTrack } from "@/test/videoProject";
import { addDissolve } from "./dissolves";
import { closeGap, deleteAndClose, gapAt, isGap } from "./gaps";
import type { Clip, Project } from "./timeline";

const film = { source_id: "film", kind: "video" } as const;
const sound = { source_id: "film", kind: "audio" } as const;

/** Three touching shots on V1, the first with its sound, and music under everything. */
function cut(patch: Partial<Project> = {}): Project {
  return makeProject({
    sources: [
      makeSource("film", "film.mp4", "video", { duration: 60 }),
      makeSource("still", "still.png", "image"),
    ],
    clips: [
      makeClip("one", "v1", 0, 2, { ...film, link_id: "l" }),
      makeClip("one-sound", "a1", 0, 2, { ...sound, link_id: "l" }),
      makeClip("two", "v1", 2, 3, film),
      makeClip("three", "v1", 5, 1, film),
      makeClip("music", "a2", 0, 10, sound),
    ],
    ...patch,
  });
}

function ok(result: { project?: Project; error?: string }): Project {
  if (!result.project) throw new Error(result.error);
  return result.project;
}

const startOf = (project: Project, id: string) =>
  (project.clips.find((clip) => clip.id === id) as Clip).start;

describe("gapAt", () => {
  // Stills on V1 at 0-2 s and 3-5 s.
  const project = makeProject();

  it("finds the empty time around a moment", () => {
    expect(gapAt(project, "v1", 2.4)).toEqual({ trackId: "v1", start: 2, end: 3 });
    expect(gapAt(project, "v1", 1)).toBeNull();
    // Nothing follows, so there is nothing to close.
    expect(gapAt(project, "v1", 7)).toBeNull();
    expect(gapAt(project, "v2", 1)).toBeNull();
  });

  it("knows when a chosen gap is no longer there", () => {
    const gap = { trackId: "v1", start: 2, end: 3 };
    expect(isGap(project, gap)).toBe(true);
    expect(isGap(ok(closeGap(project, gap)), gap)).toBe(false);
  });
});

describe("closeGap", () => {
  it("moves what follows up, on the tracks in sync with it as well", () => {
    const project = makeProject({
      clips: [
        makeClip("first", "v1", 0, 2),
        makeClip("second", "v1", 3, 2),
        makeClip("above", "v2", 3.5, 1),
      ],
    });

    const next = ok(closeGap(project, { trackId: "v1", start: 2, end: 3 }));

    expect(startOf(next, "second")).toBe(2);
    expect(startOf(next, "above")).toBe(2.5);
  });

  it("moves its own track alone where another has no room, and says so", () => {
    const project = makeProject({
      clips: [
        makeClip("first", "v1", 0, 2),
        makeClip("second", "v1", 3, 2),
        makeClip("before", "v2", 0, 3),
        makeClip("above", "v2", 3, 1),
      ],
    });

    const result = closeGap(project, { trackId: "v1", start: 2, end: 3 });

    expect(startOf(ok(result), "second")).toBe(2);
    expect(startOf(ok(result), "above")).toBe(3);
    expect(result.note).toMatch(/Only its own tracks moved/);
  });

  it("is refused on a locked track", () => {
    const project = makeProject({
      tracks: [makeTrack("v1", "video", { locked: true }), makeTrack("a1", "audio")],
    });
    expect(closeGap(project, { trackId: "v1", start: 2, end: 3 }).error).toMatch(/V1.*locked/);
  });
});

describe("deleteAndClose", () => {
  it("takes the clip and its sound out and moves the rest up, leaving the music", () => {
    const next = ok(deleteAndClose(cut(), ["one"]));

    expect(next.clips.map((clip) => clip.id)).toEqual(["two", "three", "music"]);
    expect([startOf(next, "two"), startOf(next, "three")]).toEqual([0, 3]);
    expect(startOf(next, "music")).toBe(0);
  });

  it("closes the time of several clips at once and keeps the gaps that were there", () => {
    const project = cut({
      clips: [
        makeClip("a", "v1", 0, 1),
        makeClip("b", "v1", 1, 1),
        makeClip("c", "v1", 3, 1),
        makeClip("d", "v1", 4, 1),
        makeClip("e", "v1", 5, 1),
      ],
    });

    const next = ok(deleteAndClose(project, ["b", "d"]));

    // B left 1 s, the gap before C stays 1 s, D left 1 s.
    expect(["a", "c", "e"].map((id) => startOf(next, id))).toEqual([0, 2, 3]);
  });

  it("counts time two deleted clips share only once", () => {
    const project = cut({
      clips: [
        makeClip("shot", "v1", 0, 4),
        makeClip("words", "v2", 1, 2),
        makeClip("next", "v1", 4, 2),
      ],
    });

    expect(startOf(ok(deleteAndClose(project, ["shot", "words"])), "next")).toBe(0);
  });

  it("joins the neighbors of a clip that dissolved into both", () => {
    const first = ok(addDissolve(cut(), "one", 0.5));
    const both = ok(addDissolve(first, "two", 0.5));

    const next = ok(deleteAndClose(both, ["two"]));

    expect(next.transitions).toHaveLength(0);
    expect(startOf(next, "three")).toBeCloseTo(2);
  });

  it("closes the time of sound that is deleted on its own", () => {
    const project = cut({
      clips: [
        makeClip("one", "a1", 0, 2, sound),
        makeClip("two", "a1", 2, 2, sound),
        makeClip("three", "a1", 4, 2, sound),
      ],
    });

    const next = ok(deleteAndClose(project, ["one"]));

    expect([startOf(next, "two"), startOf(next, "three")]).toEqual([0, 2]);
  });

  it("is refused on a locked track and without a clip", () => {
    const locked = cut({
      tracks: [
        makeTrack("v1", "video", { locked: true }),
        makeTrack("a1", "audio"),
        makeTrack("a2", "audio"),
      ],
    });
    expect(deleteAndClose(locked, ["one"]).error).toMatch(/V1 is locked/);
    expect(deleteAndClose(cut(), []).error).toMatch(/Select a clip/);
  });
});
