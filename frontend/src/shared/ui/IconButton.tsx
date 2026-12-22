import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import type { CopyState } from "@/shared/hooks/useCopyFeedback";
import { iconCheck, iconLoader2, iconX, type AppIcon } from "@/shared/icons";
import type { AnchoredSide } from "@/shared/lib/anchoredPosition";
import { formatBadgeCount } from "@/shared/lib/badgeCount";
import { classNames } from "@/shared/lib/classNames";
import { ariaKeyShortcuts, type ShortcutDefinition } from "@/shared/lib/shortcuts";
import { Icon } from "@/shared/ui/Icon";
import { Tooltip } from "@/shared/ui/Tooltip";

export type IconButtonSize = "lg" | "md" | "sm" | "xs" | "2xs";

interface IconButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "type" | "aria-label"
> {
  icon: AppIcon;
  /** The accessible name, and the tooltip unless `tooltip` says otherwise. */
  label: string;
  /**
   * Tooltip content when it should say more than the label. False where the name shows nearby or
   * the icon says it all, as a close or remove X does.
   */
  tooltip?: ReactNode | false;
  tooltipPlacement?: AnchoredSide;
  shortcut?: ShortcutDefinition;
  /** lg is for round controls over media; 2xs for buttons inside a field, such as a clear. */
  size?: IconButtonSize;
  /** Surface is bordered; ghost is bare until hovered, for dense toolbars and fields. */
  variant?: "surface" | "ghost";
  /** Hover colour for an action that is not neutral, such as delete. */
  tone?: "accent" | "danger" | "warning";
  /** Round only for controls floating over media. */
  shape?: "square" | "round";
  pressed?: boolean;
  /** Unread/pending count badge at the top right corner when > 0. */
  badge?: number;
  busy?: boolean;
  /** A copy's outcome: the icon turns to a tick or a cross and the tooltip stays open on it. */
  feedback?: CopyState;
  type?: "button" | "submit";
  ref?: Ref<HTMLButtonElement>;
}

const FEEDBACK_ICONS: Partial<Record<CopyState, AppIcon>> = { copied: iconCheck, error: iconX };

export function IconButton({
  icon,
  label,
  tooltip,
  tooltipPlacement,
  shortcut,
  size = "md",
  variant = "surface",
  tone,
  shape = "square",
  pressed,
  badge,
  busy = false,
  feedback = "idle",
  type = "button",
  disabled,
  className,
  children,
  ref,
  ...props
}: IconButtonProps) {
  const button = (
    <button
      // Defaults the caller's own attributes may override.
      aria-pressed={pressed}
      aria-busy={busy || undefined}
      aria-keyshortcuts={shortcut ? ariaKeyShortcuts(shortcut) : undefined}
      {...props}
      ref={ref}
      type={type}
      className={classNames(
        "icon-button",
        `icon-button--${size}`,
        `icon-button--${variant}`,
        tone && `icon-button--${tone}`,
        shape === "round" && "icon-button--round",
        feedback !== "idle" && `icon-button--${feedback}`,
        className,
      )}
      aria-label={label}
      disabled={disabled || busy}
    >
      <Icon icon={busy ? iconLoader2 : (FEEDBACK_ICONS[feedback] ?? icon)} spin={busy} />
      {badge !== undefined && badge > 0 && (
        <span className="icon-button__badge" aria-hidden="true">
          {formatBadgeCount(badge)}
        </span>
      )}
      {children}
    </button>
  );

  if (tooltip === false) return button;
  return (
    <Tooltip
      content={tooltip ?? label}
      shortcut={shortcut}
      placement={tooltipPlacement}
      open={feedback !== "idle"}
    >
      {button}
    </Tooltip>
  );
}
