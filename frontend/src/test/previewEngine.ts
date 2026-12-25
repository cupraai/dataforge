import type { PreviewEngine } from "@/features/videoEditor/lib/previewEngine";

const unsubscribe = () => () => undefined;

/** An engine standing still at ``time`` that draws nothing, for components that only read it. */
export function stubPreviewEngine({
  time = 0,
  ...overrides
}: { time?: number } & Partial<PreviewEngine> = {}): PreviewEngine {
  return {
    currentTime: time,
    duration: 0,
    isPlaying: false,
    isWaiting: false,
    playbackRate: 1,
    picture: null,
    mediaProblems: [],
    previewFidelity: { adjustUnavailable: false, adjustReduced: false },
    subscribe: unsubscribe,
    subscribeState: unsubscribe,
    subscribeDraw: unsubscribe,
    sourcePicture: () => null,
    readMeter: () => null,
    readTrackMeter: () => null,
    attach: () => undefined,
    seek: () => undefined,
    scrub: () => undefined,
    pause: () => undefined,
    toggle: () => undefined,
    ...overrides,
  } as unknown as PreviewEngine;
}
