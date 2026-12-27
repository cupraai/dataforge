import { useId, type ReactNode } from "react";

interface SettingsGroupProps {
  title: string;
  hint?: string;
  action?: ReactNode;
  children: ReactNode;
}

/** A titled run of settings; a line separates it from the one above. */
export function SettingsGroup({ title, hint, action, children }: SettingsGroupProps) {
  const titleId = useId();

  return (
    <section className="settings-group" aria-labelledby={titleId}>
      <header className="settings-group__header">
        <h3 id={titleId} className="settings-group__title">
          {title}
        </h3>
        {action}
        {hint && <p className="settings-group__hint">{hint}</p>}
      </header>
      <div className="settings-group__body">{children}</div>
    </section>
  );
}

/** One line of a group: what it is and how much of it there is, with what can be done to it. */
export function SettingsLine({
  label,
  detail,
  children,
}: {
  label: string;
  detail?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="settings-line">
      <span className="settings-line__text">
        <span>{label}</span>
        {detail != null && <span className="settings-line__detail">{detail}</span>}
      </span>
      {children}
    </div>
  );
}
