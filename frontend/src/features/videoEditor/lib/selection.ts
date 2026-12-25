import { isGap, type Gap } from "./gaps";
import type { Project } from "./timeline";

/** What is chosen on the timeline: clips, or one dissolve, or one gap. */
export interface EditorSelection {
  clips: ReadonlySet<string>;
  transitionId: string | null;
  gap: Gap | null;
}

export const NOTHING_SELECTED: EditorSelection = {
  clips: new Set(),
  transitionId: null,
  gap: null,
};

export function clipSelection(ids: Iterable<string>): EditorSelection {
  return { ...NOTHING_SELECTED, clips: new Set(ids) };
}

export function isNothingSelected({ clips, transitionId, gap }: EditorSelection): boolean {
  return clips.size === 0 && transitionId === null && gap === null;
}

/** What is left of the choice after an edit or undo; the same object while all of it is. */
export function prunedSelection(selection: EditorSelection, project: Project): EditorSelection {
  const { clips, transitionId, gap } = selection;
  const ids = new Set(project.clips.map((clip) => clip.id));
  const kept = [...clips].filter((id) => ids.has(id));
  const dissolveGone =
    transitionId !== null && !project.transitions.some((item) => item.id === transitionId);
  const gapGone = gap !== null && !isGap(project, gap);
  if (kept.length === clips.size && !dissolveGone && !gapGone) return selection;
  return {
    clips: kept.length === clips.size ? clips : new Set(kept),
    transitionId: dissolveGone ? null : transitionId,
    gap: gapGone ? null : gap,
  };
}
