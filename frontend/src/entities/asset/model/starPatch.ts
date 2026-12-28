import { folderKey } from "@/shared/lib/folderPath";
import type { GalleryItem, StarredResponse } from "@/shared/types";

/** Star times by `folderKey` of each file's path; `null` takes a star away. */
export type StarTimes = ReadonlyMap<string, string | null>;

/** Each file's star time, from items or the server's star states alike. */
export function starTimes(
  entries: Iterable<{ path: string; starred_at?: string | null }>,
): StarTimes {
  return new Map(Array.from(entries, (entry) => [folderKey(entry.path), entry.starred_at ?? null]));
}

export function isStarred(item: { file: Pick<GalleryItem["file"], "starred_at"> }): boolean {
  return item.file.starred_at != null;
}

/** Keeps the listing's identity, and each untouched item's, when nothing changes. */
export function applyStarTimes<T extends { items: GalleryItem[] }>(
  listing: T,
  times: StarTimes,
): T {
  let changed = false;
  const items = listing.items.map((item) => {
    const key = folderKey(item.file.path);
    if (!times.has(key)) return item;
    const starredAt = times.get(key) ?? null;
    if ((item.file.starred_at ?? null) === starredAt) return item;
    changed = true;
    return { ...item, file: { ...item.file, starred_at: starredAt } };
  });
  return changed ? { ...listing, items } : listing;
}

/** Only starred files stay; `restored` brings back files this tab unstarred and starred again. */
export function applyStarredListingTimes(
  listing: StarredResponse,
  times: StarTimes,
  restored: readonly GalleryItem[] = [],
): StarredResponse {
  const patched = applyStarTimes(listing, times);
  const kept = patched.items.filter((item) => times.get(folderKey(item.file.path)) !== null);
  const listed = new Set(kept.map((item) => folderKey(item.file.path)));
  const returning = restored.flatMap((item) => {
    const key = folderKey(item.file.path);
    const starredAt = times.get(key);
    return starredAt && !listed.has(key)
      ? [{ ...item, file: { ...item.file, starred_at: starredAt } }]
      : [];
  });
  if (kept.length === patched.items.length && returning.length === 0) return patched;
  return { ...patched, items: [...kept, ...returning] };
}
