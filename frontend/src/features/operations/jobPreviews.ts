import { queryOptions } from "@tanstack/react-query";
import { previewResize } from "@/entities/operation/api/startJob";
import { folderKey } from "@/shared/lib/folderPath";

/** What Resize starts from for the files in scope that are already edited. */
export function resizePreviewOptions(folder: string, paths: string[] | undefined) {
  return queryOptions({
    queryKey: ["resize-preview", folderKey(folder), paths ?? "all"],
    queryFn: ({ signal }) => previewResize(folder, paths, signal),
  });
}
