import { useQueryClient } from "@tanstack/react-query";
import { folderPathsEqual } from "@/features/folder/lib/folderPath";
import {
  openVideoProject,
  readVideoProjectVersion,
  saveVideoProject,
} from "@/features/videoEditor/api/videoProjects";
import type { VideoProjectState } from "@/features/videoEditor/hooks/useVideoProject";
import { VIDEO_PROJECTS_QUERY_KEY } from "@/features/videoEditor/hooks/useVideoProjectList";
import { notice, type EditorNotice } from "@/features/videoEditor/lib/editorNotice";
import type { PreviewEngine } from "@/features/videoEditor/lib/previewEngine";
import { newId, type Project } from "@/features/videoEditor/lib/timeline";
import { formatApiError } from "@/shared/api/http";
import type { VideoProjectVersionSummary } from "@/shared/types";

/** Opening another project, continuing in a copy, and going back to a kept version. */
export function useProjectActions({
  state,
  engine,
  say,
  onReplaced,
  onOpenProject,
}: {
  state: VideoProjectState;
  engine: PreviewEngine;
  say: (message: EditorNotice) => void;
  /** The timeline is another one now, so what was chosen on it is gone. */
  onReplaced: () => void;
  /** Moves the app to the project's folder first, as if opened from its gallery. */
  onOpenProject?: (path: string) => Promise<void>;
}) {
  const queryClient = useQueryClient();

  const open = async (path: string) => {
    if (!(await state.flush())) {
      say(notice.refusal("This project could not be saved, so no other one was opened."));
      return;
    }
    try {
      const opened = await openVideoProject(path);
      if (onOpenProject && !folderPathsEqual(opened.folder, state.folder)) {
        await onOpenProject(path);
      }
      engine.pause();
      state.load(opened);
      onReplaced();
      engine.seek(0);
    } catch (caught) {
      say(notice.error(formatApiError(caught)));
    }
  };

  /** Saves a copy under a new id and name, then carries on editing the copy. */
  const duplicate = async () => {
    if (!(await state.flush())) {
      say(notice.refusal("This project could not be saved, so it was not duplicated."));
      return;
    }
    try {
      const copy: Project = {
        ...state.project,
        id: newId(),
        name: `${state.project.name} copy`.slice(0, 120),
        revision: 0,
      };
      const saved = await saveVideoProject(state.folder, null, null, copy);
      void queryClient.invalidateQueries({ queryKey: VIDEO_PROJECTS_QUERY_KEY });
      await open(saved.path);
    } catch (caught) {
      say(notice.error(formatApiError(caught)));
    }
  };

  /** A stored version replaces the timeline as one undoable edit of this same project. */
  const restore = async (version: VideoProjectVersionSummary) => {
    const stored = await readVideoProjectVersion(version.id, state.folder);
    const current = state.project;
    engine.pause();
    state.commit({
      ...stored.project,
      id: current.id,
      revision: current.revision,
      created_at: current.created_at,
      updated_at: current.updated_at,
    });
    const restored = new Set(stored.sources.map((status) => status.source_id));
    state.setSources([
      ...state.sources.filter((status) => !restored.has(status.source_id)),
      ...stored.sources,
    ]);
    onReplaced();
  };

  return { open, duplicate, restore };
}
