import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { makeVideoProject } from "@/entities/project/api/studioProjects";
import { notice, type EditorNotice } from "@/entities/project/editorNotice";
import { VIDEO_PROJECTS_QUERY_KEY } from "@/entities/project/useVideoProjectList";
import { formatApiError } from "@/shared/api/http";
import { useNotify } from "@/shared/notifications/notifications";
import { countOf } from "@/workspaces/studio/lib/story";

interface MakeVideoProjectOptions {
  path: string | null;
  /** Saves what is pending; false when that failed. */
  flush: () => Promise<boolean>;
  say: (message: EditorNotice | null) => void;
  /** Leaves Studio for the video editor. */
  onOpen: (projectPath: string) => void;
}

/** Hands the takes on show to the video editor, as a project of their own each time. */
export function useMakeVideoProject({ path, flush, say, onOpen }: MakeVideoProjectOptions) {
  const queryClient = useQueryClient();
  const notify = useNotify();
  const [busy, setBusy] = useState(false);
  const make = async () => {
    if (busy) return;
    setBusy(true);
    say(null);
    try {
      // The server reads the order and the picks from the saved project.
      if (!(await flush()) || path === null) {
        say(notice.refusal("This project could not be saved, so no video project was made."));
        return;
      }
      const made = await makeVideoProject(path);
      void queryClient.invalidateQueries({ queryKey: VIDEO_PROJECTS_QUERY_KEY });
      if (made.skipped.length > 0) {
        notify({
          variant: "warning",
          message: `The video editor cannot use ${countOf(made.skipped.length, "take")}: ${made.skipped.join(", ")}.`,
        });
      }
      onOpen(made.path);
    } catch (caught) {
      say(notice.error(formatApiError(caught)));
    } finally {
      setBusy(false);
    }
  };
  return { busy, make: () => void make() };
}
