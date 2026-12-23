import { classNames } from "@/shared/lib/classNames";
import { formatCount } from "@/shared/lib/format";

export interface BarListRow {
  id: string;
  label: string;
  count: number;
}

interface BarListProps {
  rows: readonly BarListRow[];
  picked?: string | null;
  /** When omitted, rows render as non-interactive informational rows. */
  onPick?: (row: BarListRow) => void;
  max?: number;
  label?: string;
  className?: string;
}

/** Monochrome horizontal count bars: interactive buttons when filterable, plain rows otherwise. */
export function BarList({ rows, picked, onPick, max, label, className }: BarListProps) {
  const top = max ?? Math.max(1, ...rows.map((row) => row.count));

  return (
    <div
      className={classNames("bar-list", className)}
      role={label ? "group" : undefined}
      aria-label={label}
    >
      {rows.map((row) => {
        const widthPercent = `${Math.min(100, Math.max(0, (row.count / top) * 100))}%`;
        const isPicked = picked === row.id;
        const content = (
          <>
            <span className="bar-list__label">{row.label}</span>
            <span className="bar-list__track" aria-hidden="true">
              <span
                className={classNames("bar-list__fill", isPicked && "bar-list__fill--picked")}
                style={{ width: widthPercent }}
              />
            </span>
            <span className="bar-list__count">{formatCount(row.count)}</span>
          </>
        );

        if (!onPick) {
          return (
            <div key={row.id} className="bar-list__row">
              {content}
            </div>
          );
        }

        return (
          <button
            key={row.id}
            type="button"
            className={classNames(
              "bar-list__row bar-list__row--interactive",
              isPicked && "bar-list__row--picked",
            )}
            aria-pressed={isPicked}
            onClick={() => onPick(row)}
          >
            {content}
          </button>
        );
      })}
    </div>
  );
}
