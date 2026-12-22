import type { ReactNode } from "react";

interface JobsSectionTitleProps {
  id?: string;
  children: ReactNode;
}

/** Section heading inside the Activity panel's job and training lists. */
export function JobsSectionTitle({ id, children }: JobsSectionTitleProps) {
  return (
    <h3 id={id} className="activity-jobs__section-title">
      {children}
    </h3>
  );
}
