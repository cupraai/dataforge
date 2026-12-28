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

/**
 * How far a drag moves an input, by the size of the value it runs with: ComfyUI gives no range.
 * Sizes in pixels move in eights, which latents need; a share stays on small steps.
 */
export function inputNudge(kind: ComfyPresetInput["kind"], usual: number): number {
  const size = Math.abs(usual);
  if (kind === "integer") return size >= 256 ? 8 : 1;
  if (size <= 1) return 0.05;
  return size <= 10 ? 0.1 : 1;
}
