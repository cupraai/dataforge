import { useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { GalleryCardOptions } from "@/entities/preferences/cardOptions";
import { jobKeys } from "@/entities/operation/jobQueries";
import { comfyPresetsQueryOptions } from "@/entities/service/automationQueries";
import { VISION_MODEL_QUERY_KEY } from "@/entities/service/visionLlm";
import { formatApiError } from "@/shared/api/http";
import { VIDEO_KEYFRAME_COUNT } from "@/shared/constants";
import { useOptionalStreamConnected } from "@/shared/events/serverEvents";
import { useTabList } from "@/shared/hooks/useTabList";
import { iconPlug } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { useUiSettings, useUpdateUiSettings } from "@/entities/preferences/uiPreferences";
import type {
  AppSettingKey,
  AppSettingsResponse,
  FolderCoverOrder,
  ProbedService,
} from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { Checkbox } from "@/shared/ui/Checkbox";
import { Dialog } from "@/shared/ui/Dialog";
import { FieldGroup } from "@/shared/ui/Field";
import { Icon } from "@/shared/ui/Icon";
import { SearchInput } from "@/shared/ui/SearchInput";
import { SegmentedControl } from "@/shared/ui/SegmentedControl";
import { TabList } from "@/shared/ui/TabList";
import { probeService } from "@/entities/service/settings";
import { useAppSettings } from "@/features/settings/useAppSettings";
import { savedText } from "@/entities/service/settingsForm";
import type { SettingsPageTarget } from "@/entities/preferences/settingsPage";
import {
  findSettings,
  SETTINGS_SECTIONS,
  type Group,
  type Page,
  type SettingHit,
} from "@/features/settings/settingsSections";
import { AboutSection } from "./AboutSection";
import { ConnectionStatus, type ProbeState } from "./ConnectionStatus";
import { DeleteAllJobsRow } from "./DeleteAllJobsRow";
import { EditorPreferenceSettings } from "./EditorPreferenceSettings";
import { GalleryCardSettings } from "./GalleryCardSettings";
import { ModelMenu } from "./ModelMenu";
import { NotificationsSection } from "./NotificationsSection";
import { PerformanceSection } from "./PerformanceSection";
import { RememberedDataGroup } from "./RememberedDataGroup";
import { SettingInput } from "./SettingInput";
import { SettingsGroup } from "./SettingsGroup";
import { StorageSection } from "./StorageSection";
import { ThemePicker } from "./ThemePicker";

const SECTION_IDS = SETTINGS_SECTIONS.map((entry) => entry.id);

const FOLDER_COVER_OPTIONS: { value: FolderCoverOrder; label: string }[] = [
  { value: "oldest", label: "Oldest created" },
  { value: "newest", label: "Newest created" },
  { value: "starred", label: "Starred" },
];

const PROBE_URL_KEY: Record<ProbedService, AppSettingKey> = {
  vision: "vision_base_url",
  comfy: "comfy_base_url",
  ai_toolkit: "ai_toolkit_base_url",
  fizgig: "fizgig_base_url",
};

/** Editing one of these makes the last test result for that service stale. */
const PROBE_OF: Partial<Record<AppSettingKey, ProbedService>> = {
  vision_base_url: "vision",
  vision_api_key: "vision",
  comfy_base_url: "comfy",
  ai_toolkit_base_url: "ai_toolkit",
  fizgig_base_url: "fizgig",
};

const FULL_HD_MEGAPIXELS = (1920 * 1080) / 1024 ** 2;

/** What the video budgets come to for a clip as long as the model ever looks at. */
function videoBudgetNote(settings: AppSettingsResponse): string {
  const wanted = settings.video_keyframes_per_second.value * 15 + 2;
  const frames = Math.min(
    Math.max(wanted, VIDEO_KEYFRAME_COUNT),
    settings.video_max_keyframes.value,
  );
  const budget = settings.video_frame_max_pixels.value / 1024 ** 2;
  return (
    `A 15-second clip sends ${frames} frames. A 1920 × 1080 frame from a short clip is sent at ` +
    `about ${Math.min(budget, FULL_HD_MEGAPIXELS).toFixed(2)} MP.`
  );
}

interface SettingsDialogProps {
  onClose: () => void;
  /** Opens on this page instead of the first. */
  initialPage?: SettingsPageTarget;
}

/** Every setting of the app. A change acts and is saved at once; there is nothing to confirm. */
export function SettingsDialog({ onClose, initialPage }: SettingsDialogProps) {
  const queryClient = useQueryClient();
  const streamConnected = useOptionalStreamConnected();
  const { settings, loadError, refusals, save, reset, clearRefusal } = useAppSettings();
  const ui = useUiSettings();
  const updateUi = useUpdateUiSettings();
  const [target, setTarget] = useState<SettingsPageTarget>(
    initialPage ?? { section: "appearance", page: "appearance" },
  );
  const [query, setQuery] = useState("");
  const [openedHit, setOpenedHit] = useState<SettingHit | null>(null);
  const [probes, setProbes] = useState<Partial<Record<ProbedService, ProbeState>>>({});
  const probeTokensRef = useRef(new Map<ProbedService, number>());
  /** Text typed but not saved yet, which a connection test must already use. */
  const typedRef = useRef<Partial<Record<AppSettingKey, string>>>({});
  const [confirmingJobDelete, setConfirmingJobDelete] = useState(false);

  const section =
    SETTINGS_SECTIONS.find((entry) => entry.id === target.section) ?? SETTINGS_SECTIONS[0];
  const page = section.pages.find((entry) => entry.id === target.page) ?? section.pages[0];

  const sectionTabs = useTabList(
    SECTION_IDS,
    section.id,
    (id) => {
      const next = SETTINGS_SECTIONS.find((entry) => entry.id === id)!;
      setTarget({ section: id, page: next.pages[0].id });
    },
    "vertical",
  );
  const pageTabs = useTabList(
    section.pages.map((entry) => entry.id),
    page.id,
    (id) => setTarget({ section: section.id, page: id }),
  );
  const hits = query.trim() ? findSettings(query) : null;

  const dropProbe = (key: AppSettingKey) => {
    const service = PROBE_OF[key];
    if (!service) return;
    probeTokensRef.current.set(service, (probeTokensRef.current.get(service) ?? 0) + 1);
    setProbes(({ [service]: _stale, ...rest }) => rest);
  };

  const testConnection = async (service: ProbedService) => {
    if (!settings) return;
    const textOf = (key: AppSettingKey) => typedRef.current[key] ?? savedText(settings[key]);
    const probedUrl = textOf(PROBE_URL_KEY[service]).trim();
    const token = (probeTokensRef.current.get(service) ?? 0) + 1;
    probeTokensRef.current.set(service, token);
    setProbes((current) => ({ ...current, [service]: { status: "testing" } }));
    let next: ProbeState;
    try {
      const result = await probeService({
        service,
        base_url: probedUrl,
        api_key: service === "vision" ? textOf("vision_api_key").trim() || null : null,
      });
      next = { status: "done", result };
      // While connected, the backend pushes probe outcomes globally over SSE.
      if (!streamConnected) {
        const savedUrl = savedText(settings[PROBE_URL_KEY[service]]).trim();
        if (probedUrl.replace(/\/+$/, "") === savedUrl.replace(/\/+$/, "")) {
          if (service === "vision") {
            void queryClient.invalidateQueries({ queryKey: VISION_MODEL_QUERY_KEY });
          } else if (service === "comfy") {
            void queryClient.invalidateQueries({ queryKey: comfyPresetsQueryOptions().queryKey });
          } else {
            void queryClient.invalidateQueries({ queryKey: jobKeys.external });
          }
        }
      }
    } catch (error) {
      next = { status: "failed", message: formatApiError(error) };
    }
    if (probeTokensRef.current.get(service) !== token) return;
    setProbes((current) => ({ ...current, [service]: next }));
  };

  const renderField = (key: AppSettingKey) =>
    settings && (
      <SettingInput
        key={key}
        settingKey={key}
        state={settings[key]}
        refusal={refusals[key]}
        beside={
          key === "vision_model" ? (
            <ModelMenu
              value={settings.vision_model.value}
              probe={probes.vision}
              onAsk={() => void testConnection("vision")}
              onPick={(model) => save("vision_model", model)}
            />
          ) : undefined
        }
        onEdit={(text) => {
          typedRef.current[key] = text;
          clearRefusal(key);
          dropProbe(key);
        }}
        onSave={(text) => {
          // The key is never read back, so a test right after saving still needs it as typed.
          if (key !== "vision_api_key") delete typedRef.current[key];
          save(key, text);
        }}
        onReset={() => {
          delete typedRef.current[key];
          dropProbe(key);
          reset([key]);
        }}
      />
    );

  const renderRows = (rows: AppSettingKey[][]) =>
    rows.map((row) =>
      row.length > 1 ? (
        <div key={row.join()} className="settings-dialog__row" data-columns={row.length}>
          {row.map(renderField)}
        </div>
      ) : (
        renderField(row[0])
      ),
    );

  const renderGroup = (group: Group, extra?: ReactNode) => {
    const { probe, resets } = group;
    return (
      <SettingsGroup
        key={group.title}
        title={group.title}
        hint={group.hint}
        action={
          resets && (
            <Button
              size="xs"
              variant="text"
              aria-label={`Reset ${group.title}`}
              disabled={!resets.some((key) => settings?.[key].source === "saved")}
              onClick={() => reset(resets.filter((key) => settings?.[key].source === "saved"))}
            >
              Reset
            </Button>
          )
        }
      >
        {renderRows(group.rows)}
        {probe && (
          <div className="settings-dialog__probe">
            <Button
              icon={iconPlug}
              busy={probes[probe]?.status === "testing"}
              onClick={() => void testConnection(probe)}
            >
              Test connection
            </Button>
            <ConnectionStatus state={probes[probe]} />
          </div>
        )}
        {extra}
      </SettingsGroup>
    );
  };

  const renderServerPage = (entry: Page) => {
    if (loadError) {
      return (
        <p className="dialog__error" role="alert">
          {loadError}
        </p>
      );
    }
    if (!settings) return null;
    if (entry.id === "storage") {
      return (
        <StorageSection limitMb={settings.thumbnail_cache_max_mb.value}>
          {renderRows(entry.groups[0].rows)}
        </StorageSection>
      );
    }
    if (entry.id === "data") {
      return (
        <>
          {renderGroup(
            entry.groups[0],
            <DeleteAllJobsRow
              confirming={confirmingJobDelete}
              onConfirmingChange={setConfirmingJobDelete}
            />,
          )}
          <RememberedDataGroup />
        </>
      );
    }
    const groups = entry.groups.map((group) =>
      renderGroup(
        group,
        group.title === "Video" ? (
          <p className="settings-dialog__note">{videoBudgetNote(settings)}</p>
        ) : undefined,
      ),
    );
    return entry.columns ? <div className="settings-dialog__columns">{groups}</div> : groups;
  };

  const renderPage = (entry: Page) => {
    switch (entry.id) {
      case "appearance":
        return (
          <SettingsGroup
            title="Color scheme"
            hint="System follows your computer between light and dark."
          >
            <ThemePicker />
          </SettingsGroup>
        );
      case "gallery":
        return (
          <>
            <GalleryCardSettings
              value={ui.galleryCards}
              onChange={(galleryCards: GalleryCardOptions) => updateUi({ galleryCards })}
            />
            <SettingsGroup
              title="Folders"
              hint="Which folders are listed, and what their previews show."
            >
              <Checkbox
                variant="switch"
                label="Show hidden folders"
                hint="Folders named with a leading dot, or marked hidden by the system."
                checked={!ui.hideHiddenFolders}
                onChange={(show) => updateUi({ hideHiddenFolders: !show })}
              />
              <FieldGroup label="Folder mosaic">
                <SegmentedControl
                  label="Folder mosaic"
                  value={ui.folderCover}
                  options={FOLDER_COVER_OPTIONS}
                  onChange={(folderCover) => updateUi({ folderCover })}
                />
              </FieldGroup>
            </SettingsGroup>
            <SettingsGroup title="Background">
              <Checkbox
                variant="switch"
                label="Show snowfall"
                hint="Pixel snow behind the files. It stays off while your system asks for less motion."
                checked={ui.gallerySnowfall}
                onChange={(gallerySnowfall) => updateUi({ gallerySnowfall })}
              />
            </SettingsGroup>
          </>
        );
      case "editor":
        return (
          <EditorPreferenceSettings value={ui.editor} onChange={(editor) => updateUi({ editor })} />
        );
      case "notifications":
        return (
          <NotificationsSection
            desktop={ui.desktopNotifications}
            level={ui.desktopNotificationLevel}
            onDesktopChange={(desktopNotifications) => updateUi({ desktopNotifications })}
            onLevelChange={(desktopNotificationLevel) => updateUi({ desktopNotificationLevel })}
          />
        );
      case "about":
        return <AboutSection settings={settings ?? null} />;
      case "performance":
        return <PerformanceSection />;
      default:
        return renderServerPage(entry);
    }
  };

  return (
    <Dialog
      title="Settings"
      panelClassName="settings-dialog"
      suspended={confirmingJobDelete}
      onClose={onClose}
    >
      <div className="settings-dialog__layout">
        <div className="settings-dialog__side">
          <SearchInput
            label="Find a setting"
            placeholder="Find a setting"
            className="settings-dialog__search"
            value={query}
            onChange={setQuery}
          />
          {hits ? (
            <div className="settings-dialog__nav" role="group" aria-label="Settings found">
              {hits.map((hit) => (
                <button
                  key={`${hit.page}-${hit.label}`}
                  type="button"
                  className={classNames(
                    "settings-dialog__entry settings-dialog__entry--hit",
                    hit === openedHit && "settings-dialog__entry--active",
                  )}
                  aria-current={hit === openedHit || undefined}
                  onClick={() => {
                    setTarget({ section: hit.section, page: hit.page });
                    setOpenedHit(hit);
                  }}
                >
                  <Icon icon={hit.icon} className="settings-dialog__entry-icon" />
                  <span>
                    {hit.label}
                    <span className="settings-dialog__entry-where">{hit.where}</span>
                  </span>
                </button>
              ))}
              {hits.length === 0 && (
                <p className="settings-dialog__none" role="status">
                  No setting matches.
                </p>
              )}
            </div>
          ) : (
            <nav
              {...sectionTabs.tabListProps}
              aria-label="Settings sections"
              className="settings-dialog__nav"
            >
              {SETTINGS_SECTIONS.map((entry) => (
                <button
                  key={entry.id}
                  {...sectionTabs.tabProps(entry.id)}
                  className={classNames(
                    "settings-dialog__entry",
                    entry.id === section.id && "settings-dialog__entry--active",
                  )}
                >
                  <Icon icon={entry.icon} className="settings-dialog__entry-icon" />
                  {entry.label}
                </button>
              ))}
            </nav>
          )}
        </div>

        <div {...sectionTabs.panelProps(section.id)} className="settings-dialog__main">
          {section.pages.length > 1 && (
            <TabList
              tabs={pageTabs}
              label={section.label}
              item={(id) => ({ label: section.pages.find((entry) => entry.id === id)!.label })}
              className="settings-dialog__tabs"
            />
          )}
          <div
            key={page.id}
            {...(section.pages.length > 1 && pageTabs.panelProps(page.id))}
            className="settings-dialog__page"
          >
            {renderPage(page)}
          </div>
        </div>
      </div>
    </Dialog>
  );
}
