import { useCallback } from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useOptionalServerEvent } from "@/shared/events/serverEvents";
import type { ServerEvent, VideoProjectExportState } from "@/shared/types";
import {
  cancelVideoProjectExport,
  listVideoProjectExports,
} from "@/entities/project/api/videoProjects";

export const VIDEO_EXPORTS_QUERY_KEY = ["video-project-exports"] as const;

/** While one is running, in case the event stream is down (a hidden tab gives it up). */
const RUNNING_POLL_MS = 2000;

/** One empty list, so consumers that memoize on it settle before the first fetch lands. */
const NO_EXPORTS: VideoProjectExportState[] = [];

/** The later of two copies: a finished export never goes back to running, nor progress back. */
function newer(
  known: VideoProjectExportState | undefined,
  incoming: VideoProjectExportState,
): VideoProjectExportState {
  if (!known) return incoming;
  if (known.status !== "running" && incoming.status === "running") return known;
  if (known.status === "running" && incoming.status === "running") {
    return incoming.progress >= known.progress ? incoming : known;
  }
  return incoming;
}

export function mergeExport(
  current: VideoProjectExportState[] | undefined,
  state: VideoProjectExportState,
): VideoProjectExportState[] {
  const known = current?.find((item) => item.id === state.id);
  const others = (current ?? []).filter((item) => item.id !== state.id);
  return [newer(known, state), ...others].sort((a, b) => b.started_at.localeCompare(a.started_at));
}

/**
 * Applies one timeline export SSE event into the query cache.
 * Isolated here so switching `video_project_export` to `run_progress` in T3.9 is surgical.
 */
export function applyVideoExportEvent(queryClient: QueryClient, event: ServerEvent): boolean {
  if (event.type !== "video_project_export") return false;
  queryClient.setQueryData<VideoProjectExportState[]>(VIDEO_EXPORTS_QUERY_KEY, (current) =>
    mergeExport(current, event.export),
  );
  return true;
}

/** Every export the server knows about, kept current by its broadcast events. */
export function useVideoExports({ listen = true }: { listen?: boolean } = {}) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: VIDEO_EXPORTS_QUERY_KEY,
    queryFn: async () => (await listVideoProjectExports()).exports,
    meta: { pushFed: true },
    staleTime: Infinity,
    refetchInterval: (query) =>
      query.state.data?.some((item) => item.status === "running") ? RUNNING_POLL_MS : false,
  });

  useOptionalServerEvent((event) => {
    if (!listen) return;
    applyVideoExportEvent(queryClient, event);
  });

  const track = useCallback(
    (state: VideoProjectExportState) =>
      queryClient.setQueryData<VideoProjectExportState[]>(VIDEO_EXPORTS_QUERY_KEY, (current) =>
        mergeExport(current, state),
      ),
    [queryClient],
  );

  const cancel = useCallback(
    async (id: string) => track(await cancelVideoProjectExport(id)),
    [track],
  );

  return { exports: query.data ?? NO_EXPORTS, track, cancel };
}
