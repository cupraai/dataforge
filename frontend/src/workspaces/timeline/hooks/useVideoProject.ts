import { useCallback, useState } from "react";
import { saveVideoProject } from "@/entities/project/api/videoProjects";
import { useStoredProject, type StoredProjectState } from "@/entities/project/useStoredProject";
import type { VideoProjectDocument, VideoProjectSourceStatus } from "@/shared/types";
import type { Project } from "@/workspaces/timeline/lib/timeline";

export interface VideoProjectState extends Omit<StoredProjectState<Project>, "load"> {
  sources: VideoProjectSourceStatus[];
  setSources: (sources: VideoProjectSourceStatus[]) => void;
  load: (document: VideoProjectDocument) => void;
}

/** The open video project, and whether its source files are still as it knows them. */
export function useVideoProject(initial: VideoProjectDocument): VideoProjectState {
  const stored = useStoredProject(initial, saveVideoProject);
  const [sources, setSources] = useState(initial.sources);

  const { load: loadStored } = stored;
  const load = useCallback(
    (document: VideoProjectDocument) => {
      loadStored(document);
      setSources(document.sources);
    },
    [loadStored],
  );

  return { ...stored, sources, setSources, load };
}
