import { useState } from "react";
import {
  readDesktopPermission,
  requestDesktopPermission,
  type DesktopPermission,
} from "@/shared/notifications/desktopNotifications";
import type { DesktopNotificationLevel } from "@/shared/types";
import { Checkbox } from "@/shared/ui/Checkbox";
import { FieldGroup } from "@/shared/ui/Field";
import { SegmentedControl } from "@/shared/ui/SegmentedControl";
import { SettingsGroup } from "./SettingsGroup";

const LEVEL_OPTIONS: { value: DesktopNotificationLevel; label: string }[] = [
  { value: "all", label: "Everything" },
  { value: "warnings", label: "Warnings and errors" },
  { value: "errors", label: "Errors only" },
];

interface NotificationsSectionProps {
  desktop: boolean;
  level: DesktopNotificationLevel;
  onDesktopChange: (desktop: boolean) => void;
  onLevelChange: (level: DesktopNotificationLevel) => void;
}

function desktopHint(permission: DesktopPermission, desktop: boolean): string {
  if (permission === "unsupported") return "This browser cannot show desktop notifications.";
  if (permission === "denied") {
    return "This browser blocks notifications from DataForge. Allow them in its site settings first.";
  }
  if (desktop && permission === "default") {
    return "This browser has not allowed notifications yet. Turn this off and on again to ask.";
  }
  return "They appear while DataForge is in the background.";
}

export function NotificationsSection({
  desktop,
  level,
  onDesktopChange,
  onLevelChange,
}: NotificationsSectionProps) {
  const [permission, setPermission] = useState(readDesktopPermission);
  const [asking, setAsking] = useState(false);

  const change = async (checked: boolean) => {
    if (!checked) {
      onDesktopChange(false);
      return;
    }
    // Asked from the click itself, the one moment browsers allow it.
    setAsking(true);
    const result = await requestDesktopPermission();
    setAsking(false);
    setPermission(result);
    if (result === "granted") onDesktopChange(true);
  };

  return (
    <SettingsGroup
      title="Desktop"
      hint="Finished jobs always land in Activity. They can reach your desktop too."
    >
      <Checkbox
        variant="switch"
        label="Show desktop notifications"
        hint={desktopHint(permission, desktop)}
        checked={desktop}
        disabled={asking || permission === "unsupported"}
        onChange={(checked) => void change(checked)}
      />
      <FieldGroup label="Send to the desktop">
        <SegmentedControl
          label="Send to the desktop"
          value={level}
          options={LEVEL_OPTIONS}
          disabled={!desktop}
          onChange={onLevelChange}
        />
      </FieldGroup>
    </SettingsGroup>
  );
}
