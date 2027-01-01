/** Width by height, as the edit footer and the save notice show a size. */
export function formatDimensions(width: number, height: number): string {
  return `${width} × ${height}`;
}

export function formatMegapixels(width: number, height: number): string {
  const mp = (width * height) / 1_000_000;
  if (mp < 1) return `${mp.toFixed(2)} MP`;
  if (mp < 100) return `${mp.toFixed(1)} MP`;
  return `${Math.round(mp)} MP`;
}

/** Megapixels of the one file being looked at, always with two decimals. */
export function formatMegapixelsPrecise(width: number, height: number): string {
  return `${((width * height) / 1_000_000).toFixed(2)} MP`;
}

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export function formatCount(count: number): string {
  return String(Math.round(count)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function parseDate(isoDate: string): Date | null {
  const timestamp = Date.parse(isoDate);
  return Number.isNaN(timestamp) ? null : new Date(timestamp);
}

function calendarDate(date: Date): string {
  return `${MONTH_NAMES[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`;
}

function clockTime(date: Date): string {
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}

export function formatModifiedAt(isoDate: string): string | null {
  const date = parseDate(isoDate);
  return date ? `${calendarDate(date)}, ${clockTime(date)}` : null;
}

/** Day and month, e.g. ``19 Dec``, where the year goes without saying. */
export function formatShortDate(isoDate: string | null | undefined): string {
  const date = isoDate ? parseDate(isoDate) : null;
  return date?.toLocaleDateString("en-GB", { day: "numeric", month: "short" }) ?? "";
}

/** Local time of day, e.g. ``14:05``. */
export function formatClockTime(isoDate: string): string | null {
  const date = parseDate(isoDate);
  return date ? clockTime(date) : null;
}

/** ``Today``, ``Yesterday`` or the local calendar date, e.g. ``Mar 15, 2026``. */
export function formatDayLabel(isoDate: string, nowMs = Date.now()): string | null {
  const date = parseDate(isoDate);
  if (!date) return null;

  const now = new Date(nowMs);
  if (date.toDateString() === now.toDateString()) return "Today";
  now.setDate(now.getDate() - 1);
  if (date.toDateString() === now.toDateString()) return "Yesterday";
  return calendarDate(date);
}

const RELATIVE_STEPS: ReadonlyArray<[string, number]> = [
  ["second", 60],
  ["minute", 60],
  ["hour", 24],
  ["day", 7],
];

export function formatRelativeTime(isoDate: string, nowMs = Date.now()): string | null {
  const timestamp = Date.parse(isoDate);
  if (Number.isNaN(timestamp)) return null;

  let elapsed = (nowMs - timestamp) / 1000;
  if (elapsed < 45) return "just now";

  for (const [unit, span] of RELATIVE_STEPS) {
    if (Math.abs(elapsed) < span) {
      const count = Math.round(elapsed);
      if (unit === "day" && count === 1) return "yesterday";
      return `${count} ${unit}${count === 1 ? "" : "s"} ago`;
    }
    elapsed /= span;
  }

  return formatModifiedAt(isoDate);
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

/**
 * Rough token count for the caption and prompt editors. Deliberately not a real tokenizer.
 */
export function estimateTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return Math.max(countWords(trimmed), Math.ceil(trimmed.length / 4));
}

/** Finite positive seconds, or ``null`` when the listing had no length. */
export function durationSeconds(seconds: number | null | undefined): number | null {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return null;
  return seconds;
}

/** Length on a clock, ``m:ss`` or ``h:mm:ss``, also under a minute. */
export function formatClockDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = String(total % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${secs}` : `${minutes}:${secs}`;
}

function formatLength(seconds: number | null | undefined, digits: number): string {
  const value = durationSeconds(seconds);
  if (value == null) return "";
  // Rounded first, so 59.96 s reads as a minute and never as "60.0 s".
  const text = value.toFixed(digits);
  return Number(text) < 60 ? `${text} s` : formatClockDuration(value);
}

/** Media length among many files: ``1.6 s`` under a minute, then ``m:ss`` or ``h:mm:ss``. */
export function formatDurationSeconds(seconds: number | null | undefined): string {
  return formatLength(seconds, 1);
}

/** Media length of the one file being looked at, e.g. ``1.63 s``. */
export function formatDurationPrecise(seconds: number | null | undefined): string {
  return formatLength(seconds, 2);
}

/** Video frame rate for Details, e.g. ``24 fps`` or ``29.97 fps``. */
export function formatFrameRate(fps: number | null | undefined): string {
  if (fps == null || !Number.isFinite(fps) || fps <= 0) return "";
  return `${Number(fps.toFixed(2))} fps`;
}

/** A point in a file, whose start is a time like any other; a length of zero is an unknown one. */
export function formatTimePosition(seconds: number): string {
  return formatDurationPrecise(seconds) || "0.00 s";
}

export function formatBytes(bytes: number): string {
  return `${formatBytesValue(bytes)} GB`;
}

const FILE_SIZE_UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

/** Per-file size; formatBytes is pinned to GB for disk capacity. */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";

  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < FILE_SIZE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }

  // Bytes are always whole; anything scaled keeps one decimal until it is large
  // enough that the fraction is noise.
  const decimals = unit === 0 || value >= 100 ? 0 : 1;
  return `${value.toFixed(decimals)} ${FILE_SIZE_UNITS[unit]}`;
}

/** Unitless counterpart of {@link formatBytes}, for "x / y GB" pairs. */
export function formatBytesValue(bytes: number): string {
  return String(Math.round(bytes / 1024 ** 3));
}
