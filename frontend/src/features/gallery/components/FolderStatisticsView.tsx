import { useCallback, useMemo, useState } from "react";
import { CreationTimelineChart } from "@/features/gallery/components/CreationTimelineChart";
import {
  computeDatasetStats,
  latestCreationDate,
  type CreationTimelineGrouping,
} from "@/features/gallery/lib/datasetStats";
import { isCandidateItem } from "@/features/gallery/lib/candidateReview";
import { isDuplicateItem } from "@/features/gallery/lib/duplicates";
import { isResolvableIssueItem } from "@/features/gallery/lib/issues";
import { isVideo } from "@/features/gallery/lib/itemKind";
import { hasQualityFindings } from "@/features/gallery/lib/quality";
import { rangeValue, type GalleryRange, type RangeAxis } from "@/features/gallery/lib/query";
import { galleryItemThumbnailPreviewUrl } from "@/features/gallery/lib/thumbnail";
import { formatCount } from "@/shared/lib/format";
import { readStored, writeStored } from "@/shared/lib/storage";
import type { GalleryItem } from "@/shared/types";
import { BarList, type BarListRow } from "@/shared/ui/BarList";
import { EmptyState } from "@/shared/ui/EmptyState";
import { RangeChart, type ChartRange } from "@/shared/ui/RangeChart";
import { SegmentedControl } from "@/shared/ui/SegmentedControl";
import { SizeMap, type SizeMapBucket } from "@/shared/ui/SizeMap";
import { Strip, type StripTick } from "@/shared/ui/Strip";

const CREATION_GROUPING_KEY = "stats-creation-grouping";
const CREATION_GROUPING_OPTIONS = [
  { value: "day", label: "Day" },
  { value: "month", label: "Month" },
  { value: "year", label: "Year" },
] as const;

const CAPTION_LEN_BINS_SHORT = [0, 40, 80, 120, 160, 200, 240, 280, 320, 360, 400] as const;
const CAPTION_LEN_BINS_MEDIUM = [0, 80, 160, 240, 320, 400, 480, 560, 640, 720, 800] as const;
const CAPTION_LEN_BINS_LONG = [0, 120, 240, 360, 480, 600, 720, 840, 960, 1080, 1200] as const;
const DURATION_BINS = [0, 1, 2, 4, 7, 10, 15, 30, 60] as const;
const DRAFT_THRESHOLD = 160;
const ONE_MP_THRESHOLD = 943_718;

function captionLengthBins(maxLength: number): readonly number[] {
  if (maxLength <= 400) return CAPTION_LEN_BINS_SHORT;
  if (maxLength <= 800) return CAPTION_LEN_BINS_MEDIUM;
  return CAPTION_LEN_BINS_LONG;
}

interface FolderStatisticsViewProps {
  items: GalleryItem[];
  onOpenItem: (path: string) => void;
  onShowUncaptioned: () => void;
  onOpenReview: () => void;
  onSearchWord: (word: string) => void;
  onFilterRange: (axis: RangeAxis, range: GalleryRange) => void;
  onFilterAspect: (label: string) => void;
  onFilterExtension: (extension: string) => void;
}

function formatName(extension: string): string {
  return extension.replace(/^\./, "").toUpperCase();
}

function toGalleryRange(range: ChartRange): GalleryRange {
  return { min: range[0], max: range[1] };
}

