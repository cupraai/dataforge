import type { CSSProperties } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  fetchVisionLlmInfo,
  VISION_MODEL_QUERY_KEY,
  visionModelLabel,
} from "@/entities/service/visionLlm";
import { REFRESH_INTERVAL_MS, useSystemSpecs } from "@/entities/service/useSystemSpecs";
import { comfyPresetsQueryOptions } from "@/entities/service/automationQueries";
import {
  levelClass,
  memoryPercent,
  temperatureLevel,
  usageLevel,
  type UsageLevel,
} from "@/entities/service/systemLevels";
import type { ActivityTab } from "@/entities/operation/activityPanelStore";
import { useHasActiveFilters, useHasActiveSearch } from "@/entities/folder/searchFilterStore";
import { useLiveActivity } from "@/features/activity/useLiveActivity";
import { externalJobProgressPercent } from "@/entities/operation/externalJobs";
import { isActiveJobStatus, jobTypeLabel, progressPercent } from "@/entities/operation/jobs";
import type { SettingsPageTarget } from "@/entities/preferences/settingsPage";
import { usePopupMenu } from "@/shared/hooks/usePopupMenu";
import { iconLoader2 } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatBytes, formatBytesValue, formatCount } from "@/shared/lib/format";
import { DURATION_QUICK_MS } from "@/shared/lib/motion";
import type { SystemSpecs } from "@/shared/types";
import { AnchoredLayer } from "@/shared/ui/AnchoredLayer";
import { Button } from "@/shared/ui/Button";
import { Icon } from "@/shared/ui/Icon";
import { Tooltip } from "@/shared/ui/Tooltip";

const STATUS_SPECS_POLL_MS = 5_000;
const STATUS_VISION_STALE_MS = 60_000;

interface StatusBarProps {
  starredView?: boolean;
  totalFiles: number;
  visibleFiles: number;
  captionedCount: number;
  subfolderCount?: number;
  onOpenActivity: (tab: ActivityTab) => void;
  onOpenSettingsPage: (target: SettingsPageTarget) => void;
}

function plural(count: number, singular: string): string {
  return `${formatCount(count)} ${count === 1 ? singular : `${singular}s`}`;
}

function MeterRow({
  label,
  valueText,
  percent,
  level = "normal",
}: {
  label: string;
  valueText: string;
  percent: number | null;
  level?: UsageLevel;
}) {
  const clamped = percent == null ? 0 : Math.min(100, Math.max(0, percent));
  return (
    <div className="status-sys__meter">
      <div className="status-sys__meter-head">
        <span className="status-sys__label">{label}</span>
        <span className={classNames("status-sys__value", levelClass("status-sys__value", level))}>
          {valueText}
        </span>
      </div>
      <span
        className="status-sys__track"
        role={percent != null ? "meter" : undefined}
        aria-label={percent != null ? label : undefined}
        aria-valuemin={percent != null ? 0 : undefined}
        aria-valuemax={percent != null ? 100 : undefined}
        aria-valuenow={percent != null ? Math.round(clamped) : undefined}
        aria-hidden={percent == null ? true : undefined}
      >
        <span
          className={classNames("status-sys__fill", levelClass("status-sys__fill", level))}
          style={{ width: `${clamped}%` }}
        />
      </span>
    </div>
  );
}

function SystemPopoverContent({
  specs,
  onOpenPerformance,
}: {
  specs: SystemSpecs;
  onOpenPerformance: () => void;
}) {
  const ramPct = memoryPercent(specs.memory_used_bytes, specs.memory_total_bytes);
  const vramPct =
    specs.gpu_available && specs.gpu_memory_bytes != null && specs.gpu_memory_used_bytes != null
      ? memoryPercent(specs.gpu_memory_used_bytes, specs.gpu_memory_bytes)
      : null;
  const gpuLoad = specs.gpu_load_percent ?? null;
  const gpuTemp = specs.gpu_temperature_celsius ?? null;
  const gpuPower = specs.gpu_power_watts ?? null;
  const gpuPowerLimit = specs.gpu_power_limit_watts ?? null;
  const cpuLoad = specs.cpu_load_percent ?? null;
  const cpuTemp = specs.cpu_temperature_celsius ?? null;

  return (
    <div className="status-sys">
      {specs.gpu_available && (
        <section className="status-sys__section">
          <h4>Graphics</h4>
          {gpuLoad != null && (
            <MeterRow
              label="Load"
              valueText={`${Math.round(gpuLoad)}%`}
              percent={gpuLoad}
              level={usageLevel(gpuLoad)}
            />
          )}
          {specs.gpu_memory_bytes != null && (
            <MeterRow
              label="VRAM"
              valueText={
                specs.gpu_memory_used_bytes != null
                  ? `${formatBytesValue(specs.gpu_memory_used_bytes)} / ${formatBytes(specs.gpu_memory_bytes)}`
                  : formatBytes(specs.gpu_memory_bytes)
              }
              percent={vramPct}
              level={vramPct != null ? usageLevel(vramPct) : "normal"}
            />
          )}
          {gpuTemp != null && (
            <MeterRow
              label="Temperature"
              valueText={`${Math.round(gpuTemp)} °C`}
              percent={gpuTemp}
              level={temperatureLevel(gpuTemp)}
            />
          )}
          {gpuPower != null && (
            <MeterRow
              label="Power"
              valueText={
                gpuPowerLimit != null
                  ? `${Math.round(gpuPower)} / ${Math.round(gpuPowerLimit)} W`
                  : `${Math.round(gpuPower)} W`
              }
              percent={gpuPowerLimit && gpuPowerLimit > 0 ? (100 * gpuPower) / gpuPowerLimit : null}
              level={
                gpuPowerLimit && gpuPowerLimit > 0
                  ? usageLevel((100 * gpuPower) / gpuPowerLimit)
                  : "normal"
              }
            />
          )}
        </section>
      )}

      <section className="status-sys__section">
        <h4>Processor and memory</h4>
        {cpuLoad != null && (
          <MeterRow
            label="CPU"
            valueText={`${Math.round(cpuLoad)}%`}
            percent={cpuLoad}
            level={usageLevel(cpuLoad)}
          />
        )}
        {cpuTemp != null && (
          <MeterRow
            label="Temperature"
            valueText={`${Math.round(cpuTemp)} °C`}
            percent={cpuTemp}
            level={temperatureLevel(cpuTemp)}
          />
        )}
        <MeterRow
          label="RAM"
          valueText={`${formatBytesValue(specs.memory_used_bytes)} / ${formatBytes(specs.memory_total_bytes)}`}
          percent={ramPct}
          level={ramPct != null ? usageLevel(ramPct) : "normal"}
        />
      </section>

      <Button size="sm" variant="text" onClick={onOpenPerformance}>
        All details
      </Button>
    </div>
  );
}

