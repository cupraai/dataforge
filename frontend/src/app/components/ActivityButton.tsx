import { useJobs } from "@/features/jobs/context/JobsContext";
import { iconAnvilBuddy } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { useNotificationHistory } from "@/shared/notifications/notifications";
import { Button } from "@/shared/ui/Button";
import { CountBadge } from "@/shared/ui/CountBadge";
import { Icon } from "@/shared/ui/Icon";
import { Tooltip } from "@/shared/ui/Tooltip";

function describeActivity(
  running: boolean,
  badgeCount: number,
  failed: boolean,
  warning: boolean,
): string {
  const parts: string[] = [];
  if (running) parts.push("running");
  if (badgeCount > 0) parts.push(`${badgeCount} new`);
  if (failed) parts.push("some failed");
  if (warning) parts.push("some with warnings");
  return parts.length > 0 ? `Activity (${parts.join(", ")})` : "Activity";
}

/**
 * Top bar Activity toggle: anvil buddy line icon that animates while a job or training run is
 * active, with a single count badge covering unread notifications and unseen finished jobs.
 */
export function ActivityButton() {
  const { activeCount, drawerOpen, toggleDrawer, unseenCount, unseenFailed, unseenWarning } =
    useJobs();
  const { history, unreadCount } = useNotificationHistory();

  const running = activeCount > 0;
  const unreadVariants = new Set(history.filter((entry) => !entry.read_at).map((e) => e.variant));
  const urgent = unseenFailed || unreadVariants.has("danger");
  const warning = !urgent && (unseenWarning || unreadVariants.has("warning"));
  // Jobs emit notifications too, so take the larger count instead of double-counting finished jobs.
  const badgeCount = Math.max(unreadCount, unseenCount);
  const label = describeActivity(running, badgeCount, urgent, warning);
  const tooltip =
    badgeCount > 0
      ? `Activity (${badgeCount} unread)`
      : running
        ? "Activity — jobs running"
        : "Activity";

  return (
    <Tooltip content={tooltip}>
      <Button
        iconOnly
        variant="text"
        pressed={drawerOpen}
        aria-label={label}
        aria-expanded={drawerOpen}
        aria-controls={drawerOpen ? "activity-panel" : undefined}
        className={classNames(
          "activity-button",
          "top-bar__activity-btn",
          running && "activity-button--running",
          badgeCount > 0 && "activity-button--unseen",
          urgent && "activity-button--failed",
          warning && "activity-button--warning",
        )}
        onClick={toggleDrawer}
      >
        <Icon icon={iconAnvilBuddy} className="button__icon activity-button__icon" />
        <CountBadge count={badgeCount} tone={urgent ? "danger" : warning ? "warning" : "accent"} />
      </Button>
    </Tooltip>
  );
}
