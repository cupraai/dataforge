import type { ReactNode } from "react";
import {
  levelClass,
  memoryPercent,
  temperatureLevel,
  usageLevel,
  type UsageLevel,
} from "@/entities/service/systemLevels";
import {
  iconChevronRight,
  iconCpu,
  iconGpu,
  iconLayers,
  iconMemoryStick,
  type AppIcon,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatBytes, formatBytesValue } from "@/shared/lib/format";
import type { SystemSpecs } from "@/shared/types";
import { Icon } from "@/shared/ui/Icon";
import { RollingNumber } from "@/shared/ui/RollingNumber";
import { Tooltip } from "@/shared/ui/Tooltip";

interface SystemPerformancePopoverProps {
  specs: SystemSpecs;
  onOpenPerformance: () => void;
}

function usedOf(used: number, total: number): ReactNode {
  return (
    <>
      {formatBytesValue(used)}
      <span className="status-sys__total"> / {formatBytes(total)}</span>
    </>
  );
}

interface UsageTileProps {
  icon: AppIcon;
  label: string;
  meterLabel: string;
  percent: number | null | undefined;
  readings?: ReactNode;
}

function UsageTile({ icon, label, meterLabel, percent, readings }: UsageTileProps) {
  const known = percent != null;
  const clamped = known ? Math.min(100, Math.max(0, percent)) : 0;
  const rounded = Math.round(clamped);
  const level: UsageLevel = known ? usageLevel(rounded) : "normal";

  return (
    <div
      className={classNames("status-sys__tile", levelClass("status-sys__tile", level))}
      role="group"
      aria-label={label}
    >
      <div className="status-sys__tile-head">
        <Icon icon={icon} className="status-sys__tile-icon" />
        <span className="status-sys__tile-label">{label}</span>
        <span
          className={classNames("status-sys__figure", !known && "status-sys__figure--unavailable")}
        >
          {known ? (
            <>
              <RollingNumber value={rounded} />%
            </>
          ) : (
            "Unavailable"
          )}
        </span>
      </div>

      <div className="status-sys__readings">{readings}</div>

      <span
        className="status-sys__track"
        {...(known
          ? {
              role: "meter",
              "aria-label": meterLabel,
              "aria-valuemin": 0,
              "aria-valuemax": 100,
              "aria-valuenow": rounded,
              "aria-valuetext": `${rounded}%`,
            }
          : { "aria-hidden": true })}
      >
        <span
          className={classNames("status-sys__fill", clamped > 0 && "status-sys__fill--started")}
          style={{ width: `${clamped}%` }}
        />
      </span>
    </div>
  );
}

function Reading({
  label,
  level = "normal",
  children,
}: {
  label: string;
  level?: UsageLevel;
  children: ReactNode;
}) {
  return (
    <Tooltip content={label} placement="top">
      <span className={classNames("status-sys__reading", levelClass("status-sys__reading", level))}>
        <span className="status-sys__sr-label">{label}: </span>
        {children}
      </span>
    </Tooltip>
  );
}

function Temperature({ celsius, label }: { celsius: number; label: string }) {
  const rounded = Math.round(celsius);
  return (
    <Reading label={label} level={temperatureLevel(rounded)}>
      {rounded}°C
    </Reading>
  );
}

function Power({
  watts,
  limitWatts,
  label,
}: {
  watts: number;
  limitWatts?: number | null;
  label: string;
}) {
  const limited = limitWatts != null && limitWatts > 0;
  return (
    <Reading label={label} level={limited ? usageLevel((100 * watts) / limitWatts) : "normal"}>
      {Math.round(watts)}
      {limited ? <span className="status-sys__total"> / {Math.round(limitWatts)} W</span> : " W"}
    </Reading>
  );
}

