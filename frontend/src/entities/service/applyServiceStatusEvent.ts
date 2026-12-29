import type { QueryClient } from "@tanstack/react-query";
import {
  comfyPresetsQueryOptions,
  refreshComfyPresets,
} from "@/entities/service/automationQueries";
import {
  VISION_MODEL_QUERY_KEY,
  visionLlmInfoFromResponse,
  type VisionLlmInfo,
} from "@/entities/service/visionLlm";
import type { ComfyPresetsResponse, ServerEvent } from "@/shared/types";

/** Last applied `service_status` revision per QueryClient so stale frames never overwrite newer. */
const lastServiceRevision = new WeakMap<QueryClient, number>();

function sameThinking(
  left: readonly string[] | null | undefined,
  right: readonly string[] | null | undefined,
): boolean {
  if (left === right) return true;
  if (!left || !right || left.length !== right.length) return false;
  return left.every((value, index) => value === right[index]);
}

function visionDiffers(prev: VisionLlmInfo | undefined, next: VisionLlmInfo): boolean {
  if (!prev) return true;
  return (
    prev.model !== next.model ||
    prev.baseUrl !== next.baseUrl ||
    prev.servedModel !== next.servedModel ||
    prev.detail !== next.detail ||
    prev.reachable !== next.reachable ||
    prev.loaded !== next.loaded ||
    !sameThinking(prev.thinkingChoices, next.thinkingChoices)
  );
}

/** Applies pushed service status and ComfyUI preset events into TanStack Query cache. */
export function applyServiceStatusEvent(queryClient: QueryClient, event: ServerEvent): boolean {
  if (event.type === "comfy_presets") {
    void refreshComfyPresets(queryClient);
    return true;
  }
  if (event.type !== "service_status") return false;

  const last = lastServiceRevision.get(queryClient) ?? -1;
  if (event.revision <= last) return true;
  lastServiceRevision.set(queryClient, event.revision);

  let visionReachabilityChanged = false;
  let comfyChanged = false;

  if (event.vision) {
    const nextVision = visionLlmInfoFromResponse(event.vision);
    const prevVision = queryClient.getQueryData<VisionLlmInfo>(VISION_MODEL_QUERY_KEY);
    visionReachabilityChanged =
      !prevVision ||
      prevVision.reachable !== nextVision.reachable ||
      prevVision.loaded !== nextVision.loaded;
    if (visionDiffers(prevVision, nextVision)) {
      queryClient.setQueryData<VisionLlmInfo>(VISION_MODEL_QUERY_KEY, nextVision);
    }
  }

  if (event.comfy) {
    const comfyKey = comfyPresetsQueryOptions().queryKey;
    const prevPresets = queryClient.getQueryData<ComfyPresetsResponse>(comfyKey);
    if (prevPresets) {
      comfyChanged =
        prevPresets.available !== event.comfy.available ||
        prevPresets.base_url !== event.comfy.base_url;
      if (comfyChanged) {
        queryClient.setQueryData<ComfyPresetsResponse>(comfyKey, {
          ...prevPresets,
          available: event.comfy.available,
          base_url: event.comfy.base_url,
        });
      }
    } else {
      comfyChanged = true;
      void queryClient.invalidateQueries({ queryKey: comfyKey, refetchType: "active" });
    }
  }

  if (visionReachabilityChanged || comfyChanged) {
    void queryClient.invalidateQueries({ queryKey: ["operations", "plan"], refetchType: "active" });
  }
  if (comfyChanged) {
    void queryClient.invalidateQueries({ queryKey: ["image-fill-presets"], refetchType: "active" });
    void queryClient.invalidateQueries({ queryKey: ["comfy-loras"], refetchType: "active" });
  }
  return true;
}
