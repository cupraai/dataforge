import { useCallback, useState } from "react";
import { useChanged } from "@/shared/hooks/useChanged";

/** Changes closer together than this are one gesture, such as one slider drag. */
export const DRAFT_GESTURE_MS = 500;

/** Steps kept; the oldest fall off first. */
const HISTORY_LIMIT = 50;

interface Track<D> {
  /** The draft the history last saw. */
  last: D;
  /** When it last changed, to fold a gesture's changes into one step. */
  at: number;
  past: D[];
  future: D[];
  /** A draft set by undo or redo, which must not be recorded as a new step. */
  restoring: D | null;
}

function fresh<D>(draft: D): Track<D> {
  return { last: draft, at: 0, past: [], future: [], restoring: null };
}

/**
 * Undo and redo over an editor's draft, by observing it: every setter is covered without
 * wrapping. History starts over for a new `scope` (null while the editor is not ready, which
 * records nothing) and whenever `baseline`, the stored edit, changes.
 */
export function useDraftHistory<D>(
  draft: D,
  setDraft: (draft: D) => void,
  scope: string | null,
  baseline: unknown,
  /** Injected: React's purity rule forbids `Date.now` called directly during render. */
  now: () => number = Date.now,
) {
  const [track, setTrack] = useState<Track<D>>(() => fresh(draft));
  const scopeChanged = useChanged(scope);
  const baselineChanged = useChanged(baseline);

  if (scopeChanged || baselineChanged || scope === null) {
    if (track.last !== draft || track.past.length > 0 || track.future.length > 0) {
      setTrack(fresh(draft));
    }
  } else if (draft !== track.last) {
    if (draft === track.restoring) {
      setTrack({ ...track, last: draft, restoring: null });
    } else {
      const at = now();
      const startsStep = at - track.at > DRAFT_GESTURE_MS;
      setTrack({
        last: draft,
        at,
        past: startsStep ? [...track.past, track.last].slice(-HISTORY_LIMIT) : track.past,
        future: [],
        restoring: null,
      });
    }
  }

  const undo = useCallback(() => {
    const previous = track.past.at(-1);
    if (previous === undefined) return false;
    setTrack({
      last: track.last,
      at: 0,
      past: track.past.slice(0, -1),
      future: [...track.future, track.last],
      restoring: previous,
    });
    setDraft(previous);
    return true;
  }, [setDraft, track]);

  const redo = useCallback(() => {
    const next = track.future.at(-1);
    if (next === undefined) return false;
    setTrack({
      last: track.last,
      at: 0,
      past: [...track.past, track.last],
      future: track.future.slice(0, -1),
      restoring: next,
    });
    setDraft(next);
    return true;
  }, [setDraft, track]);

  return { undo, redo, canUndo: track.past.length > 0, canRedo: track.future.length > 0 };
}
