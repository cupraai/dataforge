import type { AppIcon } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { IconButton } from "@/shared/ui/IconButton";

interface PanelToggleProps {
  icon: AppIcon;
  /** As it follows "Hide" and "Show". */
  name: string;
  open: boolean;
  onToggle: () => void;
}

/** Shows and hides one panel of an editor; several stand in a `panel-toggles` group. */
export function PanelToggle({ icon, name, open, onToggle }: PanelToggleProps) {
  return (
    <IconButton
      icon={icon}
      label={`${open ? "Hide" : "Show"} ${name}`}
      variant="ghost"
      className={classNames(!open && "panel-toggles__off")}
      onClick={onToggle}
    />
  );
}
