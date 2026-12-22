import type { AppIcon } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { Icon } from "@/shared/ui/Icon";
import { Tooltip } from "@/shared/ui/Tooltip";

export type CardBadgeVariant =
  | "starred"
  | "video"
  | "audio"
  | "gif"
  | "issue"
  | "duplicate"
  | "quality"
  | "quality-error"
  | "candidate"
  | "edited"
  | "watermarked";

interface CardBadgeProps {
  icon: AppIcon;
  compact: boolean;
  label: string;
  variant: CardBadgeVariant;
  /** Rendered inline beside the filename without a dark scrim pill. */
  inline?: boolean;
  /** A measurement such as `1.6 s`, kept in tabular numerals without caps. */
  numeric?: boolean;
}

export function CardBadge({
  icon,
  compact,
  label,
  variant,
  inline = false,
  numeric = false,
}: CardBadgeProps) {
  const node = (
    <span
      className={classNames(
        "card__badge",
        `card__badge--${variant}`,
        compact && "card__badge--compact",
        inline && "card__badge--inline",
        numeric && "card__badge--numeric",
      )}
      aria-hidden={inline ? undefined : true}
      aria-label={inline ? label : undefined}
    >
      <Icon icon={icon} className="card__badge-icon" />
      {!compact && !inline && <span className="card__badge-label">{label}</span>}
    </span>
  );

  if (inline || compact) {
    return (
      <Tooltip content={label} placement="top">
        {node}
      </Tooltip>
    );
  }
  return node;
}
