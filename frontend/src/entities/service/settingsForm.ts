import type { AppSettingKey, AppSettingsResponse, AppSettingsUpdate } from "@/shared/types";

export type SettingKind = "url" | "text" | "integer" | "decimal" | "secret" | "slider";

export interface SettingSlider {
  min: number;
  max: number;
  step: number;
  /** Stored units in one of the slider's, for a value kept in a finer unit than it is set in. */
  scale?: number;
  format: (value: number) => string;
}

export interface SettingField {
  label: string;
  kind: SettingKind;
  unit?: string;
  /** The label with its group, for messages shown away from the group heading. */
  fullLabel?: string;
  /** Extra search aliases that match this setting without changing its label. */
  keywords?: string;
  /** How far the arrow keys move a number. */
  step?: number;
  slider?: SettingSlider;
}

function sampling(mode: "Thinking" | "Thinking off") {
  const field = (label: string, slider: SettingSlider): SettingField => ({
    label,
    kind: "slider",
    fullLabel: `${mode} ${label.toLowerCase()}`,
    slider,
  });
  const decimals = (digits: number, off?: number) => (value: number) =>
    value === off ? "Off" : value.toFixed(digits);
  return {
    temperature: field("Temperature", { min: 0, max: 2, step: 0.05, format: decimals(2) }),
    top_p: field("Top-p", { min: 0.01, max: 1, step: 0.01, format: decimals(2) }),
    min_p: field("Min-p", { min: 0, max: 1, step: 0.01, format: decimals(2, 0) }),
    presence_penalty: field("Presence penalty", {
      min: -2,
      max: 2,
      step: 0.1,
      format: decimals(1),
    }),
    repeat_penalty: field("Repeat penalty", {
      min: 0,
      max: 2,
      step: 0.05,
      format: decimals(2, 1),
    }),
  };
}

const PIXELS_PER_MEGAPIXEL = 1024 * 1024;

function pixelBudget(label: string, min: number, max: number, step = min): SettingField {
  return {
    label,
    kind: "slider",
    slider: {
      min,
      max,
      step,
      scale: PIXELS_PER_MEGAPIXEL,
      format: (value) => `${value.toFixed(2)} MP`,
    },
  };
}

const THINKING = sampling("Thinking");
const INSTRUCT = sampling("Thinking off");

