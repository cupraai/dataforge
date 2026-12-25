import { describe, expect, it } from "vite-plus/test";
import { makeClip, makeProject, makeSource, makeTrack } from "@/test/videoProject";
import { addDissolve, removeDissolve, setDissolveDuration } from "./dissolves";
import { moveClips, transitionOverlap, type Clip, type Project } from "./timeline";

const film = { source_id: "film" } as const;

/** Two 4 s shots with their sound, a still behind them, and a title above the still. */
function shots(patch: Partial<Project> = {}): Project {
  return makeProject({
    sources: [
      makeSource("film", "film.mp4", "video", { duration: 20 }),
      makeSource("still", "still.png", "image"),
    ],
    clips: [
      makeClip("one", "v1", 0, 4, { ...film, kind: "video", link_id: "l1" }),
      makeClip("one-sound", "a1", 0, 4, { ...film, kind: "audio", link_id: "l1" }),
      makeClip("two", "v1", 4, 4, { ...film, kind: "video", link_id: "l2" }),
      makeClip("two-sound", "a1", 4, 4, { ...film, kind: "audio", link_id: "l2" }),
      makeClip("three", "v1", 8, 2),
      makeClip("words", "v2", 8.5, 1),
    ],
    ...patch,
  });
}

const startOf = (project: Project, id: string) =>
  (project.clips.find((clip) => clip.id === id) as Clip).start;

function ok(result: { project?: Project; error?: string }): Project {
  if (!result.project) throw new Error(result.error);
  return result.project;
}

describe("dissolves", () => {
  it("slides the incoming clip, its sound and what follows back over the outgoing one", () => {
    const joined = ok(addDissolve(shots(), "one", 1));

    expect(startOf(joined, "two")).toBe(3);
    expect(startOf(joined, "two-sound")).toBe(3);
    // No gap opens behind the dissolve, on this track or on one in sync with it.
    expect(startOf(joined, "three")).toBe(7);
    expect(startOf(joined, "words")).toBe(7.5);
    expect(transitionOverlap(joined, joined.transitions[0])).toBe(1);
  });

  it("gets longer and shorter between clips that touch on both sides", () => {
    const joined = ok(addDissolve(shots(), "one", 1));
    const id = joined.transitions[0].id;

    const longer = ok(setDissolveDuration(joined, id, 2));
    expect([startOf(longer, "two"), startOf(longer, "three")]).toEqual([2, 6]);

    const shorter = ok(setDissolveDuration(joined, id, 0.5));
    expect([startOf(shorter, "two"), startOf(shorter, "three")]).toEqual([3.5, 7.5]);
  });

  it("keeps what follows on whole frames, whatever length is asked for", () => {
    const joined = ok(addDissolve(shots(), "one", 0.777));
    const id = joined.transitions[0].id;

    for (const project of [joined, ok(setDissolveDuration(joined, id, 1.2345))]) {
      for (const clip of ["two", "three"]) {
        const frames = startOf(project, clip) * project.frame_rate;
        expect(frames).toBeCloseTo(Math.round(frames), 6);
      }
    }
  });

  it("moves only the incoming clip where what follows has no room", () => {
    const base = shots();
    // The words after 8 s would run into the ones that stay.
    const crowded = {
      ...base,
      clips: [...base.clips, makeClip("held", "v2", 3, 5.5)],
    };

    const joined = ok(addDissolve(crowded, "one", 1));

    expect(startOf(joined, "two")).toBe(3);
    expect(startOf(joined, "three")).toBe(8);
    expect(startOf(joined, "words")).toBe(8.5);
  });

  it("leaves a track with sync lock off alone", () => {
    const project = shots({
      tracks: [
        makeTrack("v2", "video", { sync_lock: false }),
        makeTrack("v1", "video"),
        makeTrack("a1", "audio"),
      ],
    });

    expect(startOf(ok(addDissolve(project, "one", 1)), "words")).toBe(8.5);
  });

  it("disappears when the clips are pulled apart", () => {
    const joined = ok(addDissolve(shots(), "one", 1));
    const last = ok(moveClips(joined, { ids: ["three"], delta: 6 }));

    expect(ok(moveClips(last, { ids: ["two"], delta: 2 })).transitions).toHaveLength(0);
  });

  it("can be removed, which brings the clips back end to end", () => {
    const joined = ok(addDissolve(shots(), "one", 1));

    const removed = ok(removeDissolve(joined, joined.transitions[0].id));

    expect(removed.transitions).toHaveLength(0);
    expect(["two", "two-sound", "three", "words"].map((id) => startOf(removed, id))).toEqual([
      4, 4, 8, 8.5,
    ]);
  });

  it("changes nothing on a locked track", () => {
    const joined = ok(addDissolve(shots(), "one"));
    const { id } = joined.transitions[0];
    const lock = (track: string) => ({
      ...joined,
      tracks: joined.tracks.map((item) => ({ ...item, locked: item.id === track })),
    });

    // The picture's own track, and the one its linked sound moves on.
    for (const [track, name] of [
      ["v1", /V1 is locked/],
      ["a1", /A1 is locked/],
    ] as const) {
      expect(setDissolveDuration(lock(track), id, 2).error).toMatch(name);
      expect(removeDissolve(lock(track), id).error).toMatch(name);
    }
  });

  it("says why two clips cannot dissolve", () => {
    expect(addDissolve(shots(), "three").error).toMatch(/following clip/);
    expect(addDissolve(shots(), "one-sound").error).toMatch(/video track/);
    const joined = ok(addDissolve(shots(), "one"));
    expect(addDissolve(joined, "one").error).toMatch(/already dissolve/);
  });
});
