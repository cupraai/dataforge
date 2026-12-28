import { Tooltip } from "@/shared/ui/Tooltip";

/** Says what a rendering would do differently from the take on show. */
export function ChangedMark({ changed }: { changed: readonly string[] }) {
  const text =
    changed.length > 2
      ? `${changed.slice(0, 2).join(", ")} and ${changed.length - 2} more`
      : changed.join(" and ");
  return (
    <Tooltip content={`Different from the take on show: ${changed.join(", ")}`}>
      <span className="studio-changed">{text} changed</span>
    </Tooltip>
  );
}
