import { useQuery } from "@tanstack/react-query";
import { listAllStudioProjects, listStudioProjects } from "@/entities/project/api/studioProjects";
import { useFolderProjects } from "@/entities/project/useFolderProjects";

/** Prefix of every list of Studio projects, for invalidating them all at once. */
export const STUDIO_PROJECTS_QUERY_KEY = ["studio-projects"] as const;

export function useAllStudioProjects() {
  return useQuery({
    queryKey: [...STUDIO_PROJECTS_QUERY_KEY, "all"],
    queryFn: async () => (await listAllStudioProjects()).projects,
  });
}

export function useStudioProjectList(
  folder: string | undefined,
  enabled = true,
  revision?: number,
) {
  return useFolderProjects({
    listKey: STUDIO_PROJECTS_QUERY_KEY,
    read: async (path) => (await listStudioProjects(path)).projects,
    folder,
    revision,
    enabled,
  });
}
