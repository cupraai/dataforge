import { EmptyState } from "@/shared/ui/EmptyState";
import { SegmentedControl } from "@/shared/ui/SegmentedControl";
import { IconButton } from "@/shared/ui/IconButton";
import { useMemo, useRef, useState } from "react";
import { CreationTimelineChart } from "@/features/gallery/components/CreationTimelineChart";
import { layoutWordCloud } from "@/features/gallery/lib/wordCloud";
import { useCountUp } from "@/features/gallery/hooks/useCountUp";
import {
  BUCKET_RANGES,
  computeDatasetStats,
  latestCreationDate,
  type CreationTimelineGrouping,
  type DatasetStats,
  type StatBucket,
} from "@/features/gallery/lib/datasetStats";
import {
  iconBookOpen,
  iconCalendar,
  iconChartBar,
  iconCopyCheck,
  iconHourglass,
  iconImages,
  iconMessageCheck,
  iconMessageDashed,
  iconMessageSquareText,
  iconMessageWarning,
  iconProportions,
  iconRulerDimensionLine,
  iconX,
  type AppIcon,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { readStored, writeStored } from "@/shared/lib/storage";
import { Icon } from "@/shared/ui/Icon";
import { DialogShell } from "@/shared/ui/DialogShell";
import { Tooltip } from "@/shared/ui/Tooltip";
import type { GalleryRange, RangeAxis } from "@/features/gallery/lib/query";
import type { GalleryItem } from "@/shared/types";

const CREATION_GROUPING_KEY = "stats-creation-grouping";
const CREATION_GROUPING_OPTIONS = [
  { value: "day", label: "Day" },
  { value: "month", label: "Month" },
  { value: "year", label: "Year" },
] as const;

interface StatsDialogProps {
  open: boolean;
  items: GalleryItem[];
  onClose: () => void;
  /** Sends a frequent word to the gallery search. Omitted, the word cloud stays read-only. */
  onSearchWord?: (word: string) => void;
  /** A numeric bucket was picked; its range selects exactly the files it counts. */
  onFilterRange?: (axis: RangeAxis, range: GalleryRange) => void;
  /** An aspect ratio bar was picked; filters the gallery to that bucket. */
  onFilterAspect?: (label: string) => void;
  /** A format segment was picked; filters the gallery to that dotted extension (e.g. `.png`). */
  onFilterExtension?: (extension: string) => void;
}

export function StatsDialog({
  open,
  items,
  onClose,
  onSearchWord,
  onFilterRange,
  onFilterAspect,
  onFilterExtension,
}: StatsDialogProps) {
  // Slides out rather than vanishing, so it outlives open by the animation length.
  const [closing, setClosing] = useState(false);
  const [renderedOpen, setRenderedOpen] = useState(open);
  if (renderedOpen !== open) {
    setRenderedOpen(open);
    setClosing(renderedOpen && !open);
  }

  if (!open && !closing) return null;

  return (
    <DialogShell
      block="stats-dialog"
      // StatsButton points aria-controls here from outside the drawer, so the id stays a fixed string.
      panelId="stats-dialog-panel"
      labelledById="stats-dialog-title"
      onClose={onClose}
      scrollLock="stats-dialog-open"
      backdropLabel="Close dataset statistics"
      enterAnimation="none"
      closing={closing}
      onExited={() => setClosing(false)}
    >
      <header className="stats-dialog__header">
        <div className="stats-dialog__title">
          <Icon icon={iconChartBar} className="stats-dialog__title-icon" />
          <h2 id="stats-dialog-title">Dataset statistics</h2>
        </div>

        <IconButton icon={iconX} label="Close" onClick={onClose} tooltip={false} />
      </header>

      <div className="stats-dialog__content" data-scroll-lock-allow>
        <StatsContent
          items={items}
          onSearchWord={onSearchWord}
          onFilterRange={onFilterRange}
          onFilterAspect={onFilterAspect}
          onFilterExtension={onFilterExtension}
        />
      </div>
    </DialogShell>
  );
}

function compactCount(value: number): string {
  if (value < 1000) return String(value);
  const thousands = value / 1000;
  return `${thousands < 10 ? thousands.toFixed(1) : Math.round(thousands)}K`;
}

function StatsContent({
  items,
  onSearchWord,
  onFilterRange,
  onFilterAspect,
  onFilterExtension,
}: {
  items: GalleryItem[];
  onSearchWord?: (word: string) => void;
  onFilterRange?: (axis: RangeAxis, range: GalleryRange) => void;
  onFilterAspect?: (label: string) => void;
  onFilterExtension?: (extension: string) => void;
}) {
  const rangeSelect = (axis: RangeAxis) =>
    onFilterRange && ((index: number) => onFilterRange(axis, BUCKET_RANGES[axis][index]));
  const [creationGrouping, setCreationGrouping] = useState<CreationTimelineGrouping | undefined>(
    () => {
      const stored = readStored(CREATION_GROUPING_KEY);
      return CREATION_GROUPING_OPTIONS.find((option) => option.value === stored)?.value;
    },
  );
  // Unset until the arrows pick one, so a folder that loads after opening still sets the period.
  const [pickedCreationPeriod, setCreationPeriod] = useState<Date>();
  const creationPeriod = useMemo(
    () => pickedCreationPeriod ?? latestCreationDate(items),
    [pickedCreationPeriod, items],
  );
  const stats = useMemo(
    () => computeDatasetStats(items, creationGrouping, creationPeriod),
    [items, creationGrouping, creationPeriod],
  );
  // Stable between renders, so the word cloud packs again only when the words change.
  const wordEntries = useMemo(
    () => stats.topWords.map((entry) => ({ label: entry.word, count: entry.count })),
    [stats.topWords],
  );

  if (stats.total === 0) {
    return (
      <EmptyState
        size="sm"
        variant="muted"
        icon={iconImages}
        title="No media in this folder."
        description="Open a folder with images or videos to see how it looks as a training set."
      />
    );
  }

  return (
    <div className="stats-dialog__stats">
      <Overview stats={stats} />

      <Section title="Media created" icon={iconCalendar}>
        {stats.creationTimeline.length > 0 && (
          <SegmentedControl
            label="Creation timeline grouping"
            value={stats.creationTimelineGrouping}
            options={CREATION_GROUPING_OPTIONS}
            stretch
            className="stats-dialog__grouping"
            onChange={(value) => {
              setCreationGrouping(value);
              writeStored(CREATION_GROUPING_KEY, value);
            }}
          />
        )}
        <CreationTimelineChart
          buckets={stats.creationTimeline}
          grouping={stats.creationTimelineGrouping}
          onNavigatePeriod={(direction) => {
            // The arrows only render beside dated media, so the period is set here.
            if (!creationPeriod) return;
            // Day one avoids skipping February when navigating from January 31.
            setCreationPeriod(
              new Date(
                creationPeriod.getFullYear() +
                  (stats.creationTimelineGrouping === "month" ? direction : 0),
                creationPeriod.getMonth() +
                  (stats.creationTimelineGrouping === "day" ? direction : 0),
                1,
                12,
              ),
            );
          }}
        />
        {stats.creationTimeline.length === 0 && (
          <p className="stats-dialog__note">Creation dates are unavailable for this folder.</p>
        )}
        {stats.creationTimeline.length > 0 && stats.unknownCreationDate > 0 && (
          <p className="stats-dialog__note">
            {stats.unknownCreationDate}{" "}
            {stats.unknownCreationDate === 1 ? "file has" : "files have"} an unknown creation date.
          </p>
        )}
      </Section>

      {stats.captionLength && (
        <Section title="Caption length" icon={iconMessageSquareText}>
          <div className="stats-dialog__tiles">
            <Tile value={stats.captionLength.min} label="Shortest" />
            <Tile value={stats.captionLength.median} label="Median" />
            <Tile value={stats.captionLength.max} label="Longest" />
          </div>
          <BarChart
            buckets={stats.captionLength.buckets}
            unit="caption length in characters"
            onSelect={rangeSelect("caption_length")}
          />
        </Section>
      )}

      <Section title="Media" icon={iconImages}>
        <div
          className={classNames(
            "stats-dialog__tiles",
            stats.mediaTypes.audio > 0 && "stats-dialog__tiles--pairs",
          )}
        >
          <Tile value={stats.mediaTypes.images} label="Images" />
          <Tile value={stats.mediaTypes.videos} label="Videos" />
          <Tile value={stats.mediaTypes.gifs} label="GIFs" />
          {stats.mediaTypes.audio > 0 && <Tile value={stats.mediaTypes.audio} label="Audio" />}
        </div>
        <MediaMix
          buckets={stats.mediaTypes.byExtension}
          total={stats.total}
          onSelect={onFilterExtension}
        />
      </Section>

      {stats.mediaTypes.videos > 0 && (
        <Section title="Video duration" icon={iconHourglass}>
          <BarChart
            buckets={stats.durations}
            unit="video duration in seconds"
            onSelect={rangeSelect("duration")}
          />
          {stats.unknownDuration > 0 && (
            <p className="stats-dialog__note">
              {stats.unknownDuration} {stats.unknownDuration === 1 ? "video has" : "videos have"} an
              unknown duration.
            </p>
          )}
        </Section>
      )}

      <Section title="Resolution" icon={iconRulerDimensionLine}>
        <BarChart
          buckets={stats.megapixels}
          unit="megapixels"
          onSelect={rangeSelect("megapixels")}
        />
        {stats.unknownResolution > 0 && (
          <p className="stats-dialog__note">
            {stats.unknownResolution} {stats.unknownResolution === 1 ? "file has" : "files have"} an
            unknown resolution.
          </p>
        )}
      </Section>

      {stats.aspectRatios.some((bucket) => bucket.count > 0) && (
        <Section title="Aspect ratio" icon={iconProportions}>
          <BarChart
            buckets={stats.aspectRatios}
            unit="aspect ratio"
            onSelect={
              onFilterAspect
                ? (index) => onFilterAspect(stats.aspectRatios[index].label)
                : undefined
            }
          />
        </Section>
      )}

      {stats.topWords.length > 0 && (
        <Section title="Most frequent words" icon={iconBookOpen}>
          <WordCloud
            entries={wordEntries}
            label="Caption words sized by how often they appear"
            describe={(count) => `Appears ${count} ${count === 1 ? "time" : "times"}`}
            onSelect={onSearchWord}
          />
        </Section>
      )}
    </div>
  );
}

function Overview({ stats }: { stats: DatasetStats }) {
  const { captioned, missingCaption, captionIssues, duplicates, duplicateGroups } = stats.findings;
  const percent = stats.total === 0 ? 0 : Math.round((captioned / stats.total) * 100);
  const clear = missingCaption === 0 && captionIssues === 0 && duplicates === 0;

  const refCountUp = useRef<HTMLDivElement>(null);
  const percentCountUp = useCountUp(percent, refCountUp);

  return (
    <Section title="Overview" lead>
      <p ref={refCountUp} className="stats-dialog__hero">
        <span className="stats-dialog__hero-value">{percentCountUp}</span>
        <span className="stats-dialog__hero-unit">%</span>
      </p>

      <div
        className="stats-dialog__meter"
        role="meter"
        aria-label="Caption coverage"
        aria-valuemin={0}
        aria-valuemax={stats.total}
        aria-valuenow={captioned}
        aria-valuetext={`${captioned} of ${stats.total} files captioned`}
      >
        <div className="stats-dialog__meter-fill" style={{ width: `${percentCountUp}%` }} />
      </div>

      <p className="stats-dialog__hero-caption">
        {captioned} of {stats.total} files captioned
      </p>

      {missingCaption > 0 && (
        <p className="stats-dialog__status stats-dialog__status--warning">
          <Icon icon={iconMessageDashed} className="stats-dialog__status-icon" />
          {missingCaption} {missingCaption === 1 ? "file is" : "files are"} missing a caption
        </p>
      )}

      {captionIssues > 0 && (
        <p className="stats-dialog__status stats-dialog__status--warning">
          <Icon icon={iconMessageWarning} className="stats-dialog__status-icon" />
          {captionIssues} {captionIssues === 1 ? "file has" : "files have"} a caption issue
        </p>
      )}

      {duplicates > 0 && (
        <p className="stats-dialog__status stats-dialog__status--info">
          <Icon icon={iconCopyCheck} className="stats-dialog__status-icon" />
          {duplicates} {duplicates === 1 ? "file is" : "files are"} in {duplicateGroups}{" "}
          {duplicateGroups === 1 ? "duplicate group" : "duplicate groups"}
        </p>
      )}

      {clear && (
        <p className="stats-dialog__status stats-dialog__status--good">
          <Icon icon={iconMessageCheck} className="stats-dialog__status-icon" />
          Every file is captioned, with no issues or duplicates
        </p>
      )}
    </Section>
  );
}

function Section({
  title,
  icon,
  lead = false,
  children,
}: {
  title: string;
  icon?: AppIcon;
  lead?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section className={classNames("stats-dialog__section", lead && "stats-dialog__section--lead")}>
      <h3 className="stats-dialog__section-title">
        {icon ? <Icon icon={icon} className="stats-dialog__section-title-icon" /> : null}
        {title}
      </h3>
      {children}
    </section>
  );
}

function Tile({ value, label }: { value: number; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const displayed = useCountUp(value, ref);

  return (
    <div ref={ref} className="stats-dialog__tile">
      <span className="stats-dialog__tile-value" aria-label={String(value)}>
        {displayed}
      </span>
      <span className="stats-dialog__tile-label">{label}</span>
    </div>
  );
}

function formatName(extension: string): string {
  return extension.replace(/^\./, "").toUpperCase();
}

function MediaMix({
  buckets,
  total,
  onSelect,
}: {
  buckets: StatBucket[];
  total: number;
  onSelect?: (extension: string) => void;
}) {
  if (buckets.length === 0 || total === 0) return null;

  const summary = buckets
    .map((bucket) => `${formatName(bucket.label)} ${Math.round((bucket.count / total) * 100)}%`)
    .join(", ");

  return (
    <figure className="stats-dialog__mix" aria-label={`File extensions: ${summary}`}>
      <div className="stats-dialog__mix-track">
        {buckets.map((bucket) => {
          const name = formatName(bucket.label);
          return (
            <Tooltip
              key={bucket.label}
              content={onSelect ? `Show ${name} files (${bucket.count})` : name}
              delay={0}
            >
              {onSelect ? (
                <button
                  type="button"
                  className="stats-dialog__mix-segment stats-dialog__mix-segment--button"
                  data-extension={bucket.label}
                  style={{ flexGrow: bucket.count }}
                  aria-label={`Show ${name} files`}
                  onClick={() => onSelect(bucket.label)}
                />
              ) : (
                <span
                  className="stats-dialog__mix-segment"
                  data-extension={bucket.label}
                  style={{ flexGrow: bucket.count }}
                />
              )}
            </Tooltip>
          );
        })}
      </div>
    </figure>
  );
}

function percent(part: number, whole: number): string {
  return `${(part / whole) * 100}%`;
}

function WordCloud({
  entries,
  label,
  describe,
  onSelect,
}: {
  entries: StatBucket[];
  label: string;
  /** The exact count, shown on hover since the bubble's size only approximates it. */
  describe: (count: number) => string;
  /** Called with the bubble's label. Omitted, the bubbles are read-only. */
  onSelect?: (label: string) => void;
}) {
  const layout = useMemo(() => layoutWordCloud(entries), [entries]);
  if (layout.bubbles.length === 0) return null;
  const { width, height } = layout;

  return (
    <figure className="stats-dialog__chart stats-dialog__cloud" aria-label={label}>
      {/* Laid out in px at full width; narrower, everything scales with the field's width. */}
      <div
        className="stats-dialog__cloud-field"
        style={{ width: `${width}px`, aspectRatio: `${width} / ${height}` }}
      >
        {layout.bubbles.map((bubble, order) => {
          const style = {
            "--cloud-weight": bubble.weight,
            "--cloud-order": order,
            left: percent(bubble.x - bubble.r, width),
            top: percent(bubble.y - bubble.r, height),
            width: percent(2 * bubble.r, width),
            fontSize: `${(bubble.fontSize / width) * 100}cqw`,
          } as React.CSSProperties;
          const text = (
            <span className="stats-dialog__bubble-label">
              {bubble.lines.map((line) => (
                <span key={line} className="stats-dialog__bubble-line">
                  {line}
                </span>
              ))}
            </span>
          );
          return (
            <Tooltip key={bubble.label} content={describe(bubble.count)}>
              {onSelect ? (
                <button
                  type="button"
                  className="stats-dialog__bubble stats-dialog__bubble--button"
                  aria-label={bubble.label}
                  style={style}
                  onClick={() => onSelect(bubble.label)}
                >
                  {text}
                </button>
              ) : (
                <span className="stats-dialog__bubble" style={style}>
                  {text}
                </span>
              )}
            </Tooltip>
          );
        })}
      </div>
    </figure>
  );
}

function BarChart({
  buckets,
  unit,
  onSelect,
}: {
  buckets: StatBucket[];
  unit: string;
  /** Called with the bucket's index in `buckets`, empty buckets included. */
  onSelect?: (index: number) => void;
}) {
  const visible = buckets
    .map((bucket, index) => ({ bucket, index }))
    .filter(({ bucket }) => bucket.count > 0);
  if (visible.length === 0) return null;
  const peak = Math.max(...visible.map(({ bucket }) => bucket.count));

  return (
    <figure className="stats-dialog__chart" aria-label={`Distribution by ${unit}`}>
      <dl className="stats-dialog__bars">
        {visible.map(({ bucket, index }) => (
          <div key={bucket.label} className="stats-dialog__bar-row">
            {onSelect ? (
              <dt className="stats-dialog__bar-label">
                <Tooltip content={`Show files in "${bucket.label}"`}>
                  <button
                    type="button"
                    className="stats-dialog__bar-button"
                    onClick={() => onSelect(index)}
                  >
                    {bucket.label}
                  </button>
                </Tooltip>
              </dt>
            ) : (
              <Tooltip content={bucket.label} whenTruncated>
                <dt className="stats-dialog__bar-label">{bucket.label}</dt>
              </Tooltip>
            )}
            <dd className="stats-dialog__bar-value">
              <span className="stats-dialog__bar-track">
                <span
                  className="stats-dialog__bar-fill"
                  style={{ width: `${(bucket.count / peak) * 100}%` }}
                />
              </span>
              <span className="stats-dialog__bar-count">{compactCount(bucket.count)}</span>
            </dd>
          </div>
        ))}
      </dl>
    </figure>
  );
}
