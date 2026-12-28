import { HOME_PATH, mediaItem, type MediaItemOverrides } from "./fixtures";
import type { GalleryItem } from "@/shared/types";

export function makeItem(name: string, overrides: MediaItemOverrides = {}): GalleryItem {
  return mediaItem(name, HOME_PATH, {
    ...overrides,
    file: { modified_at: "2026-03-15T14:30:00.000Z", ...overrides.file },
    caption: {
      description: "Golden hour over the lake",
      has_description: true,
      has_caption_file: true,
      status: "text",
      ...overrides.caption,
    },
  });
}
