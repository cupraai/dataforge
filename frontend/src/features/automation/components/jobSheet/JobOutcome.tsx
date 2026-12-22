import type { ReactNode } from "react";
import type { JobOutcomePlan } from "@/features/automation/lib/jobSheetRegistry";
import { classNames } from "@/shared/lib/classNames";
import { formatCount } from "@/shared/lib/format";
import type { GalleryItem } from "@/shared/types";
import { Strip } from "@/shared/ui/Strip";

interface JobOutcomeProps {
  items: readonly GalleryItem[];
  plan: JobOutcomePlan;
  sample?: ReactNode;
}

/** Right-hand preview column showing what a job will do to each file before it starts. */
export function JobOutcome({ items, plan, sample }: JobOutcomeProps) {
  return (
    <section className="job-outcome" aria-label="What will happen">
      <h4 className="job-outcome__title">What will happen</h4>

      {plan.makes > 0 ? (
        <p className="job-outcome__big">
          {formatCount(plan.makes)}
          <span className="job-outcome__big-label">
            new {plan.makes === 1 ? "file" : "files"} in this folder
          </span>
        </p>
      ) : items.length > 0 ? (
        <>
          <Strip
            items={items}
            tick={plan.tick}
            height={34}
            label="What happens to each file"
            className="job-outcome__strip"
          />
          {plan.legend.length > 0 && (
            <ul className="job-outcome__legend">
              {plan.legend.map((entry) => (
                <li
                  key={entry.key}
                  className={classNames(
                    "job-outcome__legend-item",
                    `job-outcome__legend-item--${entry.tone}`,
                    entry.count === 0 && "job-outcome__legend-item--zero",
                  )}
                >
                  <i aria-hidden="true" />
                  <b>{formatCount(entry.count)}</b>
                  <span>{entry.label}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <p className="job-outcome__empty">No files in this scope.</p>
      )}

      {plan.note && <p className="job-outcome__note">{plan.note}</p>}

      {sample && <div className="job-outcome__sample">{sample}</div>}
    </section>
  );
}
