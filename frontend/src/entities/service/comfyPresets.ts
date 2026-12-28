import { postJson, requestJson } from "@/shared/api/http";
import type {
  ComfyPresetMapResponse,
  ComfyPresetsResponse,
  ComfyWorkflowMapRequest,
} from "@/shared/types";

export async function fetchComfyPresets(signal?: AbortSignal): Promise<ComfyPresetsResponse> {
  return requestJson<ComfyPresetsResponse>("/api/automation/comfy-process/presets", { signal });
}

export async function fetchComfyWorkflowMap(
  request: ComfyWorkflowMapRequest,
  signal?: AbortSignal,
): Promise<ComfyPresetMapResponse> {
  return postJson<ComfyPresetMapResponse>("/api/automation/comfy-process/map", request, {
    signal,
  });
}
