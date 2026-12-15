import { useState } from "react";
import { ProgressBar } from "@/shared/ui/ProgressBar";
import { IconButton } from "@/shared/ui/IconButton";
import { Button } from "@/shared/ui/Button";
import {
  iconBan,
  iconCircleAlert,
  iconFolder,
  iconHourglass,
  iconRotateCw,
  iconSliders,
  iconTrash2,
  iconTriangleAlert,
  iconUndo2,
  iconWorkflow,
} from "@/shared/icons";
import type { Job } from "@/shared/types";
import {
  isActiveJobStatus,
  jobErrorMessage,
  jobIcon,
  jobIsCancelled,
  jobShowsErrorState,
  jobShowsWarningState,
  jobStatusTone,
  jobTypeLabel,
  jobWarningMessage,
  progressPercent,
  workflowRunLabel,
  type QueueSpot,
} from "@/features/jobs/lib/jobs";
import {
  jobHeadline,
  jobOutcomeMix,
  jobThroughputLabel,
  jobUnitWord,
  jobWhenLabel,
  jobWorkflow,
  type JobOutcomeMix,
} from "@/features/jobs/lib/jobInsights";
import { useJobTimeLabel } from "@/features/jobs/hooks/useJobTimeLabel";
import { jobSettingsSummary } from "@/features/jobs/lib/jobSettings";
import type { JobFollowUp } from "@/features/jobs/lib/jobFollowUps";
import { openableCardProps } from "@/features/jobs/lib/cardClick";
import { classNames } from "@/shared/lib/classNames";
import { formatCount } from "@/shared/lib/format";
import { Icon } from "@/shared/ui/Icon";
import { JobStatusBadge } from "./JobStatusBadge";
import { JobFileResults } from "./JobFileResults";
import { ComfyProcessLog } from "@/features/automation/components/ComfyProcessLog";
import { Tooltip } from "@/shared/ui/Tooltip";

