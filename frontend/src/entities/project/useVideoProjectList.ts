import { useQuery } from "@tanstack/react-query";
import { listAllVideoProjects, listVideoProjects } from "@/entities/project/api/videoProjects";
import { useFolderProjects } from "@/entities/project/useFolderProjects";

/** Prefix of every draft list, for invalidating them all at once. */
export const VIDEO_PROJECTS_QUERY_KEY = ["video-projects"] as const;

/** Drafts from every folder, for the editor's list; re-read each time it opens. */
export function useAllVideoProjects() {
  return useQuery({
    queryKey: [...VIDEO_PROJECTS_QUERY_KEY, "all"],
    queryFn: async () => (await listAllVideoProjects()).projects,
  });
}

export function useVideoProjectList(folder: string | undefined, enabled = true, revision?: number) {
  return useFolderProjects({
    listKey: VIDEO_PROJECTS_QUERY_KEY,
    read: async (path) => (await listVideoProjects(path)).projects,
    folder,
    revision,
    enabled,
  });
}
