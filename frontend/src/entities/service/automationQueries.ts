import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { fetchComfyPresets, fetchComfyWorkflowMap } from "@/features/automation/api/jobs";
import { fetchSystemSpecs } from "@/features/automation/api/system";
import { VISION_MODEL_QUERY_KEY, fetchVisionLlmInfo } from "@/features/automation/api/visionLlm";
import type { ComfyWorkflowMapRequest } from "@/shared/types";

/** Reads shared by more than one reader, kept with their keys so the readers cannot drift. */
export function systemSpecsQueryOptions() {
  return queryOptions({ queryKey: ["system-specs"], queryFn: fetchSystemSpecs });
}

/** The loaded vision model; a server that did not answer is asked again by the next reader. */
export function visionModelQueryOptions() {
  return queryOptions({
    queryKey: VISION_MODEL_QUERY_KEY,
    queryFn: fetchVisionLlmInfo,
    staleTime: (query) => (query.state.data?.reachable === false ? 0 : Infinity),
    retry: false,
    refetchOnWindowFocus: false,
  });
}

export function comfyPresetsQueryOptions() {
  return queryOptions({
    queryKey: ["comfy-presets"],
    queryFn: ({ signal }) => fetchComfyPresets(signal),
    meta: { pushFed: true },
    // An unreachable ComfyUI answers `available: false`; a down backend fails at once.
    retry: false,
  });
}

/** A workflow's map as it would run with the request's inputs. */
export function comfyWorkflowMapQueryOptions(request: ComfyWorkflowMapRequest) {
  return queryOptions({
    queryKey: ["comfy-workflow-map", request],
    queryFn: ({ signal }) => fetchComfyWorkflowMap(request, signal),
    meta: { pushFed: true },
    retry: false,
  });
}

/** Reads the presets again after their folder changed. The list first, so a dialog has let go
 * of a removed preset before its map is asked for. */
export async function refreshComfyPresets(client: QueryClient): Promise<void> {
  await client.invalidateQueries({ queryKey: comfyPresetsQueryOptions().queryKey });
  await client.invalidateQueries({ queryKey: ["comfy-workflow-map"] });
}
