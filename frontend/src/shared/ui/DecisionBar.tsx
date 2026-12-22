import type { ReactNode } from "react";
import { iconChevronLeft, iconChevronRight } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { SHORTCUTS, type ShortcutDefinition } from "@/shared/lib/shortcuts";
import { Button } from "@/shared/ui/Button";
import { IconButton } from "@/shared/ui/IconButton";

interface DecisionBarProps {
  /** Zero-based position in the active review queue. */
  index: number;
  /** Total items currently in the active queue. */
  total: number;
  onBack: () => void;
  onSkip: () => void;
  primaryLabel: ReactNode;
  onPrimary: () => void;
  primaryVariant?: "primary" | "danger-solid";
  primaryDisabled?: boolean;
  primaryBusy?: boolean;
  primaryBusyLabel?: ReactNode;
  primaryShortcut?: ShortcutDefinition;
  /** Secondary decisions (e.g. Keep all, Delete, Reject) placed before the primary choice. */
  secondaryActions?: ReactNode;
  /** Short note about reversibility, such as "Can be undone" or "Replaces the source for good." */
  note?: ReactNode;
  className?: string;
}

/** Shared bottom bar for Review queues: Back, Skip, position, reversibility note, and choices. */
export function DecisionBar({
  index,
  total,
  onBack,
  onSkip,
  primaryLabel,
  onPrimary,
  primaryVariant = "primary",
  primaryDisabled = false,
  primaryBusy = false,
  primaryBusyLabel,
  primaryShortcut = SHORTCUTS.resolveOrAccept,
  secondaryActions,
  note,
  className,
}: DecisionBarProps) {
  const canBack = index > 0;
  const canSkip = index < total - 1;

  return (
    <footer className={classNames("decision-bar", className)}>
      <IconButton
        icon={iconChevronLeft}
        label="Back"
        shortcut={SHORTCUTS.previousItem}
        variant="ghost"
        disabled={!canBack}
        onClick={onBack}
      />
      <IconButton
        icon={iconChevronRight}
        label="Skip"
        shortcut={SHORTCUTS.nextItem}
        variant="ghost"
        disabled={!canSkip}
        onClick={onSkip}
      />
      {total > 0 && (
        <span className="decision-bar__count">
          {index + 1} of {total}
        </span>
      )}
      <span className="decision-bar__spacer" />
      {note && <span className="decision-bar__note">{note}</span>}
      {secondaryActions && <div className="decision-bar__actions">{secondaryActions}</div>}
      <Button
        variant={primaryVariant}
        size="lg"
        shortcut={primaryShortcut}
        busy={primaryBusy}
        busyLabel={primaryBusyLabel}
        disabled={primaryDisabled}
        onClick={onPrimary}
      >
        {primaryLabel}
      </Button>
    </footer>
  );
}
