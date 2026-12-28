import { useCallback, useState } from "react";
import {
  emptyHistoryStack,
  pushHistoryStep,
  redoHistoryStep,
  undoHistoryStep,
  type HistoryStack,
} from "@/entities/edit/historyCore";
import { useChanged } from "@/shared/hooks/useChanged";
import { gestureNow } from "@/shared/lib/gestureClock";

/** Changes closer together than this are one gesture, as are all of one drag. */
export const DRAFT_GESTURE_MS = 500;

/** Steps kept; the oldest fall off first. */
const HISTORY_LIMIT = 50;

interface Track<D> extends HistoryStack<D> {
  /** The draft the history last saw. */
  last: D;
  /** When it last changed, to fold a gesture's changes into one step. */
  at: number;
  /** A draft set by undo or redo, which must not be recorded as a new step. */
  restoring: D | null;
}

function fresh<D>(draft: D): Track<D> {
  return { ...emptyHistoryStack<D>(), last: draft, at: 0, restoring: null };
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
  now: () => number = gestureNow,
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
      const nextStack = startsStep
        ? pushHistoryStep(track, track.last, HISTORY_LIMIT)
        : { past: track.past, future: [] };
      setTrack({
        ...nextStack,
        last: draft,
        at,
        restoring: null,
      });
    }
  }

  const undo = useCallback(() => {
    const transition = undoHistoryStep(track, track.last);
    if (!transition) return false;
    setTrack({
      ...transition.stack,
      last: track.last,
      at: 0,
      restoring: transition.value,
    });
    setDraft(transition.value);
    return true;
  }, [setDraft, track]);

  const redo = useCallback(() => {
    const transition = redoHistoryStep(track, track.last);
    if (!transition) return false;
    setTrack({
      ...transition.stack,
      last: track.last,
      at: 0,
      restoring: transition.value,
    });
    setDraft(transition.value);
    return true;
  }, [setDraft, track]);

  return { undo, redo, canUndo: track.past.length > 0, canRedo: track.future.length > 0 };
}
