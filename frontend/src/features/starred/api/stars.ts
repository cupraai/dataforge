import { postJson, requestJson } from "@/shared/api/http";
import type {
  StarredResponse,
  StarState,
  StarUpdateRequest,
  StarUpdateResponse,
} from "@/shared/types";

export function fetchStarred(signal?: AbortSignal): Promise<StarredResponse> {
  return requestJson<StarredResponse>("/api/stars/contents", { signal });
}

/** Gives each file its star time; `null` takes the star away. */
export function updateStars(stars: StarState[]): Promise<StarUpdateResponse> {
  const body: StarUpdateRequest = { stars };
  return postJson<StarUpdateResponse>("/api/stars", body);
}
