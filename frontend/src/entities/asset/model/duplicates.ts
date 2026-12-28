import type { GalleryItem } from "@/shared/types";

export function isDuplicateItem(item: GalleryItem): boolean {
  return item.review.has_duplicate_file;
}

export function countDuplicates(items: GalleryItem[]): number {
  let count = 0;
  for (const item of items) {
    if (isDuplicateItem(item)) count += 1;
  }
  return count;
}

/** Distinct groups the resolver walks. Missing ids count once so none is under-reported. */
export function countDuplicateGroups(items: GalleryItem[]): number {
  const groups = new Set<string>();
  let ungrouped = 0;

  for (const item of items) {
    if (!isDuplicateItem(item)) continue;
    if (item.review.duplicate_group) groups.add(item.review.duplicate_group);
    else ungrouped += 1;
  }

  return groups.size + ungrouped;
}

export type KeeperReason = "resolution" | "size" | "caption" | "name";

export interface KeeperChoice {
  path: string;
  reason: KeeperReason;
}

function pixelCount(item: GalleryItem): number {
  return (item.file.width ?? 0) * (item.file.height ?? 0);
}

export function chooseKeeper(members: GalleryItem[]): KeeperChoice | null {
  if (members.length === 0) return null;

  const ranked = [...members].sort((left, right) => {
    const byPixels = pixelCount(right) - pixelCount(left);
    if (byPixels !== 0) return byPixels;

    const bySize = (right.file.size ?? 0) - (left.file.size ?? 0);
    if (bySize !== 0) return bySize;

    const byCaption = Number(right.caption.has_description) - Number(left.caption.has_description);
    if (byCaption !== 0) return byCaption;

    return left.file.name.localeCompare(right.file.name, "en");
  });

  const [best, runnerUp] = ranked;
  if (runnerUp === undefined) return { path: best.file.path, reason: "name" };

  if (pixelCount(best) !== pixelCount(runnerUp)) {
    return { path: best.file.path, reason: "resolution" };
  }
  if ((best.file.size ?? 0) !== (runnerUp.file.size ?? 0)) {
    return { path: best.file.path, reason: "size" };
  }
  if (best.caption.has_description !== runnerUp.caption.has_description) {
    return { path: best.file.path, reason: "caption" };
  }
  return { path: best.file.path, reason: "name" };
}
