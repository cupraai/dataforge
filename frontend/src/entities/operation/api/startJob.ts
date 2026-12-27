import { postJson, requestJson } from "@/shared/api/http";
import { withJobPaths } from "@/entities/operation/api/jobPaths";
import type { JobStartBodies } from "@/entities/operation/api/jobStartBodies";
import type {
  AutoCaptionPreviewResponse,
  CaptionFormat,
  ComfyLogsResponse,
  ComfyPresetMapResponse,
  ComfyPresetsResponse,
  ComfyWorkflowMapRequest,
  Job,
  JobType,
  EditCaptionsPreviewRequest,
  EditCaptionsPreviewResponse,
  ReplaceCaptionsPreviewRequest,
  ReplaceCaptionsPreviewResponse,
  ResizePreviewResponse,
  RestoreCaptionsPreviewResponse,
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

export async function previewCaptionReplacements(
  folderPath: string,
  body: ReplaceCaptionsPreviewRequest,
  signal?: AbortSignal,
): Promise<ReplaceCaptionsPreviewResponse> {
  const params = new URLSearchParams({ path: folderPath });
  return postJson<ReplaceCaptionsPreviewResponse>(
    `/api/automation/replace-captions/preview?${params}`,
    body,
    { signal },
  );
}

export async function previewCaptionRestore(
  folderPath: string,
  paths: string[] | undefined,
  signal?: AbortSignal,
): Promise<RestoreCaptionsPreviewResponse> {
  const params = new URLSearchParams({ path: folderPath });
  return postJson<RestoreCaptionsPreviewResponse>(
    `/api/automation/restore-captions/preview?${params}`,
    { paths },
    { signal },
  );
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

/** How many captions in scope Auto-caption would expand, write from scratch, or leave alone. */
export async function previewAutoCaption(
  folderPath: string,
  paths: string[] | undefined,
  captionFormat: CaptionFormat,
  signal?: AbortSignal,
): Promise<AutoCaptionPreviewResponse> {
  const params = new URLSearchParams({ path: folderPath });
  return postJson<AutoCaptionPreviewResponse>(
    `/api/automation/auto-caption/preview?${params}`,
    { paths, caption_format: captionFormat },
    { signal },
  );
}

export async function previewCaptionEdits(
  folderPath: string,
  body: EditCaptionsPreviewRequest,
  signal?: AbortSignal,
): Promise<EditCaptionsPreviewResponse> {
  const params = new URLSearchParams({ path: folderPath });
  return postJson<EditCaptionsPreviewResponse>(
    `/api/automation/edit-captions/preview?${params}`,
    body,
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
