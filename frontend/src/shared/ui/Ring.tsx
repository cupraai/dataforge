import { classNames } from "@/shared/lib/classNames";

interface RingProps {
  /** Completion fraction from 0 to 1. At 1 it becomes a subtle checkmark circle. */
  value: number;
  /** Diameter in CSS pixels (default 14). */
  size?: number;
  /** Swaps the ring for a spinner while a job is actively running in this folder. */
  busy?: boolean;
  /** Accessible name when the ring communicates state on its own; omitted when decorative. */
  label?: string;
  className?: string;
}

const RADIUS = 5.5;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/** Folder caption progress ring: track in fill-3, arc in ink-2, finished check in ink-3. */
export function Ring({ value, size = 14, busy = false, label, className }: RingProps) {
  if (busy) {
    return (
      <span
        className={classNames("ring-spinner", className)}
        style={{ width: size, height: size }}
        role={label ? "img" : undefined}
        aria-label={label}
        aria-hidden={label ? undefined : true}
      />
    );
  }

  const clamped = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
  const done = clamped >= 1;

  return (
    <svg
      className={classNames("ring", done && "ring--done", className)}
      width={size}
      height={size}
      viewBox="0 0 14 14"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <circle className="ring__track" cx="7" cy="7" r={RADIUS} />
      {done ? (
        <path className="ring__check" d="M4.4 7.2l1.8 1.8 3.4-3.8" />
      ) : (
        clamped > 0 && (
          <circle
            className="ring__fill"
            cx="7"
            cy="7"
            r={RADIUS}
            strokeDasharray={`${CIRCUMFERENCE * clamped} ${CIRCUMFERENCE}`}
          />
        )
      )}
    </svg>
  );
}
