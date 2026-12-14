import { useCallback } from "react";
import { restoreDeletedMedia } from "@/features/gallery/api/media";
import { failureMessage, pathBaseName } from "@/features/gallery/lib/mediaActionMessages";
import { formatApiError } from "@/shared/api/http";
import { formatCount } from "@/shared/lib/format";
import { useNotify } from "@/shared/notifications/notifications";
import type { MediaDeleteResponse } from "@/shared/types";
import { trashName } from "@/shared/lib/platform";

/** Confirms a delete with Undo from the trash; silent where deletes are permanent. */
export function useDeleteUndoNotice() {
  const notify = useNotify();

  return useCallback(
    (responses: readonly MediaDeleteResponse[], refresh: () => void | Promise<void>) => {
      const recycled = responses.filter((response) => response.recycled.length > 0);
      if (recycled.length === 0) return;

      const undo = async () => {
        let threw = false;
        const missing: string[] = [];
        const failed: Array<{ path: string; error: unknown }> = [];
        try {
          for (const response of recycled) {
            const result = await restoreDeletedMedia(response.recycled, response.starred_at);
            missing.push(...result.missing);
            failed.push(...result.failed.map(({ path, detail }) => ({ path, error: detail })));
          }
        } catch (error) {
          threw = true;
          notify({
            variant: "danger",
            message: `Could not undo the delete: ${formatApiError(error)}`,
          });
        } finally {
          await refresh();
        }
        if (missing.length > 0) {
          const names = missing.map(pathBaseName).join(", ");
          notify({ variant: "warning", message: `No longer in the ${trashName()}: ${names}.` });
        }
        if (failed.length > 0) {
          notify({ variant: "danger", message: failureMessage("restore", failed) });
        }
        return !threw && missing.length === 0 && failed.length === 0;
      };

      const message =
        recycled.length === 1
          ? `Deleted ${pathBaseName(recycled[0].path)}.`
          : `Deleted ${formatCount(recycled.length)} files.`;
      notify({ variant: "success", message, undo });
    },
    [notify],
  );
}
