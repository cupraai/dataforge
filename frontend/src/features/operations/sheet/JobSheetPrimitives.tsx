import type { ReactNode } from "react";
import { iconCircleAlert, iconInfo, type AppIcon } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { Icon } from "@/shared/ui/Icon";
import type { ServiceState } from "@/features/operations/ServiceStatus";

interface JobServiceLineProps {
  state: ServiceState;
  label: string;
  issue?: string | null;
  retrying?: boolean;
  onRetry?: () => void;
  onOpenSettings?: () => void;
}

/** Inline service readiness row with Retry and Settings actions, matching the Job sheet header. */
export function JobServiceLine({
  state,
  label,
  issue,
  retrying = false,
  onRetry,
  onOpenSettings,
}: JobServiceLineProps) {
  const statusText =
    state === "ready"
      ? `${label} is ready`
      : state === "checking"
        ? `Checking ${label}...`
        : issue || `${label} is not reachable`;
  const canRetry = Boolean(onRetry) && (state === "offline" || state === "warning");

  return (
    <div className="job-service-line" role="status">
      <i className={classNames("job-service-line__dot", `job-service-line__dot--${state}`)} />
      <span className="job-service-line__text">{statusText}</span>
      {canRetry && (
        <button
          type="button"
          className="job-service-line__link"
          disabled={retrying}
          onClick={onRetry}
        >
          {retrying ? "Checking..." : "Retry"}
        </button>
      )}
      {onOpenSettings && (
        <button type="button" className="job-service-line__link" onClick={onOpenSettings}>
          Settings
        </button>
      )}
    </div>
  );
}

interface JobNoticeProps {
  icon?: AppIcon;
  tone?: "default" | "attn" | "bad";
  title: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
}

/** Flat informational or warning notice box inside a job form. */
export function JobNotice({ icon, tone = "default", title, children, actions }: JobNoticeProps) {
  const resolvedIcon = icon ?? (tone === "default" ? iconInfo : iconCircleAlert);
  return (
    <div
      className={classNames("job-notice", tone !== "default" && `job-notice--${tone}`)}
      role={tone === "bad" ? "alert" : undefined}
    >
      <Icon icon={resolvedIcon} className="job-notice__icon" />
      <div className="job-notice__body">
        <div className="job-notice__title">{title}</div>
        {children && <div className="job-notice__text">{children}</div>}
      </div>
      {actions && <div className="job-notice__actions">{actions}</div>}
    </div>
  );
}

interface BeforeAfterRow {
  key: string;
  before: ReactNode;
  after: ReactNode;
}

/** Compact two-column preview table for Rename and Resize samples. */
export function JobBeforeAfterTable({
  rows,
  headers = ["Now", "After"],
}: {
  rows: readonly BeforeAfterRow[];
  headers?: readonly [string, string];
}) {
  if (rows.length === 0) return null;
  return (
    <table className="job-ba">
      <thead>
        <tr>
          <th>{headers[0]}</th>
          <th>{headers[1]}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.key}>
            <td>{row.before}</td>
            <td>{row.after}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
