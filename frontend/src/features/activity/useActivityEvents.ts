import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { applyJobServerEvent } from "@/entities/operation/applyJobEvent";
import { applyVideoExportEvent } from "@/entities/project/useVideoExports";
import { useServerEvent } from "@/shared/events/serverEvents";
import type { ServerEvent } from "@/shared/types";

/**
 * Single dispatch seam for live Activity SSE frames (jobs, removed jobs, external training,
 * and timeline exports). Swapping to unified `run_progress` in T3.9 lands right here.
 */
export function applyActivityServerEvent(queryClient: QueryClient, event: ServerEvent): boolean {
  if (applyJobServerEvent(queryClient, event)) return true;
  if (applyVideoExportEvent(queryClient, event)) return true;
  return false;
}

export function useActivityEvents(): void {
  const queryClient = useQueryClient();
  useServerEvent((event) => {
    applyActivityServerEvent(queryClient, event);
  });
}