export function FolderStatisticsView({
  items,
  onOpenItem,
  onShowUncaptioned,
  onOpenReview,
  onSearchWord,
  onFilterRange,
  onFilterAspect,
  onFilterExtension,
}: FolderStatisticsViewProps) {
  const [creationGrouping, setCreationGrouping] = useState<CreationTimelineGrouping | undefined>(
    () => {
      const stored = readStored(CREATION_GROUPING_KEY);
      return CREATION_GROUPING_OPTIONS.find((option) => option.value === stored)?.value;
    },
  );
  const [pickedCreationPeriod, setCreationPeriod] = useState<Date>();
  const creationPeriod = useMemo(
    () => pickedCreationPeriod ?? latestCreationDate(items),
    [pickedCreationPeriod, items],
  );
  const stats = useMemo(
    () => computeDatasetStats(items, creationGrouping, creationPeriod),
    [items, creationGrouping, creationPeriod],
  );

  const derived = useMemo(() => {
    const captionLengths: number[] = [];
    const durations: number[] = [];
    const dimensions: { width: number; height: number }[] = [];
    let shortDrafts = 0;
    let withFindings = 0;
    let belowOneMp = 0;

    for (const item of items) {
      const len = rangeValue(item, "caption_length");
      if (len != null && item.description) {
        captionLengths.push(len);
        if (len <= DRAFT_THRESHOLD) shortDrafts += 1;
      }
      if (
        isResolvableIssueItem(item) ||
        hasQualityFindings(item) ||
        isDuplicateItem(item) ||
        isCandidateItem(item)
      ) {
        withFindings += 1;
      }
      if (item.width && item.height) {
        dimensions.push({ width: item.width, height: item.height });
        if (item.width * item.height < ONE_MP_THRESHOLD) belowOneMp += 1;
      }
      if (isVideo(item)) {
        const dur = rangeValue(item, "duration");
        if (dur != null) durations.push(dur);
      }
    }

    return { captionLengths, durations, dimensions, shortDrafts, withFindings, belowOneMp };
  }, [items]);

  const mapTick = useCallback((item: GalleryItem): StripTick => {
    const len = item.description ? item.description.length : 0;
    const attn = isResolvableIssueItem(item) || hasQualityFindings(item) || isDuplicateItem(item);
    const cand = isCandidateItem(item);
    const tone = attn ? "attn" : cand ? "cand" : len > 0 ? "ok" : "none";
    const detail = attn
      ? "Has findings"
      : cand
        ? "Pending candidate"
        : len > 0
          ? `${formatCount(len)} characters`
          : "No caption";
    return {
      height: len > 0 ? Math.min(1, Math.max(0.16, len / 400)) : 0,
      tone,
      name: item.name,
      detail,
      thumbnailUrl: galleryItemThumbnailPreviewUrl(item),
    };
  }, []);

  if (stats.total === 0) {
    return (
      <div className="folder-stats folder-stats--empty">
        <EmptyState
          buddy
          title="Nothing to count yet"
          description="Open a folder with media files to see caption coverage, sizes, and frequent words."
        />
      </div>
    );
  }

  const percent = Math.floor((stats.findings.captioned / stats.total) * 100);
  const fullCaptions = Math.max(0, stats.findings.captioned - derived.shortDrafts);
  const topWordPeak = stats.topWords[0]?.count ?? 1;
  const aspectRows: BarListRow[] = stats.aspectRatios
    .filter((bucket) => bucket.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 8)
    .map((bucket) => ({ id: bucket.label, label: bucket.label, count: bucket.count }));
  const formatRows: BarListRow[] = stats.mediaTypes.byExtension.map((bucket) => ({
    id: bucket.label,
    label: formatName(bucket.label),
    count: bucket.count,
  }));

  const handlePickSize = (bucket: SizeMapBucket) => {
    const mp = (bucket.width * bucket.height) / 1_000_000;
    const lo = Math.max(0, Math.floor(mp * 10) / 10);
    const hi = Math.ceil((mp + 0.05) * 10) / 10;
    onFilterRange("megapixels", { min: lo, max: hi });
  };

  return (
    <div className="folder-stats__scroll">
      <div className="folder-stats" role="region" aria-label="Dataset statistics">
        <section className="folder-stats__lead">
          <div className="folder-stats__hero">
            <h2 className="folder-stats__figure">{percent}%</h2>
            <p>
              captioned: {formatCount(stats.findings.captioned)} of {formatCount(stats.total)}{" "}
              {stats.total === 1 ? "file" : "files"}
            </p>
          </div>

          <ul className="folder-stats__legend">
            <li className="folder-stats__legend-item folder-stats__legend-item--tick">
              <i aria-hidden="true" />
              <strong>{formatCount(fullCaptions)}</strong>
              <span>Full captions</span>
            </li>
            <li className="folder-stats__legend-item folder-stats__legend-item--tick">
              <i aria-hidden="true" />
              <strong>{formatCount(derived.shortDrafts)}</strong>
              <span>Short drafts</span>
            </li>
            <li className="folder-stats__legend-item folder-stats__legend-item--dim">
              <i aria-hidden="true" />
              <strong>{formatCount(stats.findings.missingCaption)}</strong>
              <button
                type="button"
                className="folder-stats__link"
                disabled={stats.findings.missingCaption === 0}
                onClick={onShowUncaptioned}
              >
                Without a caption
              </button>
            </li>
            <li className="folder-stats__legend-item folder-stats__legend-item--attn">
              <i aria-hidden="true" />
              <strong>{formatCount(derived.withFindings)}</strong>
              <button
                type="button"
                className="folder-stats__link"
                disabled={derived.withFindings === 0}
                onClick={onOpenReview}
              >
                With findings
              </button>
            </li>
          </ul>
        </section>

        <section className="folder-stats__section folder-stats__section--span">
          <header>
            <h3>Every file</h3>
            <p>Height is caption length, color is state. Click a tick to go there.</p>
          </header>
          <Strip
            items={items}
            tick={mapTick}
            height={72}
            label="Caption length and state of every file"
            onSeek={(index) => {
              const target = items[index];
              if (target) onOpenItem(target.path);
            }}
          />
        </section>

        {stats.captionLength && (
          <section className="folder-stats__section">
            <header>
              <h3>Caption length</h3>
              <p>
                {formatCount(stats.captionLength.min)} to {formatCount(stats.captionLength.max)}{" "}
                characters, median {formatCount(stats.captionLength.median)}
              </p>
            </header>
            <RangeChart
              label="Caption length"
              height={150}
              bins={captionLengthBins(stats.captionLength.max)}
              values={derived.captionLengths}
              unit=" chars"
              value={null}
              onChange={(range) => {
                if (range) onFilterRange("caption_length", toGalleryRange(range));
              }}
            />
          </section>
        )}

        {derived.dimensions.length > 0 && (
          <section className="folder-stats__section">
            <header>
              <h3>Picture sizes</h3>
              <p>
                {formatCount(derived.belowOneMp)} {derived.belowOneMp === 1 ? "file" : "files"}{" "}
                below the 1 MP training size
              </p>
            </header>
            <SizeMap items={derived.dimensions} height={190} onPick={handlePickSize} />
          </section>
        )}

        {derived.durations.length > 0 && (
          <section className="folder-stats__section">
            <header>
              <h3>Video duration</h3>
              <p>Drag across the bars to filter clips by length.</p>
            </header>
            <RangeChart
              label="Video duration"
              height={140}
              bins={DURATION_BINS}
              values={derived.durations}
              unit=" s"
              value={null}
              onChange={(range) => {
                if (range) onFilterRange("duration", toGalleryRange(range));
              }}
            />
          </section>
        )}

        {stats.topWords.length > 0 && (
          <section className="folder-stats__section folder-stats__section--span">
            <header>
              <h3>Words used most</h3>
              <p>How many captions use each word. Click one to see them.</p>
            </header>
            <div className="folder-stats__wordgrid">
              {stats.topWords.map((entry) => (
                <button
                  key={entry.word}
                  type="button"
                  className="folder-stats__word"
                  onClick={() => onSearchWord(entry.word)}
                >
                  <span className="folder-stats__word-label">{entry.word}</span>
                  <span className="folder-stats__word-track" aria-hidden="true">
                    <span
                      className="folder-stats__word-fill"
                      style={{ width: `${(entry.count / topWordPeak) * 100}%` }}
                    />
                  </span>
                  <strong className="folder-stats__word-count">{formatCount(entry.count)}</strong>
                </button>
              ))}
            </div>
          </section>
        )}

        {aspectRows.length > 0 && (
          <section className="folder-stats__section">
            <header>
              <h3>Aspect ratio</h3>
              <p>Nearest common shape</p>
            </header>
            <BarList
              rows={aspectRows}
              label="Aspect ratio distribution"
              onPick={(row) => onFilterAspect(row.id)}
            />
          </section>
        )}

        {formatRows.length > 0 && (
          <section className="folder-stats__section">
            <header>
              <h3>Formats</h3>
              <p>
                {formatCount(formatRows.length)} file {formatRows.length === 1 ? "type" : "types"}
              </p>
            </header>
            <BarList
              rows={formatRows}
              label="Format distribution"
              onPick={(row) => onFilterExtension(row.id)}
            />
          </section>
        )}

        <section className="folder-stats__section folder-stats__section--span">
          <header className="folder-stats__timeline-head">
            <div>
              <h3>Created</h3>
              <p>When media files in this folder were created.</p>
            </div>
            {stats.creationTimeline.length > 0 && (
              <SegmentedControl
                label="Creation timeline grouping"
                value={stats.creationTimelineGrouping}
                options={CREATION_GROUPING_OPTIONS}
                onChange={(value) => {
                  setCreationGrouping(value);
                  writeStored(CREATION_GROUPING_KEY, value);
                }}
              />
            )}
          </header>
          <CreationTimelineChart
            buckets={stats.creationTimeline}
            grouping={stats.creationTimelineGrouping}
            onNavigatePeriod={(direction) => {
              if (!creationPeriod) return;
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
            <p className="folder-stats__note">Creation dates are unavailable for this folder.</p>
          )}
          {stats.creationTimeline.length > 0 && stats.unknownCreationDate > 0 && (
            <p className="folder-stats__note">
              {formatCount(stats.unknownCreationDate)}{" "}
              {stats.unknownCreationDate === 1 ? "file has" : "files have"} an unknown creation
              date.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
