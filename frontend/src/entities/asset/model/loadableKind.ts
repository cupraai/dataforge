import { iconAudioLines, iconImage, iconVideo, type AppIcon } from "@/shared/icons";
import type { ComfyMediaKind, MediaType } from "@/shared/types";

/** What a ComfyUI loader takes a file as; an animated GIF loads as a clip, a model as nothing. */
export function loadableKind(mediaType: MediaType): ComfyMediaKind | null {
  if (mediaType === "gif") return "video";
  return mediaType === "model" ? null : mediaType;
}

export const LOADABLE_KINDS: Record<ComfyMediaKind, { one: string; many: string; icon: AppIcon }> =
  {
    image: { one: "image", many: "images", icon: iconImage },
    video: { one: "video", many: "videos", icon: iconVideo },
    audio: { one: "audio file", many: "audio files", icon: iconAudioLines },
  };