export function StatusBar({
  starredView = false,
  totalFiles,
  visibleFiles,
  captionedCount,
  subfolderCount = 0,
  onOpenActivity,
  onOpenSettingsPage,
}: StatusBarProps) {
  const hasActiveSearch = useHasActiveSearch();
  const hasActiveFilters = useHasActiveFilters();
  const filtered = hasActiveSearch || hasActiveFilters;
  const { jobs, externalJobs, videoExports } = useLiveActivity();
  const sysMenu = usePopupMenu();
  const specs = useSystemSpecs(true, sysMenu.open ? REFRESH_INTERVAL_MS : STATUS_SPECS_POLL_MS);

  const visionQuery = useQuery({
    queryKey: VISION_MODEL_QUERY_KEY,
    queryFn: fetchVisionLlmInfo,
    staleTime: STATUS_VISION_STALE_MS,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const comfyQuery = useQuery(comfyPresetsQueryOptions());

  const runningJob = jobs.find((job) => job.status === "running") ?? null;
  const queuedCount = jobs.filter((job) => job.status === "queued").length;
  const runningExport = videoExports[0] ?? null;
  const runningTraining =
    externalJobs.find((job) => job.status === "running" || job.status === "saving") ?? null;

  const folderOfFoldersOnly = !starredView && totalFiles === 0 && subfolderCount > 0;
  const captionPercent = totalFiles > 0 ? Math.floor((captionedCount / totalFiles) * 100) : 0;

  const visionInfo = visionQuery.data ?? null;
  const visionName = visionInfo ? visionModelLabel(visionInfo) : "Vision model";
  const visionTone = !visionInfo
    ? "idle"
    : !visionInfo.reachable
      ? "bad"
      : visionInfo.detail
        ? "attn"
        : "ok";
  const visionTip = !visionInfo
    ? "Vision server settings"
    : !visionInfo.reachable
      ? `Vision model is unreachable (${visionInfo.baseUrl})`
      : visionInfo.detail
        ? `${visionName}: ${visionInfo.detail}`
        : `${visionName} is ready`;

  const comfyAvailable = comfyQuery.data?.available ?? false;
  const comfyKnown = comfyQuery.data !== undefined;
  const comfyTone = !comfyKnown ? "idle" : comfyAvailable ? "ok" : "idle";
  const comfyTip = !comfyKnown
    ? "ComfyUI settings"
    : comfyAvailable
      ? "ComfyUI is ready"
      : "ComfyUI is not reachable";

  const hasGpuSummary = specs?.gpu_available && specs.gpu_load_percent != null;
  const vramSummary =
    specs?.gpu_available && specs.gpu_memory_bytes != null && specs.gpu_memory_used_bytes != null
      ? `${formatBytesValue(specs.gpu_memory_used_bytes)} / ${formatBytes(specs.gpu_memory_bytes)}`
      : null;
  const ramSummary = specs
    ? `${formatBytesValue(specs.memory_used_bytes)} / ${formatBytes(specs.memory_total_bytes)}`
    : null;

  const activeJobsInQueue = jobs.some((job) => isActiveJobStatus(job.status));

  return (
    <footer className="status-bar" aria-label="Status">
      <div className="status-bar__left">
        {folderOfFoldersOnly ? (
          <span>{plural(subfolderCount, "folder")}</span>
        ) : (
          <>
            <span>
              {filtered && totalFiles > 0
                ? `${formatCount(visibleFiles)} of ${plural(totalFiles, "file")}`
                : plural(totalFiles, "file")}
            </span>
            <span>
              {totalFiles > 0
                ? `${captionPercent}% captioned`
                : starredView
                  ? "No starred files"
                  : "Empty folder"}
            </span>
          </>
        )}
      </div>

      <span className="status-bar__grow" aria-hidden="true" />

      {runningJob ? (
        <button type="button" className="status-bar__job" onClick={() => onOpenActivity("jobs")}>
          <Icon icon={iconLoader2} spin className="status-bar__spinner" />
          <strong>{jobTypeLabel(runningJob)}</strong>
          {runningJob.total > 0 && (
            <span className="status-bar__job-count">
              {formatCount(runningJob.processed)} / {formatCount(runningJob.total)}
            </span>
          )}
          <span
            className="status-bar__job-bar"
            aria-hidden="true"
            style={{ "--status-progress": `${progressPercent(runningJob)}%` } as CSSProperties}
          />
          {queuedCount > 0 && <span>{formatCount(queuedCount)} queued</span>}
        </button>
      ) : runningExport ? (
        <button type="button" className="status-bar__job" onClick={() => onOpenActivity("jobs")}>
          <Icon icon={iconLoader2} spin className="status-bar__spinner" />
          <strong>Exporting {runningExport.output_name}</strong>
          <span className="status-bar__job-count">{Math.round(runningExport.progress * 100)}%</span>
          <span
            className="status-bar__job-bar"
            aria-hidden="true"
            style={
              {
                "--status-progress": `${Math.round(runningExport.progress * 100)}%`,
              } as CSSProperties
            }
          />
        </button>
      ) : runningTraining ? (
        <button
          type="button"
          className="status-bar__job"
          onClick={() => onOpenActivity("training")}
        >
          <Icon icon={iconLoader2} spin className="status-bar__spinner" />
          <strong>{runningTraining.name}</strong>
          <span className="status-bar__job-count">
            Step {formatCount(runningTraining.step)}
            {runningTraining.total_steps != null
              ? ` / ${formatCount(runningTraining.total_steps)}`
              : ""}
          </span>
          <span
            className="status-bar__job-bar"
            aria-hidden="true"
            style={
              {
                "--status-progress": `${externalJobProgressPercent(runningTraining)}%`,
              } as CSSProperties
            }
          />
        </button>
      ) : activeJobsInQueue && queuedCount > 0 ? (
        <button type="button" className="status-bar__job" onClick={() => onOpenActivity("jobs")}>
          <Icon icon={iconLoader2} spin className="status-bar__spinner" />
          <span>{formatCount(queuedCount)} queued</span>
        </button>
      ) : null}

      <span className="status-bar__grow" aria-hidden="true" />

      <div className="status-bar__right">
        <Tooltip content={visionTip} placement="top">
          <button
            type="button"
            className="status-bar__svc status-bar__svc--vision"
            onClick={() => onOpenSettingsPage({ section: "vision", page: "server" })}
          >
            <i className={classNames("status-bar__dot", `status-bar__dot--${visionTone}`)} />
            <span className="status-bar__svc-name">{visionName}</span>
          </button>
        </Tooltip>

        <Tooltip content={comfyTip} placement="top">
          <button
            type="button"
            className="status-bar__svc status-bar__svc--comfy"
            onClick={() => onOpenSettingsPage({ section: "integrations", page: "integrations" })}
          >
            <i className={classNames("status-bar__dot", `status-bar__dot--${comfyTone}`)} />
            <span>ComfyUI</span>
          </button>
        </Tooltip>

        {specs && (
          <div ref={sysMenu.rootRef} className="status-bar__sys-wrap">
            <button
              type="button"
              className="status-bar__svc status-bar__svc--hw"
              aria-label="Hardware usage"
              {...sysMenu.triggerProps}
            >
              {hasGpuSummary ? (
                <>
                  <span>GPU {Math.round(specs.gpu_load_percent!)}%</span>
                  {vramSummary && <span className="status-bar__hw-extra">{vramSummary}</span>}
                </>
              ) : (
                <>
                  {specs.cpu_load_percent != null && (
                    <span>CPU {Math.round(specs.cpu_load_percent)}%</span>
                  )}
                  {ramSummary && <span className="status-bar__hw-extra">{ramSummary}</span>}
                </>
              )}
            </button>

            <AnchoredLayer
              anchorRef={sysMenu.rootRef}
              floatingRef={sysMenu.panelRef}
              open={sysMenu.open}
              exitDuration={DURATION_QUICK_MS}
              placement="top-end"
              id={sysMenu.menuId}
              role="group"
              label="Hardware usage"
              className="status-bar__popover"
            >
              <SystemPopoverContent
                specs={specs}
                onOpenPerformance={() => {
                  sysMenu.close();
                  onOpenSettingsPage({ section: "about", page: "performance" });
                }}
              />
            </AnchoredLayer>
          </div>
        )}
      </div>
    </footer>
  );
}
