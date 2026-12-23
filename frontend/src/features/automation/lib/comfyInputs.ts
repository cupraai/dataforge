import type { ComfyInputValue, ComfyPresetInput } from "@/shared/types";

/** The value to send, null for an empty field, or undefined when the text does not parse. */
export function parseInput(
  input: ComfyPresetInput,
  text: string,
): ComfyInputValue | null | undefined {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (input.kind === "text") return text;
  if (input.kind === "boolean") return trimmed === "on";
  if (input.kind === "integer") return /^-?\d+$/.test(trimmed) ? Number(trimmed) : undefined;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : undefined;
}
