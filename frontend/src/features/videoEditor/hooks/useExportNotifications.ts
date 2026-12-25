import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { NotificationRecord, VideoProjectExportState } from "@/shared/types";
import { useNotificationActions, type ToastAction } from "@/shared/notifications/notifications";
import { VIDEO_EXPORTS_QUERY_KEY } from "@/features/videoEditor/hooks/useVideoExports";

/** Offers to open a finished export. The gallery passes null while the editor offers its own. */
export function useExportNotifications(
  onOpen: ((path: string) => void) | null,
  { key, label }: { key: string; label: string } = { key: "video-exports", label: "Open" },
) {
  const queryClient = useQueryClient();

  // Read from the cache, not a render: the outcome's event can land before a re-render.
  const actionFor = useCallback(
    (record: NotificationRecord): ToastAction | undefined => {
      if (!onOpen || record.variant !== "success" || !record.job_id) return undefined;
      const finished = queryClient
        .getQueryData<VideoProjectExportState[]>(VIDEO_EXPORTS_QUERY_KEY)
        ?.find((item) => item.id === record.job_id);
      if (!finished) return undefined;
      return { label, run: () => onOpen(finished.output_path) };
    },
    [label, onOpen, queryClient],
  );
  useNotificationActions(key, actionFor);
}
