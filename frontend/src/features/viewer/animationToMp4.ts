import { requestJson } from "@/shared/api/http";
import type { AnimationToMp4Response, AnimationToMp4StateResponse } from "@/shared/types";

export async function fetchAnimationToMp4State(
  mediaPath: string,
): Promise<AnimationToMp4StateResponse> {
  const params = new URLSearchParams({ path: mediaPath });
  return requestJson<AnimationToMp4StateResponse>(`/api/media/animation-to-mp4?${params}`);
}

export async function convertAnimationToMp4(
  mediaPath: string,
  overwrite = false,
): Promise<AnimationToMp4Response> {
  const params = new URLSearchParams({ path: mediaPath, overwrite: String(overwrite) });
  return requestJson<AnimationToMp4Response>(`/api/media/animation-to-mp4?${params}`, {
    method: "POST",
  });
}
