import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  cacheCardOptions,
  cardOptionsFromWire,
  cardOptionsToWire,
  readCardOptions,
  type GalleryCardOptions,
} from "@/entities/preferences/cardOptions";
import type { JobFilters } from "@/entities/preferences/jobFilterPreferences";
import {
  cacheJobFilters,
  jobFiltersFromWire,
  jobFiltersToWire,
  readJobFilters,
} from "@/entities/preferences/jobFilterPreferences";
import { putJson, requestJson } from "@/shared/api/http";
import {
  cacheEditorOptions,
  editorOptionsFromWire,
  editorOptionsToWire,
  readEditorOptions,
  type EditorOptions,
} from "@/entities/preferences/editorPreferences";
import { readStored, writeStored } from "@/shared/lib/storage";
import { mirroredPreference } from "@/shared/query/refreshPolicies";
import type {
  DesktopNotificationLevel,
  FolderCoverOrder,
  ThemePreference,
  UiSettingsResponse,
  UiSettingsUpdate,
} from "@/shared/types";

export interface UiSettings {
  showAutomationSpecs: boolean;
  theme: ThemePreference;
  keepCandidateMetadata: boolean;
  jobsDrawerFilters: JobFilters;
  galleryCards: GalleryCardOptions;
  /** Pixel snow behind the gallery. */
  gallerySnowfall: boolean;
  editor: EditorOptions;
  /** Leaves dot folders and folders the system marks hidden out of folder lists. */
  hideHiddenFolders: boolean;
  /** Which pictured files a folder card's mosaic shows. */
  folderCover: FolderCoverOrder;
  /** Mirrors notifications to the desktop while DataForge is in the background. */
  desktopNotifications: boolean;
  /** Which variants reach the desktop. */
  desktopNotificationLevel: DesktopNotificationLevel;
}

const AUTOMATION_SPECS_CACHE_KEY = "automation-specs-visible";
const KEEP_CANDIDATE_METADATA_CACHE_KEY = "keep-candidate-metadata";
const GALLERY_SNOWFALL_CACHE_KEY = "gallery-snowfall";
const HIDE_HIDDEN_FOLDERS_CACHE_KEY = "hide-hidden-folders";
const FOLDER_COVER_CACHE_KEY = "folder-cover";
const DESKTOP_NOTIFICATIONS_CACHE_KEY = "desktop-notifications";
const DESKTOP_NOTIFICATION_LEVEL_CACHE_KEY = "desktop-notification-level";
/** `index.html` reads this key before first paint; rename both together. */
export const THEME_CACHE_KEY = "ui-theme";

const UI_SETTINGS_QUERY_KEY = ["ui-settings"] as const;

const THEME_PREFERENCES: readonly string[] = [
  "system",
  "light",
  "dark",
] satisfies ThemePreference[];

const DESKTOP_NOTIFICATION_LEVELS: readonly string[] = [
  "all",
  "warnings",
  "errors",
] satisfies DesktopNotificationLevel[];

const FOLDER_COVER_ORDERS = ["oldest", "newest", "starred"] as const satisfies FolderCoverOrder[];

function parseFolderCover(raw: string | null | undefined): FolderCoverOrder {
  return FOLDER_COVER_ORDERS.find((order) => order === raw) ?? "newest";
}

function parseDesktopNotificationLevel(raw: string | null | undefined): DesktopNotificationLevel {
  return raw != null && DESKTOP_NOTIFICATION_LEVELS.includes(raw)
    ? (raw as DesktopNotificationLevel)
    : "all";
}

export function parseThemePreference(raw: string | null): ThemePreference {
  return raw !== null && THEME_PREFERENCES.includes(raw) ? (raw as ThemePreference) : "system";
}

function readCachedUiSettings(): UiSettings {
  return {
    showAutomationSpecs: readStored(AUTOMATION_SPECS_CACHE_KEY) === "true",
    theme: parseThemePreference(readStored(THEME_CACHE_KEY)),
    // On unless turned off: accepting without it loses the original's metadata.
    keepCandidateMetadata: readStored(KEEP_CANDIDATE_METADATA_CACHE_KEY) !== "false",
    jobsDrawerFilters: readJobFilters(),
    galleryCards: readCardOptions(),
    gallerySnowfall: readStored(GALLERY_SNOWFALL_CACHE_KEY) !== "false",
    editor: readEditorOptions(),
    hideHiddenFolders: readStored(HIDE_HIDDEN_FOLDERS_CACHE_KEY) === "true",
    folderCover: parseFolderCover(readStored(FOLDER_COVER_CACHE_KEY)),
    desktopNotifications: readStored(DESKTOP_NOTIFICATIONS_CACHE_KEY) === "true",
    desktopNotificationLevel: parseDesktopNotificationLevel(
      readStored(DESKTOP_NOTIFICATION_LEVEL_CACHE_KEY),
    ),
  };
}

