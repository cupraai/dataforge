import type { ModelKind } from "@/shared/types";

const KIND_LABELS: Record<ModelKind, string> = {
  checkpoint: "Checkpoint",
  diffusion: "Diffusion model",
  lora: "LoRA",
  lokr: "LoKr",
  loha: "LoHa",
  controlnet: "ControlNet",
  embedding: "Embedding",
  text_encoder: "Text encoder",
  vision_encoder: "Vision encoder",
  vae: "VAE",
  upscaler: "Upscaler",
};

/** What a model file is; a header that cannot be read or placed is plain "Weights". */
export function modelKindLabel(kind: ModelKind | null | undefined): string {
  return kind ? KIND_LABELS[kind] : "Weights";
}

/** Whether a LoRA showcase can compare this file. */
export function canShowcase(kind: ModelKind | null | undefined): boolean {
  return kind === "lora" || kind === "lokr" || kind === "loha";
}