export const SETTING_FIELDS: Record<AppSettingKey, SettingField> = {
  vision_base_url: { label: "Server URL", kind: "url" },
  vision_api_key: { label: "API key", kind: "secret" },
  vision_model: { label: "Model", kind: "text" },
  vision_max_tokens: { label: "Max tokens", kind: "integer", step: 256 },
  vision_top_k: { label: "Top-k", kind: "integer" },
  vision_concurrency: {
    label: "Parallel requests",
    kind: "integer",
    keywords: "concurrency slots batching continuous parallel",
  },
  vision_video_concurrency: {
    label: "Parallel video requests",
    kind: "integer",
    keywords: "video concurrency slots batching continuous parallel",
  },
  draft_caption_threshold: {
    label: "Draft threshold",
    kind: "integer",
    unit: "characters",
    keywords: "draft caption threshold",
    step: 8,
  },
  thinking_temperature: THINKING.temperature,
  thinking_top_p: THINKING.top_p,
  thinking_min_p: THINKING.min_p,
  thinking_presence_penalty: THINKING.presence_penalty,
  thinking_repeat_penalty: THINKING.repeat_penalty,
  instruct_temperature: INSTRUCT.temperature,
  instruct_top_p: INSTRUCT.top_p,
  instruct_min_p: INSTRUCT.min_p,
  instruct_presence_penalty: INSTRUCT.presence_penalty,
  instruct_repeat_penalty: INSTRUCT.repeat_penalty,
  image_max_pixels: pixelBudget("Pixel budget", 0.25, 4),
  video_keyframes_per_second: { label: "Keyframes", kind: "integer", unit: "per second" },
  video_max_keyframes: { label: "Max keyframes", kind: "integer", unit: "per video" },
  video_frame_max_pixels: pixelBudget("Frame budget, short clips", 0.25, 2),
  video_frame_min_pixels: pixelBudget("Frame budget, long clips", 0.125, 1),
  comfy_base_url: { label: "ComfyUI URL", kind: "url" },
  fill_diffusion_model: {
    label: "Diffusion model",
    kind: "text",
    fullLabel: "Fill diffusion model",
  },
  fill_text_encoder: { label: "Text encoder", kind: "text", fullLabel: "Fill text encoder" },
  fill_vae: { label: "VAE", kind: "text", fullLabel: "Fill VAE" },
  fill_turbo_lora: { label: "Turbo LoRA", kind: "text", fullLabel: "Fill Turbo LoRA" },
  fill_quality_steps: {
    label: "Quality steps",
    kind: "integer",
    fullLabel: "Fill Quality steps",
  },
  fill_quality_cfg: {
    label: "Quality CFG",
    kind: "decimal",
    fullLabel: "Fill Quality CFG",
    step: 0.5,
  },
  ai_toolkit_base_url: { label: "AI-Toolkit URL", kind: "url" },
  fizgig_base_url: { label: "Fizgig URL", kind: "url" },
  thumbnail_cache_max_mb: { label: "Cache limit", kind: "integer", unit: "MB", step: 256 },
  job_history_days: { label: "Keep jobs", kind: "integer", unit: "days" },
  notification_history_days: { label: "Keep notifications", kind: "integer", unit: "days" },
};

export type SettingState = AppSettingsResponse[AppSettingKey];

/** What the input shows before any edit. A secret is never sent back, so it starts empty. */
export function savedText(state: SettingState): string {
  return "value" in state ? String(state.value) : "";
}

export type ParsedSetting = { value: string | number } | { error: string };

/** The typed text as the server takes it, or why it cannot be that. */
export function parseSetting(key: AppSettingKey, state: SettingState, raw: string): ParsedSetting {
  const field = SETTING_FIELDS[key];
  const name = field.fullLabel ?? field.label;
  const text = raw.trim();
  if (!("minimum" in state)) return text ? { value: text } : { error: `${name} needs a value.` };

  const { minimum, maximum } = state;
  const number = text ? Number(text) : Number.NaN;
  const whole = field.kind === "integer" || Boolean(field.slider?.scale);
  const inRange = number >= minimum && (maximum === null || number <= maximum);
  if ((whole ? Number.isInteger(number) : Number.isFinite(number)) && inRange) {
    return { value: number };
  }
  const noun = whole ? "a whole number" : "a number";
  const range = maximum === null ? `of at least ${minimum}` : `from ${minimum} to ${maximum}`;
  return { error: `${name} needs ${noun} ${range}.` };
}

/** Every setting an update touches, saved or reset. */
export function updatedKeys({ reset = [], ...values }: AppSettingsUpdate): AppSettingKey[] {
  return [...(Object.keys(values) as AppSettingKey[]), ...reset];
}

/** The settings as they will be once the server has taken `update`. */
export function withUpdate(
  settings: AppSettingsResponse,
  { reset = [], ...values }: AppSettingsUpdate,
): AppSettingsResponse {
  const next: Record<string, SettingState> = { ...settings };
  for (const key of reset) {
    const state = settings[key];
    const source = state.fallback_source;
    next[key] =
      "value" in state
        ? ({ ...state, value: state.fallback, source } as SettingState)
        : { ...state, is_set: source === "env", source };
  }
  for (const [key, value] of Object.entries(values)) {
    const state = settings[key as AppSettingKey];
    next[key] =
      "value" in state
        ? ({ ...state, value, source: "saved" } as SettingState)
        : { ...state, is_set: true, source: "saved" };
  }
  return next as unknown as AppSettingsResponse;
}
