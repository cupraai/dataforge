import { useEffect, useState, useSyncExternalStore } from "react";
import type {
  MediaProblem,
  PreviewEngine,
  PreviewFidelity,
} from "@/features/videoEditor/lib/previewEngine";

/** Readouts redraw a few times a second; the line moves without React. */
const READOUT_INTERVAL_MS = 100;

export function usePlayheadTime(engine: PreviewEngine): number {
  const [time, setTime] = useState(engine.currentTime);
  useEffect(() => {
    let last = 0;
    let trailing = 0;
    const unsubscribe = engine.subscribe((next) => {
      window.clearTimeout(trailing);
      const now = performance.now();
      if (!engine.isPlaying || now - last >= READOUT_INTERVAL_MS) {
        last = now;
        setTime(next);
      } else {
        trailing = window.setTimeout(() => setTime(engine.currentTime), READOUT_INTERVAL_MS);
      }
    });
    return () => {
      window.clearTimeout(trailing);
      unsubscribe();
    };
  }, [engine]);
  return time;
}

export function useEnginePlaying(engine: PreviewEngine): { playing: boolean; waiting: boolean } {
  const playing = useSyncExternalStore(
    (listener) => engine.subscribeState(listener),
    () => engine.isPlaying,
  );
  const waiting = useSyncExternalStore(
    (listener) => engine.subscribeState(listener),
    () => engine.isWaiting,
  );
  return { playing, waiting };
}

/** How fast the engine plays: 1, or more while shuttling, and below 0 backward. */
export function usePlaybackRate(engine: PreviewEngine): number {
  return useSyncExternalStore(
    (listener) => engine.subscribeState(listener),
    () => engine.playbackRate,
  );
}

export function useMediaProblems(engine: PreviewEngine): MediaProblem[] {
  return useSyncExternalStore(
    (listener) => engine.subscribeState(listener),
    () => engine.mediaProblems,
  );
}

export function usePreviewFidelity(engine: PreviewEngine): PreviewFidelity {
  return useSyncExternalStore(
    (listener) => engine.subscribeState(listener),
    () => engine.previewFidelity,
  );
}
