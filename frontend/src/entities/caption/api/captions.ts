import { postJson, putJson, requestJson } from "@/shared/api/http";
import type {
  CaptionBackupCompareRequest,
  CaptionBackupCompareResponse,
  CaptionBackupDiffResponse,
  CaptionBackupResponse,
  CaptionBackupRestoreOneRequest,
  CaptionBackupSummaryResponse,
  CaptionSaveResponse,
  CaptionUpdate,
  ComfyEditorWorkflowResponse,
  ComfyWorkflowPromptsResponse,
  PngWorkflowResponse,
} from "@/shared/types";

export async function fetchCaption(mediaPath: string): Promise<CaptionSaveResponse> {
  const params = new URLSearchParams({ path: mediaPath });
  return requestJson<CaptionSaveResponse>(`/api/caption?${params}`);
}

export async function fetchCaptionBackup(mediaPath: string): Promise<CaptionBackupResponse> {
  const params = new URLSearchParams({ path: mediaPath });
  return requestJson<CaptionBackupResponse>(`/api/caption/backup?${params}`);
}

export async function fetchCaptionBackupSummary(
  folderPath: string,
  signal?: AbortSignal,
): Promise<CaptionBackupSummaryResponse> {
  const params = new URLSearchParams({ path: folderPath });
  return requestJson<CaptionBackupSummaryResponse>(`/api/caption/backup/summary?${params}`, {
    signal,
  });
}

export async function fetchCaptionBackupCompare(
  folderPath: string,
  options: { paths?: readonly string[]; query?: string },
  signal?: AbortSignal,
): Promise<CaptionBackupCompareResponse> {
  const params = new URLSearchParams({ path: folderPath });
  const body: CaptionBackupCompareRequest = {};
  if (options.paths !== undefined) {
    body.paths = [...options.paths];
  }
  if (options.query) {
    body.query = options.query;
  }
  return postJson<CaptionBackupCompareResponse>(`/api/caption/backup/compare?${params}`, body, {
    signal,
  });
}

export async function fetchCaptionBackupDiff(
  mediaPath: string,
  signal?: AbortSignal,
): Promise<CaptionBackupDiffResponse> {
  const params = new URLSearchParams({ path: mediaPath });
  return requestJson<CaptionBackupDiffResponse>(`/api/caption/backup/diff?${params}`, { signal });
}

export async function restoreCaptionFromBackup(
  mediaPath: string,
  baseRevision: string | null,
): Promise<CaptionSaveResponse> {
  const params = new URLSearchParams({ path: mediaPath });
  const body: CaptionBackupRestoreOneRequest = { base_revision: baseRevision };
  return postJson<CaptionSaveResponse>(`/api/caption/backup/restore?${params}`, body);
}

export async function fetchComfyWorkflow(mediaPath: string): Promise<PngWorkflowResponse> {
  const params = new URLSearchParams({ path: mediaPath });
  return requestJson<PngWorkflowResponse>(`/api/comfy-workflow?${params}`);
}

export async function fetchComfyWorkflowPrompts(
  mediaPath: string,
  signal?: AbortSignal,
): Promise<ComfyWorkflowPromptsResponse> {
  const params = new URLSearchParams({ path: mediaPath });
  return requestJson<ComfyWorkflowPromptsResponse>(`/api/comfy-workflow/prompts?${params}`, {
    signal,
  });
}

/** The editor workflow trimmed to one output; it loads in ComfyUI when pasted onto the canvas. */
export async function fetchComfyEditorWorkflow(mediaPath: string, nodeId: string): Promise<string> {
  const params = new URLSearchParams({ path: mediaPath, node_id: nodeId });
  const response = await requestJson<ComfyEditorWorkflowResponse>(
    `/api/comfy-workflow/editor?${params}`,
  );
  return response.workflow;
}

/** `baseRevision` is the revision edited from (`null`: none); else `caption_conflict`. */
export async function saveCaption(
  mediaPath: string,
  text: string,
  options: { baseRevision: string | null; resolveIssue?: boolean },
): Promise<CaptionSaveResponse> {
  const params = new URLSearchParams({ path: mediaPath });
  const body: CaptionUpdate = { text, base_revision: options.baseRevision };
  if (options.resolveIssue) {
    body.resolve_issue = true;
  }

  return putJson<CaptionSaveResponse>(`/api/caption?${params}`, body);
}
