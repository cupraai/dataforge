import { ideogramIssues } from "@/entities/caption/ideogramCaption";
import type { CaptionSidecarExtension } from "@/shared/types";

/** JSON captions (Ideogram 4, MOSS-Image layouts) are one object, so only `{` opens one. */
export function isJsonCaption(
  text: string,
  extension: CaptionSidecarExtension | null | undefined,
): boolean {
  return extension === ".json" || text.trimStart().startsWith("{");
}

function lineAndColumn(text: string, position: number): string {
  const before = text.slice(0, position);
  const line = before.split("\n").length;
  const column = position - before.lastIndexOf("\n");
  return `line ${line}, column ${column}`;
}

/** Why the text does not parse, or `null` when it does or is blank. */
export function jsonCaptionError(text: string): string | null {
  if (text.trim() === "") return null;
  try {
    JSON.parse(text);
    return null;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const position = /\bat position (\d+)/.exec(message);
    const reason = message
      .replace(/ in JSON at position \d+.*$/s, "")
      .replace("end of JSON input", "end of input");
    return position ? `${reason} at ${lineAndColumn(text, Number(position[1]))}` : reason;
  }
}

/**
 * The line an editor shows under a JSON caption or prompt: why it does not parse, or what
 * Ideogram would read differently; `null` when there is nothing to say.
 */
export function jsonCaptionNote(text: string): string | null {
  const error = jsonCaptionError(text);
  if (error !== null) return `Invalid JSON: ${error}`;
  const [first, ...rest] = ideogramIssues(text);
  if (first === undefined) return null;
  const lowered = rest.map((issue) => issue.charAt(0).toLowerCase() + issue.slice(1));
  return `Ideogram: ${[first, ...lowered].join(", ")}`;
}

function layOut(value: unknown, depth: number): string {
  const inner = "  ".repeat(depth + 1);
  const outer = "  ".repeat(depth);
  if (Array.isArray(value)) {
    if (!value.some((item) => typeof item === "object" && item !== null)) {
      return `[${value.map((item) => JSON.stringify(item)).join(", ")}]`;
    }
    const items = value.map((item) => inner + layOut(item, depth + 1));
    return `[\n${items.join(",\n")}\n${outer}]`;
  }
  if (typeof value === "object" && value !== null) {
    const members = Object.entries(value).map(
      ([key, item]) => `${inner}${JSON.stringify(key)}: ${layOut(item, depth + 1)}`,
    );
    return members.length === 0 ? "{}" : `{\n${members.join(",\n")}\n${outer}}`;
  }
  return JSON.stringify(value);
}

/**
 * JSON written on one line, as workflows hold it, laid out to read like the backend writes
 * captions: indented, with each list of plain values, such as a box or a palette, on one line.
 * Anything else comes back as is.
 */
export function readableJson(text: string): string {
  if (text.trim().includes("\n")) return text;
  try {
    return layOut(JSON.parse(text), 0);
  } catch {
    return text;
  }
}
