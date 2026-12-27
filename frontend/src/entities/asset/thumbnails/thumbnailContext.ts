import { createContext, useContext } from "react";
import type { ThumbnailStore } from "@/entities/asset/thumbnails/thumbnailStore";
import type { ThumbnailVisibility } from "@/entities/asset/thumbnails/thumbnailVisibility";

export const ThumbnailContext = createContext<{
  store: ThumbnailStore;
  visibility: ThumbnailVisibility;
} | null>(null);

export function useThumbnailRuntime() {
  const runtime = useContext(ThumbnailContext);
  if (!runtime) throw new Error("ThumbnailProvider is required");
  return runtime;
}
