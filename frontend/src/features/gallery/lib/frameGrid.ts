/** Assumed rate when the probe reports none; nothing in the browser reports a video's own. */
export const FALLBACK_FPS = 30;

/** Matches backend/video_edit.py: past this a probe is reading a broken header, not a rate. */
const MAX_PLAUSIBLE_FPS = 1000;

/** Frame `k` spans `[k * fd, (k + 1) * fd)`; trim points are boundaries. */
export function frameDurationFor(frameRate: number | null | undefined): number {
  const usable =
    frameRate != null &&
    Number.isFinite(frameRate) &&
    frameRate > 0 &&
    frameRate <= MAX_PLAUSIBLE_FPS;
  return 1 / (usable ? frameRate : FALLBACK_FPS);
}

export function frameIndexAt(time: number, fd: number): number {
  if (!Number.isFinite(time) || time <= 0) return 0;
  return Math.floor(time / fd);
}

/** When the frame at a moment starts: a seek rests in the middle of its frame. */
export function frameStartTime(time: number, fd: number): number {
  return fd > 0 ? frameIndexAt(time, fd) * fd : time;
}

/** Where to seek for the frame before or after the one at `time`: its middle. */
export function steppedFrameTime(
  time: number,
  direction: -1 | 1,
  fd: number,
  duration: number,
): number {
  const last = Math.max(0, Math.ceil(duration / fd - 1e-3) - 1);
  return (Math.min(last, Math.max(0, frameIndexAt(time, fd) + direction)) + 0.5) * fd;
}

export function snapToFrame(time: number, fd: number): number {
  if (!Number.isFinite(time)) return 0;
  return Math.round(time / fd) * fd;
}
