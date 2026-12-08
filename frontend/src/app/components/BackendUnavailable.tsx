import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BACKEND_UNREACHABLE, NetworkError, requestJson } from "@/shared/api/http";
import { useOptionalStreamConnected } from "@/shared/events/serverEvents";
import { iconCircleAlert } from "@/shared/icons";
import type { HealthResponse } from "@/shared/types";
import { EmptyState } from "@/shared/ui/EmptyState";
import { DialogShell } from "@/shared/ui/DialogShell";

export const HEALTH_POLL_MS = 2_000;
/** A server that accepts the connection but never answers is as down as one that refuses it. */
export const HEALTH_TIMEOUT_MS = 5_000;

function isUnreachable(error: unknown): boolean {
  return error instanceof NetworkError;
}

/** Covers the whole app while the API does not answer, and lifts once it does. */
export function BackendUnavailable() {
  const queryClient = useQueryClient();
  const connected = useOptionalStreamConnected();
  const { error, isFetching, refetch } = useQuery({
    queryKey: ["health"],
    queryFn: async ({ signal }) => {
      // A plain timer rather than AbortSignal.timeout, which fake timers in tests cannot drive.
      const timeout = new AbortController();
      const timer = setTimeout(
        () => timeout.abort(new DOMException("The API did not answer", "TimeoutError")),
        HEALTH_TIMEOUT_MS,
      );
      try {
        return await requestJson<HealthResponse>("/api/health", {
          signal: AbortSignal.any([signal, timeout.signal]),
        });
      } finally {
        clearTimeout(timer);
      }
    },
    // Two quick retries ride out a blip without leaving a dead app on screen for long.
    retry: (failureCount, failure) => isUnreachable(failure) && failureCount < 2,
    refetchInterval: (query) => (isUnreachable(query.state.error) ? HEALTH_POLL_MS : false),
  });

  // The event stream is the first to notice the API going away or coming back.
  const lastConnectedRef = useRef(connected);
  useEffect(() => {
    if (lastConnectedRef.current === connected) return;
    lastConnectedRef.current = connected;
    void refetch();
  }, [connected, refetch]);

  // A refetch without data clears its error, so a never-answering API would lift the cover.
  const [down, setDown] = useState(false);
  if (!isFetching && isUnreachable(error) !== down) setDown(isUnreachable(error));

  // Views show nothing while the backend is down, so re-read them once it answers.
  const wasDownRef = useRef(down);
  useEffect(() => {
    if (wasDownRef.current === down) return;
    wasDownRef.current = down;
    if (down) return;
    void queryClient.invalidateQueries({ predicate: (query) => isUnreachable(query.state.error) });
  }, [down, queryClient]);

  if (!down) return null;

  return (
    <DialogShell
      block="backend-unavailable"
      label={BACKEND_UNREACHABLE.title}
      role="alertdialog"
      escape="none"
      busy
      enterAnimation="none"
      onClose={() => undefined}
    >
      <EmptyState
        icon={iconCircleAlert}
        title={BACKEND_UNREACHABLE.title}
        description={BACKEND_UNREACHABLE.description}
        variant="error"
        role="alert"
      />
    </DialogShell>
  );
}
