import type { QueryClient } from "@tanstack/react-query";
import { defaultRememberedSettings } from "@/entities/operation/definitions/registry";
import { NetworkError, requestJson } from "@/shared/api/http";
import { folderKey } from "@/shared/lib/folderPath";
import type { AutomationSettingsResponse } from "@/shared/types";

export type AutomationSettings = AutomationSettingsResponse;

export function emptyAutomationSettings(folderPath: string): AutomationSettings {
  return defaultRememberedSettings(folderPath);
}

async function fetchAutomationSettings(folderPath: string): Promise<AutomationSettings> {
  const params = new URLSearchParams({ path: folderPath });
  return requestJson<AutomationSettings>(`/api/preferences/automation?${params}`);
}

/**
 * Read fresh on every open. Rejects only while the backend is unreachable: no job could start then,
 * and a dialog opened on the defaults would save them over the folder's settings. Any other failure
 * resolves to the defaults, so a preferences fault cannot block a job.
 */
export function loadAutomationSettings(
  folderPath: string,
  queryClient: QueryClient,
): Promise<AutomationSettings> {
  return queryClient
    .query({
      queryKey: ["automation-settings", folderKey(folderPath)],
      queryFn: () => fetchAutomationSettings(folderPath),
      staleTime: 0,
      gcTime: 0,
    })
    .catch((error: unknown) => {
      if (error instanceof NetworkError) throw error;
      return emptyAutomationSettings(folderPath);
    });
}
