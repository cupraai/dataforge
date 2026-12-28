/** Cross-dissolves: one is as long as its clips overlap, so changing it slides what follows. */
import { newId } from "@/shared/lib/newId";
import type { VideoProjectTransition } from "@/shared/types";
import { shiftLater } from "./ripple";
import {
  clipEnd,
  findTransition,
  finish,
  isVisualClip,
  lockedMessage,
  lockedTrackOf,
  shortestClip,
  snapToFrame,
  nextNeighbour,
  withLinked,
  type Clip,
  type EditResult,
  type Project,
} from "./timeline";

export const DEFAULT_DISSOLVE_SECONDS = 1;

/** Puts the incoming clip at ``start`` with what follows it, or alone where that has no room. */
function slideIncoming(
  project: Project,
  outgoing: Clip,
  incoming: Clip,
  start: number,
): EditResult {
  const by = start - incoming.start;
  const together = shiftLater(project, {
    from: incoming.start,
    by,
    tracks: [incoming.track_id],
    joined: withLinked(project, [outgoing.id, incoming.id]),
  });
  if (together.project) return together;
  const ids = withLinked(project, [incoming.id]);
  return finish({
    ...project,
    clips: project.clips.map((clip) =>
      ids.has(clip.id) ? { ...clip, start: clip.start + by } : clip,
    ),
  });
}

function sidesOf(project: Project, transitionId: string) {
  const transition = project.transitions.find((item) => item.id === transitionId);
  const outgoing = project.clips.find((clip) => clip.id === transition?.from_clip_id);
  const incoming = project.clips.find((clip) => clip.id === transition?.to_clip_id);
  return transition && outgoing && incoming ? { transition, outgoing, incoming } : null;
}

/** Joins a clip to the next on its track; the overlap is real footage from both. */
export function addDissolve(
  project: Project,
  clipId: string,
  seconds = DEFAULT_DISSOLVE_SECONDS,
): EditResult & { transitionId?: string } {
  const outgoing = project.clips.find((clip) => clip.id === clipId);
  if (!outgoing || !isVisualClip(outgoing)) return { error: "Select a clip on a video track." };
  const incoming = nextNeighbour(project, outgoing);
  if (!incoming) return { error: "A dissolve needs a following clip on the same track." };
  if (findTransition(project, incoming.id).some((t) => t.to_clip_id === incoming.id)) {
    return { error: "Those clips already dissolve into each other." };
  }
  const locked = lockedTrackOf(project, withLinked(project, [outgoing.id, incoming.id]));
  if (locked) return { error: lockedMessage(locked) };
  const overlap = Math.min(seconds, outgoing.duration / 2, incoming.duration / 2);
  const transition: VideoProjectTransition = {
    id: newId(),
    from_clip_id: outgoing.id,
    to_clip_id: incoming.id,
  };
  const joined = { ...project, transitions: [...project.transitions, transition] };
  const start = snapToFrame(clipEnd(outgoing) - overlap, project.frame_rate);
  const result = slideIncoming(joined, outgoing, incoming, start);
  return result.project
    ? { project: result.project, transitionId: transition.id }
    : { error: `The incoming clip cannot move back over the outgoing one: ${result.error}` };
}

export function setDissolveDuration(
  project: Project,
  transitionId: string,
  seconds: number,
): EditResult {
  const sides = sidesOf(project, transitionId);
  if (!sides) return { error: "That dissolve is gone." };
  const { outgoing, incoming } = sides;
  const locked = lockedTrackOf(project, withLinked(project, [incoming.id]));
  if (locked) return { error: lockedMessage(locked) };
  const shortest = shortestClip(project);
  const longest = Math.min(outgoing.duration, incoming.duration) - shortest;
  const overlap = Math.max(shortest, Math.min(seconds, longest));
  const start = snapToFrame(clipEnd(outgoing) - overlap, project.frame_rate);
  const result = slideIncoming(project, outgoing, incoming, start);
  if (result.project && !result.project.transitions.some((t) => t.id === transitionId)) {
    return { error: "The dissolve cannot be that long." };
  }
  return result;
}

/** Turns the dissolve back into a cut: the two clips just meet again. */
export function removeDissolve(project: Project, transitionId: string): EditResult {
  const transition = project.transitions.find((item) => item.id === transitionId);
  if (!transition) return { error: "That dissolve is gone." };
  const without = {
    ...project,
    transitions: project.transitions.filter((item) => item !== transition),
  };
  const sides = sidesOf(project, transitionId);
  if (!sides) return finish(without);
  const locked = lockedTrackOf(project, withLinked(project, [sides.incoming.id]));
  if (locked) return { error: lockedMessage(locked) };
  const result = slideIncoming(without, sides.outgoing, sides.incoming, clipEnd(sides.outgoing));
  return result.error
    ? { error: `The clip after the dissolve has no room to move back: ${result.error}` }
    : result;
}
