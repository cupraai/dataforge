import { useState } from "react";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { VISION_MODEL_QUERY_KEY } from "@/entities/service/visionLlm";
import { jobKeys } from "@/entities/operation/jobQueries";
import { formatApiError } from "@/shared/api/http";
import type { AppSettingKey, AppSettingsResponse, AppSettingsUpdate } from "@/shared/types";
import { fetchAppSettings, saveAppSettings, settingsKeys } from "@/entities/service/settings";
import { parseSetting, savedText, updatedKeys, withUpdate } from "@/entities/service/settingsForm";

const SAVE_KEY = ["save-app-settings"] as const;

/** A value that was not taken, kept in its field with the reason. */
export interface SettingRefusal {
  text: string;
  message: string;
}

/** Reads again what a changed setting feeds: another server, or another retention window. */
function refreshReaders(client: QueryClient, keys: readonly AppSettingKey[]) {
  const touched = (...wanted: AppSettingKey[]) => wanted.some((key) => keys.includes(key));
  if (touched("vision_base_url", "vision_api_key", "vision_model")) {
    void client.resetQueries({ queryKey: VISION_MODEL_QUERY_KEY });
  }
  if (touched("comfy_base_url")) {
    void client.invalidateQueries({ queryKey: ["comfy-presets"] });
  }
  if (touched("ai_toolkit_base_url", "fizgig_base_url")) {
    void client.invalidateQueries({ queryKey: jobKeys.external });
  }
  if (touched("job_history_days")) {
    void client.invalidateQueries({ queryKey: jobKeys.live });
    void client.invalidateQueries({ queryKey: jobKeys.total });
  }
}

/** The server's settings. Every change shows at once and is saved right away. */
export function useAppSettings() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: settingsKeys.app,
    queryFn: ({ signal }) => fetchAppSettings(signal),
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
  });
  const [refusals, setRefusals] = useState<Partial<Record<AppSettingKey, SettingRefusal>>>({});

  const { mutate } = useMutation({
    mutationKey: SAVE_KEY,
    // One at a time, so the answers arrive in the order of the edits.
    scope: { id: SAVE_KEY[0] },
    mutationFn: saveAppSettings,
    onSuccess: (saved, update) => {
      // A later edit already shows; its own answer brings this one's too.
      if (queryClient.isMutating({ mutationKey: SAVE_KEY }) <= 1) {
        queryClient.setQueryData(settingsKeys.app, saved);
      }
      refreshReaders(queryClient, updatedKeys(update));
    },
    onError: (error, update) => {
      const message = formatApiError(error);
      setRefusals((current) => {
        const next = { ...current };
        for (const key of updatedKeys(update)) {
          next[key] = { text: String(update[key] ?? ""), message };
        }
        return next;
      });
      void queryClient.invalidateQueries({ queryKey: settingsKeys.app });
    },
  });

  const clearRefusals = (keys: readonly AppSettingKey[]) => {
    setRefusals((current) => {
      if (!keys.some((key) => key in current)) return current;
      const next = { ...current };
      for (const key of keys) delete next[key];
      return next;
    });
  };

  const apply = (update: AppSettingsUpdate) => {
    clearRefusals(updatedKeys(update));
    void queryClient.cancelQueries({ queryKey: settingsKeys.app });
    queryClient.setQueryData<AppSettingsResponse>(
      settingsKeys.app,
      (current) => current && withUpdate(current, update),
    );
    mutate(update);
  };

  const save = (key: AppSettingKey, text: string) => {
    const state = queryClient.getQueryData<AppSettingsResponse>(settingsKeys.app)?.[key];
    if (!state) return;
    if (text.trim() === savedText(state)) {
      clearRefusals([key]);
      return;
    }
    const parsed = parseSetting(key, state, text);
    if ("error" in parsed) {
      setRefusals((current) => ({ ...current, [key]: { text, message: parsed.error } }));
      return;
    }
    apply({ [key]: parsed.value });
  };

  return {
    settings: query.data,
    loadError: query.isError ? formatApiError(query.error) : null,
    refusals,
    save,
    reset: (keys: AppSettingKey[]) => apply({ reset: keys }),
    /** The user is typing again, so the old complaint no longer fits the text. */
    clearRefusal: (key: AppSettingKey) => clearRefusals([key]),
  };
}
