import { useQuery, useQueryClient } from "@tanstack/react-query";
import { applyServiceStatusEvent } from "@/entities/service/applyServiceStatusEvent";
import {
  comfyPresetsQueryOptions,
  visionModelQueryOptions,
} from "@/entities/service/automationQueries";
import { SERVICE_POLL_MS } from "@/entities/service/servicePoll";
import { useServerEvent, useStreamConnected } from "@/shared/events/serverEvents";

function fallbackPollMs(streamConnected: boolean): number | false {
  if (streamConnected || document.visibilityState !== "visible") return false;
  return SERVICE_POLL_MS;
}

/**
 * Headless runtime mounted once at app root. Keeps Vision server and ComfyUI status synced via
 * SSE across the whole app, falling back to periodic polling only while SSE is disconnected.
 */
export function ServiceStatusSync() {
  const queryClient = useQueryClient();
  const streamConnected = useStreamConnected();

  useServerEvent((event) => {
    applyServiceStatusEvent(queryClient, event);
  });

  useQuery({
    ...visionModelQueryOptions(),
    refetchInterval: () => fallbackPollMs(streamConnected),
  });
  useQuery({
    ...comfyPresetsQueryOptions(),
    refetchInterval: () => fallbackPollMs(streamConnected),
  });

  return null;
}