interface JobCardProps {
  onOpenItem?: (path: string) => void;
  onRetryFailed?: (paths: string[]) => void;
  /** Opens the job's dialog with the settings it ran with; offered once it has finished. */
  onRunAgain?: () => void;
  followUps?: readonly JobFollowUp[];
  job: Job;
  /** Finished since the drawer was last closed. */
  isNew?: boolean;
  /** Just brought into view by a notification's Show job. */
  marked?: boolean;
  /** Shared by every card so relative times agree; defaults to render time. */
  nowMs?: number;
  isCurrentFolder?: boolean;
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

const MIX_PARTS: ReadonlyArray<{ key: keyof JobOutcomeMix; word: string }> = [
  { key: "done", word: "done" },
  { key: "skipped", word: "skipped" },
  { key: "failed", word: "failed" },
  { key: "notRun", word: "not run" },
];

function JobOutcome({ mix }: { mix: JobOutcomeMix }) {
  const parts = MIX_PARTS.filter(({ key }) => mix[key] > 0);
  const summary = parts.map(({ key, word }) => `${formatCount(mix[key])} ${word}`).join(", ");

  return (
    <figure className="job-card__outcome" aria-label={`Outcome: ${summary}`}>
      <div className="job-card__outcome-track" aria-hidden="true">
        {parts.map(({ key }) => (
          <span
            key={key}
            className={`job-card__outcome-segment job-card__outcome-segment--${key}`}
            style={{ flexGrow: mix[key] }}
          />
        ))}
      </div>
      <figcaption className="job-card__outcome-legend" aria-hidden="true">
        {parts.map(({ key, word }) => (
          <span key={key} className={`job-card__outcome-item job-card__outcome-item--${key}`}>
            <strong>{formatCount(mix[key])}</strong> {word}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

export function JobCard({
  job,
  isNew = false,
  marked = false,
  nowMs,
  isCurrentFolder = false,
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
  const tone = jobStatusTone(job);
  const active = isActiveJobStatus(job.status);
  const showError = jobShowsErrorState(job);
  const showWarning = jobShowsWarningState(job);
  const showCancelled = jobIsCancelled(job);
  const errorMessage = jobErrorMessage(job);
  const warningMessage = jobWarningMessage(job);
  const folderLabel = job.folder_name || job.folder;
  const label = jobTypeLabel(job);
  const timeLabel = useJobTimeLabel(job);
  const when = jobWhenLabel(job, nowMs);
  const workflow = jobWorkflow(job);
  const runLabel = workflowRunLabel(job);
  const settingsSummary = jobSettingsSummary(job);
  const mix = active ? null : jobOutcomeMix(job);
  const throughput = jobThroughputLabel(job);
  const headline = jobHeadline(job);
  const percent = progressPercent(job);
  const countLabel =
    job.total > 0
      ? `${formatCount(job.processed)} of ${formatCount(job.total)} ${jobUnitWord(job, job.total)}`
      : null;
  const [undoing, setUndoing] = useState(false);
  const canUndo = !active && job.undoable && onUndo !== undefined;
  const hasFollowUps = !active && followUps.length > 0;
  const openFolder = onOpenFolder ? () => onOpenFolder(job.folder) : undefined;

  return (
    <article
      className={classNames(
        "job-card",
        `job-card--${tone}`,
        isCurrentFolder && "job-card--current",
        isNew && "job-card--new",
        marked && "job-card--marked",
        openFolder && "job-card--openable",
      )}
      data-job-id={job.id}
      aria-label={`${label} job for ${folderLabel}`}
      {...openableCardProps(openFolder)}
    >
      <div className="job-card__header">
        <span className="job-card__type-icon" aria-hidden="true">
          <Icon icon={jobIcon(job)} />
        </span>

        <div className="job-card__heading">
          <div className="job-card__title-row">
            <h4 className="job-card__title">{label}</h4>
            {isNew && <span className="job-card__new">New</span>}
          </div>
          <div className="job-card__subtitle">
            <span className="job-card__folder">
              <Icon icon={iconFolder} className="job-card__folder-icon" />
              <Tooltip content={folderLabel} whenTruncated>
                <span className="job-card__folder-name">{folderLabel}</span>
              </Tooltip>
            </span>
            {when && (
              <Tooltip content={when.title ?? undefined}>
                <span className="job-card__when">{when.label}</span>
              </Tooltip>
            )}
          </div>
          {runLabel && (
            <p className="job-card__workflow-run">
              <Icon icon={iconWorkflow} />
              {runLabel}
            </p>
          )}
          {settingsSummary && (
            <p className="job-card__settings">
              <Icon icon={iconSliders} />
              <Tooltip content={settingsSummary} whenTruncated>
                <span className="job-card__settings-text">{settingsSummary}</span>
              </Tooltip>
            </p>
          )}
        </div>

        <div className="job-card__header-actions">
          <JobStatusBadge job={job} />

          {active && onCancel && (
            <IconButton
              icon={iconBan}
              label={`Cancel job for ${folderLabel}`}
              tooltip={cancelling ? "Cancelling job..." : "Cancel job"}
              size="xs"
              tone="warning"
              busy={cancelling}
              onClick={() => onCancel(job.id)}
            />
          )}

          {canUndo && (
            <IconButton
              icon={iconUndo2}
              label={`Undo job for ${folderLabel}`}
              tooltip="Restore the captions this job replaced"
              size="xs"
              busy={undoing}
              onClick={() => {
                setUndoing(true);
                void onUndo(job.id).finally(() => setUndoing(false));
              }}
            />
          )}

          {!active && onRunAgain && (
            <IconButton
              icon={iconRotateCw}
              label={`Run ${label} again`}
              tooltip="Run again with these settings"
              size="xs"
              onClick={onRunAgain}
            />
          )}

          {!active && onDelete && (
            <IconButton
              icon={iconTrash2}
              label={`Delete job for ${folderLabel}`}
              tooltip="Delete job"
              onClick={() => onDelete(job.id)}
              size="xs"
              tone="danger"
            />
          )}
        </div>
      </div>

      {workflow && (
        <p className="job-card__workflow">
          <span className="job-card__workflow-kind">Workflow</span>
          <Tooltip content={workflow} whenTruncated>
            <span className="job-card__workflow-name">{workflow}</span>
          </Tooltip>
        </p>
      )}

      {job.status === "queued" && (
        <p className="job-card__waiting">
          <Icon icon={iconHourglass} className="job-card__waiting-icon" />
          <span className="job-card__waiting-text">
            {queueSpot?.waitsFor ? (
              <>
                Starts after <strong>{jobTypeLabel(queueSpot.waitsFor)}</strong>
              </>
            ) : (
              "Waiting to start"
            )}
          </span>
          {queueSpot && (
            <span className="job-card__waiting-spot">
              {queueSpot.position === 1 ? "Next up" : `${ordinal(queueSpot.position)} in line`}
            </span>
          )}
        </p>
      )}

      {active && job.status !== "queued" && (
        <div className="job-card__live">
          <div className="job-card__live-row">
            <span className="job-card__count">{countLabel ?? "Preparing..."}</span>
            {timeLabel && <span className="job-card__remaining">{timeLabel}</span>}
            {job.total > 0 && <span className="job-card__percent">{percent}%</span>}
          </div>
          <ProgressBar
            className="job-card__progress"
            value={percent}
            label={`Progress for ${folderLabel}`}
            tone={
              showError ? "error" : showCancelled ? "cancelled" : showWarning ? "warning" : null
            }
          />
          {job.current_name && <p className="job-card__current">{job.current_name}</p>}
        </div>
      )}

      {!active && mix && <JobOutcome mix={mix} />}

      {!active && (
        <ul className="job-card__facts">
          {!mix && countLabel && <li className="job-card__count">{countLabel}</li>}
          {headline && <li className="job-card__headline">{headline}</li>}
          {timeLabel && <li className="job-card__remaining">{timeLabel}</li>}
          {throughput && <li>{throughput}</li>}
        </ul>
      )}

      {warningMessage && (
        <div className="job-card__warning" role="status">
          <Icon icon={iconTriangleAlert} className="job-card__warning-icon" />
          <span>{warningMessage}</span>
        </div>
      )}

      {errorMessage && (
        <div className="job-card__error" role="alert">
          <Icon icon={iconCircleAlert} className="job-card__error-icon" />
          <span>{errorMessage}</span>
        </div>
      )}

      {hasFollowUps && (
        <div className="job-card__follow-ups">
          {followUps.map((followUp) => (
            <Button
              icon={followUp.icon}
              key={followUp.label}
              onClick={followUp.onClick}
              variant="primary"
              size="xs"
            >
              {followUp.label}
            </Button>
          ))}
        </div>
      )}

      <ComfyProcessLog job={job} />
      <JobFileResults job={job} onOpenItem={onOpenItem} onRetryFailed={onRetryFailed} />
    </article>
  );
}
