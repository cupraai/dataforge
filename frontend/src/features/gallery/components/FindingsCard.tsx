import { useId, type ReactNode } from "react";
import type { AppIcon } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { DisclosureButton } from "@/shared/ui/Disclosure";
import { Icon } from "@/shared/ui/Icon";
import { Tooltip } from "@/shared/ui/Tooltip";

interface FindingsCardProps {
  /** Names the region, such as "Caption findings for sunset.png". */
  label: string;
  /** An error stops the file training well; anything else is a warning. */
  tone?: "warning" | "error";
  icon: AppIcon;
  summary: string;
  expanded: boolean;
  onToggle: () => void;
  /** Nothing to expand, such as an issue file that could not be read. */
  toggleDisabled?: boolean;
  /** Beside the summary, such as a stale marker. */
  aside?: ReactNode;
  /** Left-aligned after the summary. */
  actions: ReactNode;
  /** One line while collapsed, so a review pass reads it without a click. */
  preview: string;
  error: string | null;
  /** The full list, shown expanded. */
  children: ReactNode;
}

/** A file's findings in the inspector, above its caption label: caption issues or quality. */
export function FindingsCard({
  label,
  tone = "warning",
  icon,
  summary,
  expanded,
  onToggle,
  toggleDisabled = false,
  aside,
  actions,
  preview,
  error,
  children,
}: FindingsCardProps) {
  const bodyId = useId();
  return (
    <section
      className={classNames("findings-card", tone === "error" && "findings-card--error")}
      aria-label={label}
    >
      <div className="findings-card__row">
        <Icon icon={icon} className="findings-card__icon" />
        <DisclosureButton
          className="findings-card__toggle"
          variant="subsection"
          open={expanded}
          controls={bodyId}
          label={summary}
          disabled={toggleDisabled}
          onClick={onToggle}
        />
        {aside}
        <div className="findings-card__actions">{actions}</div>
      </div>
      <div id={bodyId} className="findings-card__body">
        {expanded ? (
          children
        ) : (
          <Tooltip content={preview} whenTruncated>
            <p className="findings-card__preview">{preview}</p>
          </Tooltip>
        )}
      </div>
      {error && (
        <p className="findings-card__error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
