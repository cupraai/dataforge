import { iconBookImage } from "@/shared/icons";
import type { JobDefinition } from "./types";

/** Studio starts this one itself, so no menu, dialog or workflow has it. */
export const studioRenderDefinition: JobDefinition = {
  icon: iconBookImage,
  doneWords: ["prompt", "rendered"],
  timingSplit: { slow: ["success", "comfy_error", "write_error"], fast: ["skipped"] },
};
