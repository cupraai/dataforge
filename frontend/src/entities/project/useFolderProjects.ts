import { useEffect, useRef } from "react";
import { useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query";

interface FolderProjectsOptions<Summary> {
  /** Prefix of every list of this kind of project; the folder's own key ends with its path. */
  listKey: QueryKey;
  read: (folder: string) => Promise<Summary[]>;
  folder: string | undefined;
  /** The folder listing's; projects count toward it, so outside changes re-read the list. */
  revision?: number;
  enabled?: boolean;
}

/** The projects of one kind in a folder. */
export function useFolderProjects<Summary>({
  listKey,
  read,
  folder,
  revision,
  enabled = true,
}: FolderProjectsOptions<Summary>) {
  const queryClient = useQueryClient();
  const seen = useRef({ folder, revision });

  useEffect(() => {
    const previous = seen.current;
    seen.current = { folder, revision };
    if (previous.folder !== folder || previous.revision === revision) return;
    void queryClient.invalidateQueries({ queryKey: [...listKey, folder], exact: true });
  }, [queryClient, listKey, folder, revision]);

  return useQuery({
    queryKey: [...listKey, folder],
    queryFn: () => read(folder ?? ""),
    enabled: enabled && Boolean(folder),
  });
}
