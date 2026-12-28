import {
  emptyHistoryStack,
  pushHistoryStep,
  redoHistoryStep,
  undoHistoryStep,
  type HistoryStack,
} from "@/entities/edit/historyCore";

export const HISTORY_LIMIT = 200;

/**
 * Undo by whole-project snapshots, so every edit is undoable without its own inverse.
 * No-op commits record nothing; a gesture settles as one step; dev freezes snapshots.
 */
export interface ProjectHistory<Project> extends HistoryStack<Project> {
  present: Project;
  /** Where the gesture being previewed started; null when none is. */
  gestureBase: Project | null;
}

export function startHistory<Project>(project: Project): ProjectHistory<Project> {
  return { ...emptyHistoryStack<Project>(), present: freezeInDev(project), gestureBase: null };
}

/** The project as it stands once any gesture in progress is set aside: what saves write. */
export function settledProject<Project>(history: ProjectHistory<Project>): Project {
  return history.gestureBase ?? history.present;
}

export function previewEdit<Project>(
  history: ProjectHistory<Project>,
  next: Project,
): ProjectHistory<Project> {
  return {
    ...history,
    present: freezeInDev(next),
    gestureBase: history.gestureBase ?? history.present,
  };
}

export function commitEdit<Project>(
  history: ProjectHistory<Project>,
  next: Project,
): ProjectHistory<Project> {
  const before = settledProject(history);
  if (sameValue(next, before)) return { ...history, present: before, gestureBase: null };
  return {
    ...pushHistoryStep(history, before, HISTORY_LIMIT),
    present: freezeInDev(next),
    gestureBase: null,
  };
}

export function settleGesture<Project>(history: ProjectHistory<Project>): ProjectHistory<Project> {
  return history.gestureBase ? commitEdit(history, history.present) : history;
}

export function undoEdit<Project>(history: ProjectHistory<Project>): ProjectHistory<Project> {
  const settled = settleGesture(history);
  const transition = undoHistoryStep(settled, settled.present, { futureOrder: "queue" });
  if (!transition) return settled;
  return {
    ...transition.stack,
    present: transition.value,
    gestureBase: null,
  };
}

export function redoEdit<Project>(history: ProjectHistory<Project>): ProjectHistory<Project> {
  const settled = settleGesture(history);
  const transition = redoHistoryStep(settled, settled.present, { futureOrder: "queue" });
  if (!transition) return settled;
  return {
    ...transition.stack,
    present: transition.value,
    gestureBase: null,
  };
}

/** A fact, not an edit, applied to every snapshot so undo ignores it. */
export function amendAll<Project>(
  history: ProjectHistory<Project>,
  update: (project: Project) => Project,
): ProjectHistory<Project> {
  const each = (project: Project) => freezeInDev(update(project));
  return {
    past: history.past.map(each),
    present: each(history.present),
    future: history.future.map(each),
    gestureBase: history.gestureBase === null ? null : each(history.gestureBase),
  };
}

export function canUndo<Project>(history: ProjectHistory<Project>): boolean {
  return history.past.length > 0 || history.gestureBase !== null;
}

export function canRedo<Project>(history: ProjectHistory<Project>): boolean {
  return history.future.length > 0;
}

/** Structural equality of JSON-shaped values; shared subtrees return early by identity. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const aKeys = Object.keys(a);
  if (aKeys.length !== Object.keys(b).length) return false;
  return aKeys.every(
    (key) =>
      Object.hasOwn(b, key) &&
      sameValue((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
  );
}

function freezeInDev<T>(value: T): T {
  if (import.meta.env.DEV) freezeDeep(value);
  return value;
}

/** Stops at frozen objects: they were frozen whole, and snapshots share most of their tree. */
function freezeDeep(value: unknown): void {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) return;
  Object.freeze(value);
  for (const child of Object.values(value)) freezeDeep(child);
}
