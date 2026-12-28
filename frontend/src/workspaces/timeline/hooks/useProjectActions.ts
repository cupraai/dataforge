import {
  openVideoProject,
  readVideoProjectVersion,
  saveVideoProject,
} from "@/entities/project/api/videoProjects";
import type { EditorNotice } from "@/entities/project/editorNotice";
import { useProjectSwitch } from "@/entities/project/useProjectSwitch";
import { VIDEO_PROJECTS_QUERY_KEY } from "@/entities/project/useVideoProjectList";
import type { VideoProjectState } from "@/workspaces/timeline/hooks/useVideoProject";
import type { PreviewEngine } from "@/workspaces/timeline/lib/previewEngine";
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
  const { open, duplicate } = useProjectSwitch({
    state,
    read: openVideoProject,
    save: saveVideoProject,
    listKey: VIDEO_PROJECTS_QUERY_KEY,
    say,
    onOpened: (opened) => {
      engine.pause();
      state.load(opened);
      onReplaced();
      engine.seek(0);
    },
    onOpenElsewhere: onOpenProject,
  });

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
