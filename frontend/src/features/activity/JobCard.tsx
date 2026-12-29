import { useId, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { jobResultsQueryOptions } from "@/features/activity/useJobFileResults";
import { useJobTimeLabel } from "@/features/activity/useJobTimeLabel";
import { openableCardProps } from "@/features/activity/cardClick";
import { failedCountFromStats, failedResultPaths } from "@/entities/operation/jobFileResults";
import type { JobFollowUp } from "@/features/activity/jobFollowUps";
import {
  jobMix,
  jobOutcomeSentence,
  jobState,
  jobThroughputLabel,
  jobUnitWord,
  jobWhenLabel,
  jobWorkflow,
} from "@/entities/operation/jobInsights";
import {
  formatElapsed,
  isActiveJobStatus,
  jobElapsedSeconds,
  jobErrorMessage,
  jobIcon,
  jobTypeLabel,
  jobWarningMessage,
  stepShare,
  workflowRunLabel,
  type QueueSpot,
} from "@/entities/operation/jobs";
import { jobSettingsSummary } from "@/entities/operation/jobSettings";
import { iconFiles, iconRotateCw, iconTrash2 } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatCount } from "@/shared/lib/format";
import type { Job } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { Tooltip } from "@/shared/ui/Tooltip";
import { JobFileResults } from "./JobFileResults";
import { JobStrip } from "./JobStrip";

interface JobCardProps {
  onOpenItem?: (path: string) => void;
  onRetryFailed?: (paths: string[]) => void;
  /** Opens the job's dialog with the settings it ran with; offered once it has finished. */
  onRunAgain?: () => void;
  followUps?: readonly JobFollowUp[];
  job: Job;
  /** Just brought into view by a notification's Show job. */
  marked?: boolean;
  /** Shared by every card so relative times agree; defaults to render time. */
  nowMs?: number;
  onOpenFolder?: (folderPath: string) => void;
  onCancel?: (jobId: string) => void;
  onDelete?: (jobId: string) => void;
  /** Restores the captions a finished caption job replaced; offered while the job is undoable. */
  onUndo?: (jobId: string) => Promise<void>;
  cancelling?: boolean;
  /** Where a queued job stands in its folder's queue. */
  queueSpot?: QueueSpot | null;
}

function ordinal(value: number): string {
  const tens = value % 100;
  if (tens >= 11 && tens <= 13) return `${value}th`;
  return `${value}${["th", "st", "nd", "rd"][value % 10] ?? "th"}`;
}

/** What the job is doing or did, in one line. */
function summaryOf(job: Job, queueSpot: QueueSpot | null | undefined): string {
  if (job.status === "queued") {
    return queueSpot?.waitsFor
      ? `Starts after ${jobTypeLabel(queueSpot.waitsFor)}`
      : "Waiting to start";
  }
  if (!isActiveJobStatus(job.status)) return jobOutcomeSentence(job);
  if (job.total <= 0) return "Preparing...";
  return `${formatCount(job.processed)} of ${formatCount(job.total)} ${jobUnitWord(job, job.total)}`;
}

