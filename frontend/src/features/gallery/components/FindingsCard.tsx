import type { ReactNode } from "react";
import { classNames } from "@/shared/lib/classNames";

interface FindingsCardProps {
  /** Names the region, such as "Caption findings for sunset.png". */
  label: string;
  /** Semantic wash tone: warning (issues/quality/dupes), error (blocking quality), accent (cand). */
  tone?: "warning" | "error" | "accent";
  summary: string;
  /** Beside the summary, such as a stale marker or preset name. */
  aside?: ReactNode;
  /** Right-aligned actions in the card header. */
  actions: ReactNode;
  error?: string | null;
  /** Finding list rows shown inside the card. */
  children?: ReactNode;
}

/** Flat tinted finding card inside the inspector, above the caption editor. */
export function FindingsCard({
  label,
  tone = "warning",
  summary,
  aside,
  actions,
  error,
  children,
}: FindingsCardProps) {
  return (
    <section
      className={classNames(
        "findings-card",
        tone === "error" && "findings-card--error",
        tone === "accent" && "findings-card--accent",
      )}
      aria-label={label}
    >
      <header className="findings-card__row">
        <b className="findings-card__title">{summary}</b>
        {aside}
        <span className="findings-card__grow" aria-hidden="true" />
        <div className="findings-card__actions">{actions}</div>
      </header>
      {children && <div className="findings-card__body">{children}</div>}
      {error && (
        <p className="findings-card__error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
