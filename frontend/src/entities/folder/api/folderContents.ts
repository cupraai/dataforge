import { serverEventsTabId } from "@/shared/api/eventStream";
import { requestJson } from "@/shared/api/http";
import type {
  FolderChangesResponse,
  FolderCountsResponse,
  FolderCoverOrder,
  FolderResponse,
  SubfolderStatsResponse,
} from "@/shared/types";

/** The tab id asks the server to watch the folder for this tab. */
function folderParams(folderPath?: string): URLSearchParams {
  const params = new URLSearchParams();
  if (folderPath) params.set("path", folderPath);
  params.set("tab", serverEventsTabId());
  return params;
}

export interface FetchFolderOptions {
  signal?: AbortSignal;
  /** A speculative read: the server neither watches it nor remembers it as the start folder. */
  prefetch?: boolean;
}

export async function fetchFolder(
  folderPath?: string,
  { signal, prefetch = false }: FetchFolderOptions = {},
): Promise<FolderResponse> {
  const params = folderParams(folderPath);
  if (prefetch) params.set("prefetch", "true");
  return requestJson<FolderResponse>(`/api/folders/contents?${params}`, { signal });
}

export async function fetchFolderChanges(
  folderPath: string,
  since: number,
  signal?: AbortSignal,
  /** The user is opening the folder, so the server remembers it as the one to start in. */
  opened = false,
): Promise<FolderChangesResponse> {
  const params = folderParams(folderPath);
  params.set("since", String(since));
  if (opened) params.set("opened", "true");
  return requestJson<FolderChangesResponse>(`/api/folders/changes?${params}`, { signal });
}

/** Counts of folders from anywhere; missing ones are absent from the answer. */
export async function fetchFolderCounts(
  folderPaths: readonly string[],
  signal?: AbortSignal,
): Promise<FolderCountsResponse> {
  const params = new URLSearchParams(folderPaths.map((path) => ["path", path]));
  return requestJson<FolderCountsResponse>(`/api/folders/counts?${params}`, { signal });
}

export async function fetchSubfolderStats(
  folderPath: string,
  cover: FolderCoverOrder,
  signal?: AbortSignal,
): Promise<SubfolderStatsResponse> {
  const params = new URLSearchParams({ path: folderPath, cover });
  return requestJson<SubfolderStatsResponse>(`/api/folders/subfolder-stats?${params}`, { signal });
}
