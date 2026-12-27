import { useQuery } from "@tanstack/react-query";
import { fetchAppSettings, settingsKeys } from "@/entities/service/settings";

/** The "Draft threshold" setting; `null` until the settings are loaded. */
export function useDraftThreshold(): number | null {
  const { data } = useQuery({
    queryKey: settingsKeys.app,
    queryFn: ({ signal }) => fetchAppSettings(signal),
  });
  return data?.draft_caption_threshold.value ?? null;
}
