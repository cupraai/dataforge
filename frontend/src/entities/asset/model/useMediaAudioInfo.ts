import { useQuery } from "@tanstack/react-query";
import { fetchMediaAudioInfo } from "@/entities/asset/api/media";
import { mediaCacheKey } from "@/entities/asset/model/thumbnail";
import { formatApiError } from "@/shared/api/http";
import { deferNonCriticalWork } from "@/shared/lib/defer";
import type { GalleryItemFile, MediaAudioInfoResponse } from "@/shared/types";

export type MediaAudioInfoState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; info: MediaAudioInfoResponse };

type SoundingItemFile = Pick<
  GalleryItemFile,
  "path" | "media_type" | "modified_at" | "size" | "duration" | "frame_rate" | "has_audio"
>;

function waitForIdle(signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
      return;
    }
    let cancel = () => {};
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cancel();
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    cancel = deferNonCriticalWork(() => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      resolve();
    });
  });
}

/** Audio stream details for the viewed video or audio file, keyed by file stat. */
export function useMediaAudioInfo(item: SoundingItemFile | null): MediaAudioInfoState {
  const knownSilentVideo = item !== null && item.media_type === "video" && item.has_audio === false;
  const shouldFetch = item !== null && !knownSilentVideo;

  const { data, error, isError } = useQuery({
    queryKey: [
      "media-audio-info",
      item?.path,
      item ? mediaCacheKey(item.modified_at, item.size) : undefined,
    ],
    queryFn: async ({ signal }) => {
      // Let the media paint first and skip ffmpeg probes for files paged right past.
      await waitForIdle(signal);
      return fetchMediaAudioInfo(item!.path, signal);
    },
    enabled: shouldFetch,
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
  });

  if (item === null) return { status: "idle" };
  if (knownSilentVideo) {
    return {
      status: "ready",
      info: {
        path: item.path,
        has_audio: false,
        codec: null,
        channels: null,
        sample_rate: null,
        kbps: null,
        duration: item.duration ?? null,
        frame_rate: item.frame_rate ?? null,
      },
    };
  }
  if (isError) return { status: "error", message: formatApiError(error) };
  if (data) return { status: "ready", info: data };
  return { status: "loading" };
}
