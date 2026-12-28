/** Typed times (``HH:MM:SS:FF``, ``36f``, ``1.5s``, ``+12``), snapped to the frame grid. */
export function parseTimecode(text: string, frameRate: number, current = 0): number | null {
  const value = text.trim().toLowerCase();
  if (!value) return null;
  const perSecond = Math.max(1, Math.round(frameRate));
  const relative = /^([+-])\s*(\d+)$/.exec(value);
  if (relative) {
    const frames = Number(relative[2]) * (relative[1] === "-" ? -1 : 1);
    return Math.round(current * frameRate + frames) / frameRate;
  }
  const frames = /^(\d+)\s*f$/.exec(value);
  if (frames) return Number(frames[1]) / frameRate;
  const seconds = /^(\d+(?:\.\d+)?)\s*s$/.exec(value);
  if (seconds) return Math.round(Number(seconds[1]) * frameRate) / frameRate;
  const parts = value.split(":");
  if (parts.length < 2 || parts.length > 4 || parts.some((part) => !/^\d+$/.test(part))) {
    return null;
  }
  const [frame, ...rest] = parts.map(Number).reverse();
  if (frame >= perSecond) return null;
  const [secs = 0, minutes = 0, hours = 0] = rest;
  if (rest.length > 1 && secs >= 60) return null;
  if (rest.length > 2 && minutes >= 60) return null;
  const whole = hours * 3600 + minutes * 60 + secs;
  return (whole * perSecond + frame) / frameRate;
}

/** Plain seconds beside a frame timecode, e.g. ``2.92 s`` for ``00:00:02:22`` at 24 fps. */
export function formatClockSeconds(seconds: number): string {
  const hundredths = Math.round(Math.max(0, seconds) * 100);
  const secs = `${((hundredths % 6000) / 100).toFixed(2)} s`;
  const minutes = Math.floor(hundredths / 6000);
  if (minutes === 0) return secs;
  const hours = Math.floor(minutes / 60);
  return hours === 0 ? `${minutes} min ${secs}` : `${hours} h ${minutes % 60} min ${secs}`;
}

export function formatTimecode(seconds: number, frameRate?: number): string {
  const safe = Math.max(0, seconds);
  const two = (value: number) => String(value).padStart(2, "0");
  if (!frameRate) {
    return `${two(Math.floor(safe / 60))}:${two(Math.floor(safe % 60))}`;
  }
  const perSecond = Math.max(1, Math.round(frameRate));
  const frames = Math.round(safe * frameRate);
  const whole = Math.floor(frames / perSecond);
  const frame = frames - whole * perSecond;
  const minutes = Math.floor(whole / 60);
  const hours = Math.floor(minutes / 60);
  const rest = `${two(minutes % 60)}:${two(whole % 60)}:${two(frame)}`;
  return hours > 0 ? `${two(hours)}:${rest}` : rest;
}
