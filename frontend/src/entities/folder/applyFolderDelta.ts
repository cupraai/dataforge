import type { FolderChangesResponse, FolderResponse, GalleryItem } from "@/shared/types";

export function applyFolderDelta(
  folder: FolderResponse,
  delta: FolderChangesResponse,
): FolderResponse {
  if (delta.changed.length === 0 && delta.removed.length === 0) {
    return folder.revision === delta.revision ? folder : { ...folder, revision: delta.revision };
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
    revision: delta.revision,
  };
}
