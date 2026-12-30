import { postJson, requestJson } from "@/shared/api/http";
import type {
  ComfyPresetMapResponse,
  ComfyPresetsResponse,
  ComfyWorkflowMapRequest,
} from "@/shared/types";

export async function fetchComfyPresets(
  signal?: AbortSignal,
  options?: { refresh?: boolean },
): Promise<ComfyPresetsResponse> {
  const url = options?.refresh
    ? "/api/automation/comfy-process/presets?refresh=true"
    : "/api/automation/comfy-process/presets";
  return requestJson<ComfyPresetsResponse>(url, { signal });
}

export async function fetchComfyWorkflowMap(
  request: ComfyWorkflowMapRequest,
  signal?: AbortSignal,
): Promise<ComfyPresetMapResponse> {
  return postJson<ComfyPresetMapResponse>("/api/automation/comfy-process/map", request, {
    signal,
  });
}
