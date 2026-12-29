import type { FolderChangesResponse, FolderResponse, GalleryItem } from "@/shared/types";

export function applyFolderDelta(
  folder: FolderResponse,
  delta: FolderChangesResponse,
): FolderResponse {
  const orphanCount = delta.orphaned_candidate_count ?? folder.orphaned_candidate_count;
  const orphanChanged = orphanCount !== folder.orphaned_candidate_count;

  if (delta.changed.length === 0 && delta.removed.length === 0) {
    if (folder.revision === delta.revision && !orphanChanged) return folder;
    return {
      ...folder,
      orphaned_candidate_count: orphanCount,
      revision: delta.revision,
    };
  }

  const changedByPath = new Map(delta.changed.map((item) => [item.file.path, item]));
  const removedPaths = new Set(delta.removed);

  const items: GalleryItem[] = [];
  for (const item of folder.items) {
    if (removedPaths.has(item.file.path)) continue;

    const changed = changedByPath.get(item.file.path);
    if (changed) {
      changedByPath.delete(item.file.path);
      items.push(changed);
      continue;
    }

    items.push(item);
  }

  items.push(...changedByPath.values());

  return {
    ...folder,
    items,
    item_count: items.length,
    orphaned_candidate_count: orphanCount,
    revision: delta.revision,
  };
}
