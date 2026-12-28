import { useEffect, useRef } from "react";

/** Two clips this close to each other play together. */
const TOGETHER_SECONDS = 0.08;

function play(video: HTMLVideoElement): void {
  // Refused before the page's first click, and cut short when the clip leaves.
  void Promise.resolve(video.play()).catch(() => undefined);
}

function follow(leader: HTMLVideoElement, other: HTMLVideoElement): () => void {
  const listeners = {
    play: () => {
      if (other.paused && !other.ended) play(other);
    },
    // A shorter clip waits on its last picture until the longer one is through.
    pause: () => {
      if (!leader.ended) other.pause();
    },
    seeked: () => {
      if (Math.abs(other.currentTime - leader.currentTime) > TOGETHER_SECONDS) {
        other.currentTime = leader.currentTime;
      }
      if (!leader.paused && other.paused) play(other);
    },
    ended: () => {
      if (!other.ended) return;
      for (const video of [leader, other]) {
        video.currentTime = 0;
        play(video);
      }
    },
  };
  const entries = Object.entries(listeners);
  for (const [name, listener] of entries) leader.addEventListener(name, listener);
  return () => {
    for (const [name, listener] of entries) leader.removeEventListener(name, listener);
  };
}

/** Lets two clips side by side start, stop and jump together; ``pair`` names the ones on show. */
export function useLinkedClips(pair: string) {
  const firstRef = useRef<HTMLVideoElement>(null);
  const secondRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const [first, second] = [firstRef.current, secondRef.current];
    if (!first || !second) return;
    const stops = [follow(first, second), follow(second, first)];
    return () => {
      for (const stop of stops) stop();
    };
  }, [pair]);
  return { firstRef, secondRef };
}