export function JobCard({
  job,
  marked = false,
  nowMs,
  onOpenFolder,
  onCancel,
  onDelete,
  onUndo,
  cancelling = false,
  onOpenItem,
  onRetryFailed,
  onRunAgain,
  followUps = [],
  queueSpot,
}: JobCardProps) {
  const queryClient = useQueryClient();
  const filesId = useId();
  const [filesOpen, setFilesOpen] = useState(false);
  const [undoing, setUndoing] = useState(false);

  const active = isActiveJobStatus(job.status);
  const running = job.status === "running";
  const folderLabel = job.folder_name || job.folder;
  const label = jobTypeLabel(job);
  const timeLabel = useJobTimeLabel(job);
  const state = jobState(job);
  const mix = jobMix(job);
  const share = running ? stepShare(job) : null;
  const hasSteps = share !== null && job.step != null && job.steps != null && job.steps > 0;
  const stepLabel = hasSteps
    ? job.step! >= job.steps!
      ? "Finishing..."
      : `Step ${formatCount(job.step!)} of ${formatCount(job.steps!)}`
    : null;
  const failedCount = active ? 0 : failedCountFromStats(job.stats);
  const when = jobWhenLabel(job, nowMs);
  const elapsed = jobElapsedSeconds(job);
  const source = [workflowRunLabel(job), jobWorkflow(job)].filter(Boolean).join(" · ");
  const settings = jobSettingsSummary(job);
  const problem = jobErrorMessage(job) ?? jobWarningMessage(job);
  const canUndo = !active && job.undoable && onUndo !== undefined;
  const openFolder = onOpenFolder ? () => onOpenFolder(job.folder) : undefined;

  const filesToggle = {
    "aria-expanded": filesOpen,
    "aria-controls": filesId,
    onClick: () => setFilesOpen((open) => !open),
  };
  const filesLabel = filesOpen ? "Hide files" : "Show files";

  const retryFailed = async () => {
    try {
      const results = await queryClient.query(jobResultsQueryOptions(job));
      onRetryFailed?.(failedResultPaths(results));
    } catch {
      // The open list says that the results are gone.
      setFilesOpen(true);
    }
  };

  return (
    <article
      className={classNames(
        "job-card",
        marked && "job-card--marked",
        openFolder && "job-card--openable",
      )}
      data-job-id={job.id}
      aria-label={`${label} job for ${folderLabel}`}
      {...openableCardProps(openFolder)}
    >
      <div className="job-card__header">
        <Icon icon={jobIcon(job)} className="job-card__icon" />
        <Tooltip content={settings ?? undefined}>
          <h4 className="job-card__title">{label}</h4>
        </Tooltip>
        <span className={classNames("job-card__state", `job-card__state--${state.tone}`)}>
          {running ? timeLabel : state.label}
        </span>
      </div>

      {mix && (running || mix.failed > 0) && (
        <JobStrip
          mix={mix}
          live={running}
          activeProgress={share}
          valueText={stepLabel ?? undefined}
          label={running ? `Progress for ${folderLabel}` : `Files of ${label}`}
        />
      )}

      {stepLabel && <p className="job-card__step">{stepLabel}</p>}

      <div className="job-card__meta">
        <div className="job-card__copy">
          <p className="job-card__summary">
            {summaryOf(job, queueSpot)}
            {running && job.current_name && (
              <span className="job-card__current">{job.current_name}</span>
            )}
          </p>
          <p className="job-card__facts">
            <span className="job-card__folder">{folderLabel}</span>
            {when && (
              <Tooltip content={when.title ?? undefined}>
                <span className="job-card__fact">{when.label}</span>
              </Tooltip>
            )}
            {elapsed !== null && (
              <Tooltip content={jobThroughputLabel(job) ?? undefined}>
                <span className="job-card__fact">took {formatElapsed(elapsed)}</span>
              </Tooltip>
            )}
            {queueSpot && (
              <span className="job-card__fact">
                {queueSpot.position === 1 ? "next up" : `${ordinal(queueSpot.position)} in line`}
              </span>
            )}
          </p>
          {source && (
            <Tooltip content={source} whenTruncated>
              <p className="job-card__source">{source}</p>
            </Tooltip>
          )}
        </div>

        {active && onCancel && (
          <Button
            size="xs"
            busy={cancelling}
            aria-label={`${running ? "Cancel" : "Remove"} job for ${folderLabel}`}
            onClick={() => onCancel(job.id)}
          >
            {running ? "Cancel" : "Remove"}
          </Button>
        )}
        {!active && failedCount === 0 && (
          <IconButton
            icon={iconFiles}
            label={filesLabel}
            size="xs"
            variant="ghost"
            {...filesToggle}
          />
        )}
        {!active && onRunAgain && (
          <IconButton
            icon={iconRotateCw}
            label={`Run ${label} again`}
            tooltip="Run again with these settings"
            size="xs"
            variant="ghost"
            onClick={onRunAgain}
          />
        )}
        {!active && onDelete && (
          <IconButton
            icon={iconTrash2}
            label={`Delete job for ${folderLabel}`}
            tooltip="Delete job"
            size="xs"
            variant="ghost"
            onClick={() => onDelete(job.id)}
          />
        )}
      </div>

      {problem && (
        <p className="job-card__problem" role={jobErrorMessage(job) ? "alert" : "status"}>
          {problem}
        </p>
      )}

      {!active && (followUps.length > 0 || canUndo || failedCount > 0) && (
        <div className="job-card__footer">
          {followUps.map((followUp) => (
            <Button key={followUp.label} size="xs" onClick={followUp.onClick}>
              {followUp.label}
            </Button>
          ))}
          {canUndo && (
            <Button
              size="xs"
              busy={undoing}
              aria-label={`Undo job for ${folderLabel}`}
              onClick={() => {
                setUndoing(true);
                void onUndo(job.id).finally(() => setUndoing(false));
              }}
            >
              Undo
            </Button>
          )}
          {failedCount > 0 && onRetryFailed && (
            <Button size="xs" onClick={() => void retryFailed()}>
              Retry failed
            </Button>
          )}
          {failedCount > 0 && (
            <Button size="xs" variant="text" {...filesToggle}>
              {filesLabel}
            </Button>
          )}
        </div>
      )}

      {!active && (
        <div id={filesId} hidden={!filesOpen}>
          {filesOpen && <JobFileResults job={job} onOpenItem={onOpenItem} />}
        </div>
      )}
    </article>
  );
}
