import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { folderTrashQueryOptions } from "@/features/folder/lib/folderQuery";
import { trashName } from "@/shared/lib/platform";

/**
 * The sentence that says what becomes of deleted files. Not every drive has a trash, so the
 * promise in `children` is made only for those that do.
 */
export function TrashNote({
  folders,
  children,
}: {
  /** Where the files are deleted from; nothing is said without one. */
  folders: readonly (string | undefined)[];
  children: ReactNode;
}) {
  const { data: undoable } = useQuery(
    folderTrashQueryOptions(folders.filter((folder) => folder !== undefined)),
  );
  if (undoable === undefined) return null;
  return undoable ? children : <>This drive has no {trashName()}, so this cannot be undone.</>;
}
