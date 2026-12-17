import { Button } from "@/shared/ui/Button";
import { useJobs } from "@/features/jobs/context/JobsContext";
import { iconAnvilBuddy } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { Icon } from "@/shared/ui/Icon";
import { CountBadge } from "@/shared/ui/CountBadge";
import { Tooltip } from "@/shared/ui/Tooltip";

function describeJobs(
  running: boolean,
  unseenCount: number,
  unseenFailed: boolean,
  unseenWarning: boolean,
): string[] {
  const parts: string[] = [];
  if (running) parts.push("running");
  if (unseenCount > 0) parts.push(`${unseenCount} new`);
  if (unseenFailed) parts.push("some failed");
  if (unseenWarning) parts.push("some with warnings");
  return parts;
}

function unseenIssues(unseenFailed: boolean, unseenWarning: boolean): string {
  if (unseenFailed && unseenWarning) return ", with failures and warnings";
  if (unseenFailed) return ", with failures";
  if (unseenWarning) return ", with warnings";
  return "";
}

export function JobsButton() {
  const { activeCount, drawerOpen, toggleDrawer, unseenCount, unseenFailed, unseenWarning } =
    useJobs();

  const running = activeCount > 0;
  const unseen = unseenCount > 0;
  // Like the notifications bell: a failure outranks a warning.
  const warning = !unseenFailed && unseenWarning;
  const parts = describeJobs(running, unseenCount, unseenFailed, unseenWarning);
  const label =
    parts.length > 0 ? `Open automation jobs (${parts.join(", ")})` : "Open automation jobs";
  const tooltip = unseen
    ? `${unseenCount} ${unseenCount === 1 ? "job" : "jobs"} finished since you last looked${unseenIssues(
        unseenFailed,
        unseenWarning,
      )}`
    : running
      ? "Automation jobs are running"
      : "Automation jobs";

  return (
    <Tooltip content={tooltip}>
      <Button
        iconOnly
        className={classNames(
          "jobs-button",
          running && "jobs-button--running",
          unseen && "jobs-button--unseen",
          unseenFailed && "jobs-button--failed",
          warning && "jobs-button--warning",
        )}
        onClick={toggleDrawer}
        aria-label={label}
        aria-expanded={drawerOpen}
        aria-controls={drawerOpen ? "jobs-dialog-panel" : undefined}
      >
        {/* Running animates the anvil buddy; the only badge is the count of unseen finished jobs. */}
        <Icon icon={iconAnvilBuddy} className="button__icon jobs-button__icon" />
        <CountBadge
          count={unseenCount}
          tone={unseenFailed ? "danger" : warning ? "warning" : "accent"}
        />
      </Button>
    </Tooltip>
  );
}
