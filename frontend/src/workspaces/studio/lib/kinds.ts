import type { ComfyMediaKind } from "@/shared/types";

/** The order the shelf and the pickers show the kinds in. */
export const KINDS = ["image", "video", "audio"] as const satisfies readonly ComfyMediaKind[];

export const KIND_TITLES: Record<ComfyMediaKind, string> = {
  image: "Image",
  video: "Video",
  audio: "Audio",
};
