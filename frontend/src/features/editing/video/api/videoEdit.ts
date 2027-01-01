import { postJson, requestJson } from "@/shared/api/http";
import { mediaUrl } from "@/entities/asset/api/media";
import { serverEventsTabId } from "@/shared/api/eventStream";
import { emptyDraft, toVideoEditSpec } from "@/features/editing/video/videoEdit";
import type {
  AudioLoudnessResponse,
  AutoAdjustResponse,
  VideoEditResponse,
  VideoEditSpec,
  VideoEditStateResponse,
} from "@/shared/types";

/** Original the editor plays; a spec is against it, so a trimmed render misplaces handles. */
export function videoOriginalUrl(mediaPath: string, cacheKey?: string): string {
  return `${mediaUrl(mediaPath, cacheKey)}&original=1`;
}

export async function fetchVideoEditState(mediaPath: string): Promise<VideoEditStateResponse> {
  const params = new URLSearchParams({ path: mediaPath });
  return requestJson<VideoEditStateResponse>(`/api/media/video-edit?${params}`);
}

export async function applyVideoEdit(
  mediaPath: string,
  spec: VideoEditSpec,
): Promise<VideoEditResponse> {
  const params = new URLSearchParams({ path: mediaPath, tab: serverEventsTabId() });
  return postJson<VideoEditResponse>(`/api/media/video-edit?${params}`, spec);
}

/** Re-encodes an unplayable video in place, keeping its edit; Revert original restores it. */
export async function transcodeVideo(mediaPath: string): Promise<VideoEditResponse> {
  const { spec } = await fetchVideoEditState(mediaPath);
  return applyVideoEdit(mediaPath, {
    ...(spec ?? toVideoEditSpec(emptyDraft(0), 0)),
    transcode: true,
  });
}

/** The draft rides along: the wand reads only its trim, crop and unmasked pixels. */
export async function fetchVideoAutoAdjust(
  mediaPath: string,
  spec: VideoEditSpec,
): Promise<AutoAdjustResponse> {
  const params = new URLSearchParams({ path: mediaPath });
  return postJson<AutoAdjustResponse>(`/api/media/video-edit/auto?${params}`, spec);
}

/** Loudness before the level stage, so the preview plays a normalize at the render's gain. */
export async function measureVideoLoudness(
  mediaPath: string,
  spec: VideoEditSpec,
  signal?: AbortSignal,
): Promise<AudioLoudnessResponse> {
  const params = new URLSearchParams({ path: mediaPath });
  return postJson<AudioLoudnessResponse>(`/api/media/video-edit/loudness?${params}`, spec, {
    signal,
  });
}

export async function cancelVideoEdit(mediaPath: string): Promise<void> {
  const params = new URLSearchParams({ path: mediaPath });
  await fetch(`/api/media/video-edit/cancel?${params}`, { method: "POST" });
}

export async function revertVideoEdit(mediaPath: string): Promise<VideoEditResponse> {
  const params = new URLSearchParams({ path: mediaPath });
  return requestJson<VideoEditResponse>(`/api/media/video-edit/revert?${params}`, {
    method: "POST",
  });
}
