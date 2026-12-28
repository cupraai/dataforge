import { postJson, requestJson } from "@/shared/api/http";
import { withJobPaths } from "@/entities/operation/api/jobPaths";
import type { JobStartBodies } from "@/entities/operation/api/jobStartBodies";
import type {
  ComfyLogsResponse,
  ComfyPresetMapResponse,
  ComfyPresetsResponse,
  ComfyWorkflowMapRequest,
  Job,
  JobType,
  ResizePreviewResponse,
  WatermarkImageInfo,
} from "@/shared/types";

function jobUrl(jobType: JobType, folderPath: string): string {
  const params = new URLSearchParams({ path: folderPath });
  return `/api/automation/${jobType.replace(/_/g, "-")}?${params}`;
}

export async function startAutomationJob<T extends JobType>(
  jobType: T,
  folderPath: string,
  body: JobStartBodies[T] = {},
  paths?: string[],
): Promise<Job> {
  return postJson<Job>(jobUrl(jobType, folderPath), withJobPaths(body, paths));
}

/** What Resize starts from for the files in scope that are already edited. */
export async function previewResize(
  folderPath: string,
  paths: string[] | undefined,
  signal?: AbortSignal,
): Promise<ResizePreviewResponse> {
  const params = new URLSearchParams({ path: folderPath });
  return postJson<ResizePreviewResponse>(
    `/api/automation/resize/preview?${params}`,
    { paths },
    { signal },
  );
}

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

export async function fetchComfyLogs(signal?: AbortSignal): Promise<ComfyLogsResponse> {
  return requestJson<ComfyLogsResponse>("/api/automation/comfy-process/logs", { signal });
}

export const WATERMARK_IMAGE_URL = "/api/automation/watermark/image";

export async function fetchWatermarkImageInfo(signal?: AbortSignal): Promise<WatermarkImageInfo> {
  return requestJson<WatermarkImageInfo>(`${WATERMARK_IMAGE_URL}/info`, { signal });
}

export async function uploadWatermarkImage(file: File): Promise<WatermarkImageInfo> {
  const body = new FormData();
  body.append("file", file, file.name);
  return requestJson<WatermarkImageInfo>(WATERMARK_IMAGE_URL, { method: "PUT", body });
}