function cacheUiSettings({
  showAutomationSpecs,
  keepCandidateMetadata,
  jobsDrawerFilters,
  galleryCards,
  gallerySnowfall,
  editor,
  hideHiddenFolders,
  folderCover,
  desktopNotifications,
  desktopNotificationLevel,
}: Partial<UiSettings>): void {
  if (showAutomationSpecs !== undefined) {
    writeStored(AUTOMATION_SPECS_CACHE_KEY, String(showAutomationSpecs));
  }
  if (keepCandidateMetadata !== undefined) {
    writeStored(KEEP_CANDIDATE_METADATA_CACHE_KEY, String(keepCandidateMetadata));
  }
  if (jobsDrawerFilters !== undefined) cacheJobFilters(jobsDrawerFilters);
  if (galleryCards !== undefined) cacheCardOptions(galleryCards);
  if (gallerySnowfall !== undefined) {
    writeStored(GALLERY_SNOWFALL_CACHE_KEY, String(gallerySnowfall));
  }
  if (editor !== undefined) cacheEditorOptions(editor);
  if (hideHiddenFolders !== undefined) {
    writeStored(HIDE_HIDDEN_FOLDERS_CACHE_KEY, String(hideHiddenFolders));
  }
  if (folderCover !== undefined) writeStored(FOLDER_COVER_CACHE_KEY, folderCover);
  if (desktopNotifications !== undefined) {
    writeStored(DESKTOP_NOTIFICATIONS_CACHE_KEY, String(desktopNotifications));
  }
  if (desktopNotificationLevel !== undefined) {
    writeStored(DESKTOP_NOTIFICATION_LEVEL_CACHE_KEY, desktopNotificationLevel);
  }
}

function parseUiSettingsResponse(data: UiSettingsResponse): UiSettings {
  return {
    showAutomationSpecs: Boolean(data.show_automation_specs),
    theme: data.theme,
    keepCandidateMetadata: data.keep_candidate_metadata,
    jobsDrawerFilters: jobFiltersFromWire(data.jobs_drawer_filters),
    galleryCards: cardOptionsFromWire(data.gallery_cards),
    gallerySnowfall: data.gallery_snowfall,
    editor: editorOptionsFromWire(data.editor),
    hideHiddenFolders: data.hide_hidden_folders,
    folderCover: parseFolderCover(data.folder_cover),
    desktopNotifications: Boolean(data.desktop_notifications),
    desktopNotificationLevel: parseDesktopNotificationLevel(data.desktop_notification_level),
  };
}

// Theme saves also call updateUiSettings outside React, so they share the same queue.
let pendingUiSave: Promise<unknown> = Promise.resolve();

async function fetchUiSettings(signal: AbortSignal): Promise<UiSettings> {
  await pendingUiSave;
  signal.throwIfAborted();
  const settings = parseUiSettingsResponse(
    await requestJson<UiSettingsResponse>("/api/preferences/ui", { signal }),
  );
  signal.throwIfAborted();
  cacheUiSettings(settings);
  return settings;
}

export function updateUiSettings(partial: Partial<UiSettings>): Promise<UiSettings> {
  cacheUiSettings(partial);

  const body: UiSettingsUpdate = {};
  if (partial.showAutomationSpecs !== undefined) {
    body.show_automation_specs = partial.showAutomationSpecs;
  }
  if (partial.theme !== undefined) body.theme = partial.theme;
  if (partial.keepCandidateMetadata !== undefined) {
    body.keep_candidate_metadata = partial.keepCandidateMetadata;
  }
  if (partial.jobsDrawerFilters !== undefined) {
    body.jobs_drawer_filters = jobFiltersToWire(partial.jobsDrawerFilters);
  }
  if (partial.galleryCards !== undefined) {
    body.gallery_cards = cardOptionsToWire(partial.galleryCards);
  }
  if (partial.gallerySnowfall !== undefined) body.gallery_snowfall = partial.gallerySnowfall;
  if (partial.editor !== undefined) body.editor = editorOptionsToWire(partial.editor);
  if (partial.hideHiddenFolders !== undefined) {
    body.hide_hidden_folders = partial.hideHiddenFolders;
  }
  if (partial.folderCover !== undefined) body.folder_cover = partial.folderCover;
  if (partial.desktopNotifications !== undefined) {
    body.desktop_notifications = partial.desktopNotifications;
  }
  if (partial.desktopNotificationLevel !== undefined) {
    body.desktop_notification_level = partial.desktopNotificationLevel;
  }

  const save = pendingUiSave.then(async () =>
    parseUiSettingsResponse(await putJson<UiSettingsResponse>("/api/preferences/ui", body)),
  );
  // A failed write must not prevent later choices from reaching the server.
  pendingUiSave = save.catch(() => {});
  return save;
}

export function uiSettingsQueryOptions() {
  return queryOptions({
    queryKey: UI_SETTINGS_QUERY_KEY,
    queryFn: ({ signal }) => fetchUiSettings(signal),
    ...mirroredPreference(readCachedUiSettings),
  });
}

export function useUiSettings(): UiSettings {
  return useQuery(uiSettingsQueryOptions()).data;
}

/** Applies a change at once and persists it in the background; a failed save is ignored. */
export function useUpdateUiSettings() {
  const queryClient = useQueryClient();

  const { mutate } = useMutation({
    // Save replies are whole snapshots; the local partial already holds the latest intent.
    mutationFn: updateUiSettings,
    onMutate: async (partial: Partial<UiSettings>) => {
      await queryClient.cancelQueries({ queryKey: UI_SETTINGS_QUERY_KEY });
      queryClient.setQueryData<UiSettings>(
        UI_SETTINGS_QUERY_KEY,
        (current) => current && { ...current, ...partial },
      );
    },
  });

  return mutate;
}
