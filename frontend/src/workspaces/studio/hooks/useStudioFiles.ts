import { useMemo } from "react";
import type { GalleryItem, StudioReference, StudioTakesResponse } from "@/shared/types";
import { takeFile } from "@/workspaces/studio/lib/takes";

/**
 * What references can stand for: the folder's files by name, and the takes by the name of their
 * folder too. Null until all of it is listed that one of them needs.
 */
export function useStudioFiles(
  items: readonly GalleryItem[] | null,
  found: StudioTakesResponse | undefined,
  references: readonly StudioReference[],
): ReadonlyMap<string, GalleryItem> | null {
  const takes = found?.takes;
  const used = found?.references;
  const waits = found === undefined && references.some(({ file }) => file.includes("/"));
  return useMemo(() => {
    if (!items || waits) return null;
    return new Map([
      ...items.map((item): [string, GalleryItem] => [item.file.name, item]),
      ...Object.entries(used ?? {}),
      ...(takes ?? []).map((take): [string, GalleryItem] => [takeFile(take), take.item]),
    ]);
  }, [items, takes, used, waits]);
}
