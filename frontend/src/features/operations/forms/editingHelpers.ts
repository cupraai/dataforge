import { hasControlChars } from "@/features/operations/forms/captionHelpers";
import { MAX_COMFY_GENERATE_PREFIX_LENGTH } from "@/shared/constants";

const INVALID_FILENAME_CHARS = /[<>:"/\\|?*]/;

export function formatSeconds(value: number): string {
  return `${Number(value.toFixed(2))} s`;
}

export function formatFrameRate(rate: number | null | undefined): string | null {
  return rate ? `${rate} fps` : null;
}

export function hasAnyExtension(name: string, extensions: readonly string[]): boolean {
  const lower = name.toLowerCase();
  return extensions.some((ext) => lower.endsWith(ext));
}

export function validateFilePrefix(prefix: string): string | null {
  const trimmed = prefix.trim();
  if (!trimmed) return null;
  if (trimmed.length > MAX_COMFY_GENERATE_PREFIX_LENGTH) {
    return `The prefix can be at most ${MAX_COMFY_GENERATE_PREFIX_LENGTH} characters.`;
  }
  if (
    INVALID_FILENAME_CHARS.test(trimmed) ||
    hasControlChars(trimmed) ||
    trimmed.startsWith(".") ||
    trimmed.endsWith(".")
  ) {
    return 'The prefix cannot contain < > : " / \\ | ? * or start/end with a dot.';
  }
  return null;
}