export function SystemPerformancePopover({
  specs,
  onOpenPerformance,
}: SystemPerformancePopoverProps) {
  const ramPct = memoryPercent(specs.memory_used_bytes, specs.memory_total_bytes);
  const vramPct =
    specs.gpu_available && specs.gpu_memory_bytes != null && specs.gpu_memory_used_bytes != null
      ? memoryPercent(specs.gpu_memory_used_bytes, specs.gpu_memory_bytes)
      : null;

  const gpuName = specs.gpu_name?.trim() || "Graphics";
  const cpuName = specs.cpu_name.trim() || "Processor";
  const gpuTemp = specs.gpu_temperature_celsius ?? null;
  const gpuPower = specs.gpu_power_watts ?? null;
  const gpuPowerLimit = specs.gpu_power_limit_watts ?? null;
  const cpuTemp = specs.cpu_temperature_celsius ?? null;
  const cpuPower = specs.cpu_power_watts ?? null;
  const hasCpuSensors = cpuTemp != null || cpuPower != null;

  return (
    <div className="status-sys">
      <div className="status-sys__body">
        {specs.gpu_available && (
          <section className="status-sys__group" aria-label="Graphics">
            <Tooltip content={gpuName} placement="top" whenTruncated>
              <h4 className="status-sys__device">{gpuName}</h4>
            </Tooltip>

            <div className="status-sys__tiles">
              <UsageTile
                icon={iconGpu}
                label="GPU"
                meterLabel="GPU load"
                percent={specs.gpu_load_percent}
                readings={
                  <>
                    {gpuTemp != null && <Temperature celsius={gpuTemp} label="GPU temperature" />}
                    {gpuPower != null && (
                      <Power
                        watts={gpuPower}
                        limitWatts={gpuPowerLimit}
                        label={gpuPowerLimit != null ? "GPU power / limit" : "GPU power"}
                      />
                    )}
                  </>
                }
              />

              <UsageTile
                icon={iconLayers}
                label="VRAM"
                meterLabel="VRAM usage"
                percent={vramPct}
                readings={
                  specs.gpu_memory_bytes != null &&
                  (specs.gpu_memory_used_bytes != null ? (
                    <span className="status-sys__reading">
                      {usedOf(specs.gpu_memory_used_bytes, specs.gpu_memory_bytes)}
                    </span>
                  ) : (
                    <span className="status-sys__reading status-sys__reading--muted">
                      {formatBytes(specs.gpu_memory_bytes)}
                    </span>
                  ))
                }
              />
            </div>
          </section>
        )}

        <section className="status-sys__group" aria-label="Processor and memory">
          <Tooltip content={cpuName} placement="top" whenTruncated>
            <h4 className="status-sys__device">{cpuName}</h4>
          </Tooltip>

          <div className="status-sys__tiles">
            <UsageTile
              icon={iconCpu}
              label="CPU"
              meterLabel="CPU load"
              percent={specs.cpu_load_percent}
              readings={
                hasCpuSensors ? (
                  <>
                    {cpuTemp != null && <Temperature celsius={cpuTemp} label="CPU temperature" />}
                    {cpuPower != null && <Power watts={cpuPower} label="CPU power" />}
                  </>
                ) : (
                  <span className="status-sys__reading status-sys__reading--muted">
                    {specs.cpu_cores} {specs.cpu_cores === 1 ? "thread" : "threads"}
                  </span>
                )
              }
            />

            <UsageTile
              icon={iconMemoryStick}
              label="RAM"
              meterLabel="RAM usage"
              percent={ramPct}
              readings={
                <span className="status-sys__reading">
                  {usedOf(specs.memory_used_bytes, specs.memory_total_bytes)}
                </span>
              }
            />
          </div>
        </section>
      </div>

      <div className="status-sys__footer">
        <button type="button" className="status-sys__action" onClick={onOpenPerformance}>
          <span>All details</span>
          <Icon icon={iconChevronRight} className="status-sys__action-icon" />
        </button>
      </div>
    </div>
  );
}
