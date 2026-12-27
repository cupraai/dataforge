import { queryOptions } from "@tanstack/react-query";
import {
  previewAutoCaption,
  previewCaptionReplacements,
  previewCaptionRestore,
  previewResize,
} from "@/features/automation/api/jobs";
import { folderKey } from "@/features/folder/lib/folderPath";
import type { CaptionFormat, ReplaceCaptionsPreviewRequest } from "@/shared/types";

/** The outcomes only the server can work out, read by the job sheet and by a workflow's steps. */
export function autoCaptionPreviewOptions(
  folder: string,
  paths: string[] | undefined,
  format: CaptionFormat,
) {
  return queryOptions({
    queryKey: ["auto-caption-preview", folderKey(folder), paths ?? "all", format],
    queryFn: ({ signal }) => previewAutoCaption(folder, paths, format, signal),
  });
}

export function replacePreviewOptions(folder: string, body: ReplaceCaptionsPreviewRequest) {
  return queryOptions({
    queryKey: ["replace-captions-preview", folderKey(folder), body],
    queryFn: ({ signal }) => previewCaptionReplacements(folder, body, signal),
  });
}

export function resizePreviewOptions(folder: string, paths: string[] | undefined) {
  return queryOptions({
    queryKey: ["resize-preview", folderKey(folder), paths ?? "all"],
    queryFn: ({ signal }) => previewResize(folder, paths, signal),
  });
}

export function restorePreviewOptions(folder: string, paths: string[] | undefined) {
  return queryOptions({
    queryKey: ["restore-captions-preview", folderKey(folder), paths ?? "all"],
    queryFn: ({ signal }) => previewCaptionRestore(folder, paths, signal),
    // A folder without a backup answers an error at once.
    retry: false,
  });
}
