/**
 * Pure snapshot undo/redo stack shared by single-file edit drafts and the timeline editor.
 * Callers own gesture grouping, limits, equality checks, and persistence.
 */
export interface HistoryStack<T> {
  past: readonly T[];
  future: readonly T[];
}

export function emptyHistoryStack<T>(): HistoryStack<T> {
  return { past: [], future: [] };
}

export function pushHistoryStep<T>(
  stack: HistoryStack<T>,
  previous: T,
  limit: number,
): HistoryStack<T> {
  return {
    past: [...stack.past, previous].slice(-limit),
    future: [],
  };
}

export interface HistoryTransition<T> {
  stack: HistoryStack<T>;
  value: T;
}

/** Moves backward one step; returns `null` when `past` is empty. */
export function undoHistoryStep<T>(
  stack: HistoryStack<T>,
  current: T,
  options: { futureOrder?: "stack" | "queue" } = {},
): HistoryTransition<T> | null {
  const previous = stack.past.at(-1);
  if (previous === undefined) return null;
  const futureOrder = options.futureOrder ?? "stack";
  return {
    stack: {
      past: stack.past.slice(0, -1),
      future: futureOrder === "queue" ? [current, ...stack.future] : [...stack.future, current],
    },
    value: previous,
  };
}

/** Moves forward one step; returns `null` when `future` is empty. */
export function redoHistoryStep<T>(
  stack: HistoryStack<T>,
  current: T,
  options: { futureOrder?: "stack" | "queue" } = {},
): HistoryTransition<T> | null {
  const futureOrder = options.futureOrder ?? "stack";
  const next = futureOrder === "queue" ? stack.future[0] : stack.future.at(-1);
  if (next === undefined) return null;
  return {
    stack: {
      past: [...stack.past, current],
      future: futureOrder === "queue" ? stack.future.slice(1) : stack.future.slice(0, -1),
    },
    value: next,
  };
}
