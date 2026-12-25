/** Moving what comes later, which every ripple edit does; each returns a project or why not. */
import {
  clipEnd,
  clipLabel,
  EPSILON,
  finish,
  lockedTrackOf,
  rippleScope,
  trackById,
  withLinked,
  type EditResult,
  type Project,
} from "./timeline";

/** An edit that also has something to say, such as what it left alone. */
export type NotedResult = EditResult & { note?: string };

/** Every pair of clips on one track that overlaps, keyed by their ids. */
function overlappingPairs(project: Project): Set<string> {
  const pairs = new Set<string>();
  for (const track of project.tracks) {
    const clips = project.clips
      .filter((clip) => clip.track_id === track.id)
      .sort((a, b) => a.start - b.start);
    for (let index = 0; index < clips.length; index += 1) {
      for (let later = index + 1; later < clips.length; later += 1) {
        if (clips[later].start >= clipEnd(clips[index]) - EPSILON) break;
        pairs.add([clips[index].id, clips[later].id].sort().join("|"));
      }
    }
  }
  return pairs;
}

/**
 * Pushing clips must never overlap: audio would quietly become a crossfade. Clips in ``joined``
 * may, as the two sides of a dissolve do.
 */
export function pushedTogether(
  before: Project,
  after: Project,
  joined: ReadonlySet<string> = new Set(),
): string | null {
  const existing = overlappingPairs(before);
  for (const pair of overlappingPairs(after)) {
    if (existing.has(pair)) continue;
    const ids = pair.split("|");
    if (ids.every((id) => joined.has(id))) continue;
    const [first, second] = ids.map((id) => after.clips.find((clip) => clip.id === id));
    if (!first || !second) continue;
    const name = trackById(after, first.track_id)?.name ?? "a track";
    return `The ripple would push ${clipLabel(after, first)} and ${clipLabel(after, second)} together on ${name}. Make room there, or turn off sync lock on ${name} to leave it alone.`;
  }
  return null;
}

interface Shift {
  /** What starts here or later moves. */
  from: number;
  by: number;
  /** The tracks being edited, which move whatever their sync lock says. */
  tracks: Iterable<string>;
  /** Leaves every other track where it is. */
  alone?: boolean;
  /** Clips that may come to overlap each other. */
  joined?: ReadonlySet<string>;
}

/** Moves later clips on the edited and the sync-locked tracks, and what is linked to them. */
export function shiftLater(
  project: Project,
  { from, by, tracks, alone, joined }: Shift,
): EditResult {
  const edited = new Set(tracks);
  const scope = alone
    ? new Set(project.clips.filter((clip) => edited.has(clip.track_id)).map((clip) => clip.id))
    : rippleScope(project, edited);
  const later = withLinked(
    project,
    project.clips
      .filter((clip) => scope.has(clip.id) && clip.start >= from - EPSILON)
      .map((clip) => clip.id),
  );
  const locked = lockedTrackOf(project, later);
  if (locked) {
    return {
      error: `The ripple would move clips on ${locked.name}, which is locked. Unlock it, or turn off its sync lock.`,
    };
  }
  const next = {
    ...project,
    clips: project.clips.map((clip) =>
      later.has(clip.id) ? { ...clip, start: Math.max(0, clip.start + by) } : clip,
    ),
  };
  const problem = pushedTogether(project, next, joined);
  return problem ? { error: problem } : finish(next);
}

/** `shiftLater`, falling back to the edited tracks when another one is in the way. */
export function shiftLaterOrAlone(project: Project, shift: Shift): NotedResult {
  const wide = shiftLater(project, shift);
  if (wide.project) return wide;
  const own = shiftLater(project, { ...shift, alone: true });
  if (!own.project) return wide;
  return {
    project: own.project,
    note: "Only its own tracks moved: another track is locked or has no room.",
  };
}
