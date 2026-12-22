import { useQuery } from "@tanstack/react-query";
import { systemSpecsQueryOptions } from "@/features/automation/lib/automationQueries";
import type { SystemSpecs } from "@/shared/types";

/** Each poll also shells out to nvidia-smi, which takes tens of milliseconds. */
export const REFRESH_INTERVAL_MS = 1_000;

/** Polls while `open`; a closed panel reads nothing. */
export function useSystemSpecs(
  open: boolean,
  intervalMs: number = REFRESH_INTERVAL_MS,
): SystemSpecs | null {
  // Cached across panel remounts, and a failed poll keeps the last known specs.
  const { data } = useQuery({
    ...systemSpecsQueryOptions(),
    enabled: open,
    // The polling cadence owns freshness; remounts and focus need no extra reads.
    staleTime: intervalMs,
    refetchOnWindowFocus: false,
    refetchInterval: open ? intervalMs : false,
    refetchIntervalInBackground: intervalMs === REFRESH_INTERVAL_MS,
  });

  return data ?? null;
}
