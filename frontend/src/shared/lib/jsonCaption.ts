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
