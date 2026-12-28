import { requestJson } from "@/shared/api/http";
import type { ComfyLogsResponse } from "@/shared/types";

export async function fetchComfyLogs(signal?: AbortSignal): Promise<ComfyLogsResponse> {
  return requestJson<ComfyLogsResponse>("/api/automation/comfy-process/logs", { signal });
}
