import { captionPreviewText } from "@/entities/caption/ideogramCaption";
import type {
  ComfyLora,
  ComfyPresetSummary,
  ComfyShowcaseItem,
  ComfyShowcaseJobSettings,
} from "@/shared/types";

/** The backend's ``LABEL_EXCERPT_LENGTH``: a label falls back to the prompt cut to this. */
const LABEL_EXCERPT_LENGTH = 40;

/** Mirrors the backend's ``item_label``, so the list and the results name an item alike. */
export function showcaseItemTitle(
  item: Pick<ComfyShowcaseItem, "label" | "prompt_text">,
  number: number,
): string {
  const label = item.label.trim();
  if (label) return label;
  // An Ideogram prompt is named by its description, not its opening brace.
  const line = captionPreviewText(item.prompt_text)
    .split(/\r?\n/)
    .map((part) => part.trim())
    .find(Boolean);
  if (!line) return `Item ${number}`;
  if (line.length <= LABEL_EXCERPT_LENGTH) return line;
  return `${line.slice(0, LABEL_EXCERPT_LENGTH - 1).trimEnd()}…`;
}

const NUMBERED_SAVE = /^(.+)_(\d{9})$/;

/** The backend's ``describe_lora``, for names typed or remembered before the list loads. */
export function describeLora(name: string): ComfyLora {
  const base = name.split(/[\\/]/).pop() ?? name;
  const stem = base.includes(".") ? base.slice(0, base.lastIndexOf(".")) : base;
  const match = NUMBERED_SAVE.exec(stem);
  return match
    ? { name, stem, run: match[1], step: Number(match[2]) }
    : { name, stem, run: stem, step: null };
}

/** "step 1500" when every LoRA compared is a save of one run; the file's stem otherwise. */
export function loraLabel(name: string, compared: readonly string[]): string {
  const lora = describeLora(name);
  const runs = new Set(compared.map((entry) => describeLora(entry).run));
  if (compared.length > 1 && runs.size === 1) {
    return lora.step === null ? "final" : `step ${lora.step}`;
  }
  return lora.stem;
}

/** What a saved set holds: everything but the LoRA showcased and the output. */
export type ShowcaseContent = Pick<ComfyShowcaseJobSettings, "preset" | "items">;

/**
 * What to start with: an item keeps what another preset asked for, in case that one is chosen
 * again, but only the chosen preset's own inputs may be sent.
 */
export function showcaseBody(
  draft: ComfyShowcaseJobSettings,
  preset: ComfyPresetSummary | null,
): ComfyShowcaseJobSettings {
  const known = new Set(preset?.inputs.map((input) => input.name));
  return {
    ...draft,
    name_prefix: draft.name_prefix.trim(),
    items: draft.items.map((item) => ({
      ...item,
      label: item.label.trim(),
      prompt_text: preset?.accepts_prompt === false ? "" : item.prompt_text.trim(),
      inputs: Object.fromEntries(Object.entries(item.inputs).filter(([name]) => known.has(name))),
      source_path: preset?.source_kind ? item.source_path : null,
    })),
  };
}

export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}
