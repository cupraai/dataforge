import { useQuery } from "@tanstack/react-query";
import { fetchAnimationInfo } from "@/entities/asset/api/media";
import { mediaCacheKey } from "@/entities/asset/model/thumbnail";
import { deferNonCriticalWork } from "@/shared/lib/defer";
import type { GalleryItemFile } from "@/shared/types";

type AnimationSource = Pick<GalleryItemFile, "path" | "modified_at" | "size">;

export function useAnimationFrameCount(
  item: AnimationSource | undefined,
  enabled: boolean,
): number | undefined {
  const path = item?.path;
  const ready = Boolean(path) && enabled;

  const { data } = useQuery({
    // Versioned like the file's URLs, so a file replaced at the same path is counted again.
    queryKey: ["animation-frame-count", path, mediaCacheKey(item?.modified_at, item?.size)],
    queryFn: async () => {
      await new Promise<void>((resolve) => deferNonCriticalWork(resolve));
      return (await fetchAnimationInfo(path!)).frame_count;
    },
    enabled: ready,
    retry: false,
  });

  return ready ? data : undefined;
}
