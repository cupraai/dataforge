import type { CreationTimelineGrouping, StatBucket } from "@/features/gallery/lib/datasetStats";
import { iconChevronLeft, iconChevronRight } from "@/shared/icons";
import { formatCount } from "@/shared/lib/format";
import { IconButton } from "@/shared/ui/IconButton";
import { Tooltip } from "@/shared/ui/Tooltip";

const MIN_BAR_PERCENT = 3;

function periodLabel(grouping: CreationTimelineGrouping, firstLabel: string): string {
  if (grouping === "day") return firstLabel.replace(/ \d+,/, "");
  return grouping === "month" ? firstLabel.slice(-4) : "All years";
}

export function CreationTimelineChart({
  buckets,
  grouping,
  onNavigatePeriod,
}: {
  buckets: StatBucket[];
  grouping: CreationTimelineGrouping;
  onNavigatePeriod: (direction: -1 | 1) => void;
}) {
  if (buckets.length === 0) return null;

  const peak = Math.max(1, ...buckets.map((bucket) => bucket.count));
  const navigationUnit = grouping === "day" ? "month" : "year";
  const pages = grouping !== "year";

  return (
    <figure className="creation-timeline" aria-label="Files by creation date">
      <div className="creation-timeline__bars">
        {buckets.map((bucket) => {
          const text = `${bucket.label}: ${formatCount(bucket.count)} ${
            bucket.count === 1 ? "file" : "files"
          }`;
          return (
            <Tooltip key={bucket.label} content={text} delay={0} placement="top">
              <span className="creation-timeline__bar" role="img" aria-label={text}>
                <span
                  className="creation-timeline__fill"
                  style={{
                    height:
                      bucket.count > 0
                        ? `${Math.max(MIN_BAR_PERCENT, (bucket.count / peak) * 100)}%`
                        : "1px",
                  }}
                />
              </span>
            </Tooltip>
          );
        })}
      </div>
      <figcaption className="creation-timeline__axis">
        <span>{buckets[0].label}</span>
        <span className="creation-timeline__period">
          {pages && (
            <IconButton
              icon={iconChevronLeft}
              label={`Previous ${navigationUnit}`}
              onClick={() => onNavigatePeriod(-1)}
              size="xs"
              variant="ghost"
            />
          )}
          <span aria-live="polite" aria-atomic="true">
            {periodLabel(grouping, buckets[0].label)}
          </span>
          {pages && (
            <IconButton
              icon={iconChevronRight}
              label={`Next ${navigationUnit}`}
              onClick={() => onNavigatePeriod(1)}
              size="xs"
              variant="ghost"
            />
          )}
        </span>
        <span>{buckets[buckets.length - 1].label}</span>
      </figcaption>
    </figure>
  );
}
