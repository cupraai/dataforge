/** Taking empty time out of the timeline, whether it is there already or a clip leaves it. */
import { shiftLaterOrAlone, type NotedResult } from "./ripple";
import {
  clipEnd,
  deleteClips,
  EPSILON,
  isVisualClip,
  withLinked,
  type Clip,
  type Project,
  type TimeRange,
} from "./timeline";

/** Empty time on one track, up to the clip that ends it. */
export interface Gap extends TimeRange {
  trackId: string;
}

/** The gap of a track around ``time``; null inside a clip or after the last one. */
export function gapAt(project: Project, trackId: string, time: number): Gap | null {
  let start = 0;
  let end = Infinity;
  for (const clip of project.clips) {
    if (clip.track_id !== trackId) continue;
    if (clipEnd(clip) <= time + EPSILON) start = Math.max(start, clipEnd(clip));
    else if (clip.start > time + EPSILON) end = Math.min(end, clip.start);
    else return null;
  }
  return end !== Infinity && end - start > EPSILON ? { trackId, start, end } : null;
}

/** Whether ``gap`` is still there as it was chosen. */
export function isGap(project: Project, gap: Gap): boolean {
  const now = gapAt(project, gap.trackId, (gap.start + gap.end) / 2);
  return (
    now !== null &&
    Math.abs(now.start - gap.start) < EPSILON &&
    Math.abs(now.end - gap.end) < EPSILON
  );
}

/** Moves what follows the gap up to where it began. */
export function closeGap(project: Project, gap: Gap): NotedResult {
  if (!isGap(project, gap)) return { error: "That gap is gone." };
  return shiftLaterOrAlone(project, {
    from: gap.end,
    by: gap.start - gap.end,
    tracks: [gap.trackId],
  });
}

/** The time only ``clip`` holds: a dissolve or crossfade also belongs to its neighbor. */
function ownSpan(project: Project, clip: Clip, removed: ReadonlySet<string>): TimeRange {
  let start = clip.start;
  let end = clipEnd(clip);
  for (const other of project.clips) {
    if (other.track_id !== clip.track_id || removed.has(other.id)) continue;
    if (other.start < clip.start) start = Math.max(start, clipEnd(other));
    else end = Math.min(end, other.start);
  }
  return { start, end };
}

/** Spans in time order, those that touch or overlap made one. */
function mergeSpans(spans: TimeRange[]): TimeRange[] {
  const merged: TimeRange[] = [];
  for (const span of [...spans].sort((a, b) => a.start - b.start)) {
    const last = merged.at(-1);
    if (last && span.start <= last.end + EPSILON) last.end = Math.max(last.end, span.end);
    else merged.push({ ...span });
  }
  return merged;
}

/** Deletes the clips and what is linked to them, and moves the rest up into their time. */
export function deleteAndClose(project: Project, ids: Iterable<string>): NotedResult {
  const chosen = withLinked(project, ids);
  const deleted = deleteClips(project, chosen);
  if (!deleted.project) return deleted;

  const gone = project.clips.filter((clip) => chosen.has(clip.id));
  // The picture sets the time; sound that runs longer than it does not hold the cut open.
  const pictures = gone.filter(isVisualClip);
  const spans = mergeSpans(
    (pictures.length > 0 ? pictures : gone).map((clip) => ownSpan(project, clip, chosen)),
  );
  const tracks = new Set(gone.map((clip) => clip.track_id));
  let current = deleted.project;
  let note: string | undefined;
  for (const span of spans.reverse()) {
    const by = span.start - span.end;
    if (by > -EPSILON) continue;
    const result = shiftLaterOrAlone(current, { from: span.end, by, tracks });
    if (!result.project) return result;
    current = result.project;
    note ??= result.note;
  }
  return { project: current, note };
}
