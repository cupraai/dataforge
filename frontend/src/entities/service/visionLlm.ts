import { requestJson } from "@/shared/api/http";
import type { Thinking, VisionLlmInfoResponse } from "@/shared/types";

export const VISION_MODEL_QUERY_KEY = ["vision-model"] as const;

export interface VisionLlmInfo {
  /** The configured model id, sent with every request. */
  model: string;
  /** The server asked, named when it does not answer. */
  baseUrl: string;
  /** What the server reports serving for it; null when it cannot tell. */
  servedModel: string | null;
  /** What the chat template offers, weakest first; null when unknown. */
  thinkingChoices: readonly Thinking[] | null;
  /** Why no served model could be named, such as a refused API key. */
  detail: string | null;
  /** False when the server did not answer at all, so no job can start. */
  reachable: boolean;
  /** False when no model is currently resident on the server. */
  loaded: boolean;
}

export type VisionStatusTone = "idle" | "ok" | "attn" | "bad";

export interface VisionStatusDisplay {
  label: string;
  tone: VisionStatusTone;
  tooltip: string;
}

const NO_MODEL_DETAILS = new Set([
  "No model is loaded on the server",
  "The server has no single loaded model",
]);

export function visionLlmInfoFromResponse(data: VisionLlmInfoResponse): VisionLlmInfo {
  const reachable = data.reachable !== false;
  const detail = data.detail ?? null;
  const loaded = data.loaded ?? (reachable && detail === null);
  return {
    model: data.model,
    baseUrl: data.base_url ?? "",
    servedModel: data.served_model ?? null,
    thinkingChoices: data.thinking_choices ?? null,
    detail,
    reachable,
    loaded,
  };
}

/** Asks the vision server, so a model swapped on the server shows on the next read. */
export async function fetchVisionLlmInfo(options?: { refresh?: boolean }): Promise<VisionLlmInfo> {
  const url = options?.refresh ? "/api/system/vision-llm?refresh=true" : "/api/system/vision-llm";
  const data = await requestJson<VisionLlmInfoResponse>(url);
  return visionLlmInfoFromResponse(data);
}

/** Shortens a path or `<org>/<repo>` model id for display, dropping trailing GGUF markers. */
export function formatModelName(id: string): string {
  const trimmed = id.trim();
  if (!trimmed) return "";
  const withoutTrailingSlashes = trimmed.replace(/[\\/]+$/, "");
  const leaf = withoutTrailingSlashes.replace(/^.*[\\/]/, "") || trimmed;
  const colonIndex = leaf.indexOf(":");
  const base = colonIndex >= 0 ? leaf.slice(0, colonIndex) : leaf;
  const tag = colonIndex >= 0 ? leaf.slice(colonIndex) : "";
  const shortenedBase = base.replace(/(?:[-_.]gguf)+$/i, "");
  return shortenedBase ? `${shortenedBase}${tag}` : leaf;
}

export function visionModelLabel(info: VisionLlmInfo): string {
  return formatModelName(info.servedModel ?? info.model);
}

/** Status bar label, dot tone, and tooltip; never falls back to the configured model id. */
export function visionStatusDisplay(info: VisionLlmInfo | null): VisionStatusDisplay {
  if (!info) {
    return { label: "Vision server", tone: "idle", tooltip: "Checking vision server..." };
  }
  const where = info.baseUrl ? ` (${info.baseUrl})` : "";
  if (!info.reachable) {
    return {
      label: "Vision offline",
      tone: "bad",
      tooltip: `Vision server is offline${where}`,
    };
  }
  if (!info.loaded && !info.detail) {
    const onDemand = info.servedModel
      ? ` ${formatModelName(info.servedModel)} loads on request.`
      : "";
    return {
      label: "No model loaded",
      tone: "attn",
      tooltip: `No model loaded${where}.${onDemand}`,
    };
  }
  if (info.detail) {
    const label = NO_MODEL_DETAILS.has(info.detail) ? "No model loaded" : "Vision error";
    return {
      label,
      tone: "attn",
      tooltip: `${info.detail}${where}`,
    };
  }
  if (info.servedModel) {
    const name = formatModelName(info.servedModel);
    return {
      label: name,
      tone: "ok",
      tooltip: `${name} is ready`,
    };
  }
  return {
    label: "No model loaded",
    tone: "attn",
    tooltip: `No model is loaded on the vision server${where}`,
  };
}
