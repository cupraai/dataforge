import { useState } from "react";
import { optionalThumbnailUrl } from "@/features/gallery/api/media";
import { useJobFileResults } from "@/features/jobs/hooks/useJobFileResults";
import {
  cancelledCountFromStats,
  groupResultsForDisplay,
  resultStatusLabel,
  resultToneOf,
  type ResultGroup,
} from "@/features/jobs/lib/jobFileResults";
import { classNames } from "@/shared/lib/classNames";
import { formatCount } from "@/shared/lib/format";
import type { Job, JobFileResult } from "@/shared/types";
import { Tooltip } from "@/shared/ui/Tooltip";

interface JobFileResultsProps {
  job: Job;
  onOpenItem?: (path: string) => void;
}

/** A cancelled run counts far more files than it has rows, so the remainder is stated in words. */
function unlistedNote(group: ResultGroup): string | null {
  const unlisted = group.count - group.results.length;
  if (unlisted <= 0) return null;
  if (group.results.length > 0) return `${unlisted} more never started.`;
  return unlisted === 1 ? "1 file never started." : `${unlisted} files never started.`;
}

/** Why the file ended as it did; its group's heading already says that it was done. */
function reasonFor(result: JobFileResult): string | null {
  const parts = [
    result.message || (result.status === "success" ? null : resultStatusLabel(result.status)),
    result.shared_with.length > 0 && `Caption shared with ${result.shared_with.join(", ")}`,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : null;
}

function ResultRow({
  result,
  onOpenItem,
}: {
  result: JobFileResult;
  onOpenItem?: (path: string) => void;
}) {
  const [thumbFailed, setThumbFailed] = useState(false);
  // A file the job made shows itself.
  const thumb =
    resultToneOf(result) === "done" && result.preview && !thumbFailed ? result.preview : null;
  const reason = reasonFor(result);

  const content = (
    <>
      {thumb && (
        <img
          className="job-file-results__thumb"
          src={optionalThumbnailUrl(thumb, 96)}
          alt=""
          loading="lazy"
          onError={() => setThumbFailed(true)}
        />
      )}
      <span className="job-file-results__text">
        <Tooltip content={result.name} whenTruncated>
          <span className="job-file-results__name">{result.name}</span>
        </Tooltip>
        {reason && <span className="job-file-results__reason">{reason}</span>}
      </span>
    </>
  );

  return (
    <li>
      {onOpenItem ? (
        <button
          type="button"
          className="job-file-results__row job-file-results__row--action"
          // Names the row after the file alone, so the reason stays out of the label.
          aria-label={result.name}
          onClick={() => onOpenItem(result.path)}
        >
          {content}
        </button>
      ) : (
        <div className="job-file-results__row">{content}</div>
      )}
    </li>
  );
}

/** What happened to each file of a finished job, failures first. Fetched when it is opened. */
export function JobFileResults({ job, onOpenItem }: JobFileResultsProps) {
  const { results, loading, failed } = useJobFileResults(job);
  const groups = groupResultsForDisplay(results, cancelledCountFromStats(job.stats));

  if (loading) return <p className="job-file-results">Loading results...</p>;
  if (failed) {
    return (
      <p className="job-file-results" role="alert">
        This job&apos;s results are no longer stored.
      </p>
    );
  }
  if (groups.length === 0) {
    return <p className="job-file-results">This job recorded no per-file results.</p>;
  }

  return (
    <div className="job-file-results" data-scroll-lock-allow>
      {groups.map((group) => {
        const unlisted = unlistedNote(group);
        return (
          <section key={group.tone}>
            <h5
              className={classNames(
                "job-file-results__heading",
                `job-file-results__heading--${group.tone}`,
              )}
            >
              {formatCount(group.count)} {group.label.toLowerCase()}
            </h5>
            {group.results.length > 0 && (
              <ul className="job-file-results__list">
                {group.results.map((result) => (
                  <ResultRow key={result.path} result={result} onOpenItem={onOpenItem} />
                ))}
              </ul>
            )}
            {unlisted && <p className="job-file-results__reason">{unlisted}</p>}
          </section>
        );
      })}
    </div>
  );
}
