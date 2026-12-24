import { useEffect, useState, type RefObject } from "react";
import { frameStartTime } from "@/features/gallery/lib/frameGrid";
import { outputTime } from "@/features/gallery/lib/videoEdit";
import { formatTimePosition } from "@/shared/lib/format";

interface EditorPlaybackTimeProps {
  mediaRef: RefObject<HTMLMediaElement | null>;
  playing: boolean;
  /** Where the playhead rests; it does not follow playback. */
  playheadTime: number;
  speed: number;
  /** Reads the start of the frame on screen; sound has no frames. */
  frameDuration?: number;
}

/** The time at the playhead. It follows playback on its own, so the editor renders no frame. */
export function EditorPlaybackTime({
  mediaRef,
  playing,
  playheadTime,
  speed,
  frameDuration = 0,
}: EditorPlaybackTimeProps) {
  const [playedTime, setPlayedTime] = useState<number | null>(null);

  useEffect(() => {
    if (!playing) return;
    const tick = () => {
      const media = mediaRef.current;
      if (media) setPlayedTime(media.currentTime);
      frame = requestAnimationFrame(tick);
    };
    let frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      setPlayedTime(null);
    };
  }, [mediaRef, playing]);

  const seconds = playing && playedTime !== null ? playedTime : playheadTime;
  return (
    <span className="editor__time">
      {formatTimePosition(outputTime(frameStartTime(seconds, frameDuration), speed))}
    </span>
  );
}
