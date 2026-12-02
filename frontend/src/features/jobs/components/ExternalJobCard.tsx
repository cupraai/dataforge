import { ProgressBar } from "@/shared/ui/ProgressBar";
import { IconButton } from "@/shared/ui/IconButton";
import { iconBan, iconBrain, iconDot, iconHourglass, iconLoader2 } from "@/shared/icons";
import type { ExternalJob } from "@/shared/types";
import {
  EXTERNAL_TRAINER_LABELS,
  externalJobProgressPercent,
  externalJobRemainingTimeLabel,
  externalJobStatusLabel,
} from "@/features/jobs/lib/externalJobs";
import { useExternalTrainingLoss } from "@/features/jobs/hooks/useTrainingLoss";
import { useExternalTrainingSamples } from "@/features/jobs/hooks/useTrainingSamples";
import { openableCardProps } from "@/features/jobs/lib/cardClick";
import { formatCount } from "@/shared/lib/format";
import { classNames } from "@/shared/lib/classNames";
import { Badge } from "@/shared/ui/Badge";
import { Icon } from "@/shared/ui/Icon";
import { LossGraph } from "./LossGraph";
import { TrainingSamples } from "./TrainingSamples";
import { Tooltip } from "@/shared/ui/Tooltip";

const LOSS_DIGITS = 4;

interface ExternalJobCardProps {
  job: ExternalJob;
  isCurrentFolder?: boolean;
  onOpenFolder?: (folderPath: string) => void;
  onStop?: (job: ExternalJob) => void;
  stopping?: boolean;
  onLightboxOpenChange?: (open: boolean) => void;
}

interface JobStatProps {
  label: string;
  value: string;
  total?: string | null;
}

function JobStat({ label, value, total }: JobStatProps) {
  return (
    <div className="job-card__stat">
      <dt className="job-card__stat-label">{label}</dt>
      <dd className="job-card__stat-value">
        {value}
        {total != null && <span className="job-card__stat-total">/{total}</span>}
      </dd>
    </div>
  );
}

function stopTooltip(job: ExternalJob, stopping: boolean): string {
  if (stopping) return job.status === "saving" ? "Saving checkpoint..." : "Stopping job...";
  return job.stop_saves_checkpoint ? "Stop job and save checkpoint" : "Stop job";
}

export function ExternalJobCard({
  job,
  isCurrentFolder = false,
  onOpenFolder,
  onStop,
  stopping = false,
  onLightboxOpenChange,
}: ExternalJobCardProps) {
  const progress = externalJobProgressPercent(job);
  const samples = useExternalTrainingSamples(job);
  const loss = useExternalTrainingLoss(job);
  const remainingTime = externalJobRemainingTimeLabel(job);
  const datasetFolder = job.dataset_folder;
  const openDataset = datasetFolder && onOpenFolder ? () => onOpenFolder(datasetFolder) : undefined;
  // A queued run can wait a long time with nothing happening yet; a paused one waits for a resume.
  const queued = job.status === "queued" && !stopping;
  const waiting = (job.status === "queued" || job.status === "paused") && !stopping;
  return (
    /* oxlint-disable-next-line
       jsx-a11y/no-noninteractive-element-interactions,
       jsx-a11y/no-noninteractive-tabindex
       -- the card is the control; a button role would nest its own buttons */
    <article
      className={classNames(
        "job-card job-card--external",
        waiting ? "job-card--queued" : "job-card--active",
        isCurrentFolder && "job-card--current",
        openDataset && "job-card--openable",
      )}
      aria-label={`external job ${job.name}`}
      {...openableCardProps(openDataset)}
    >
      <div className="job-card__header">
        <div className="job-card__folder job-card__folder--static">
          <Icon icon={iconBrain} className="job-card__folder-icon" />
          <Tooltip content={job.name} whenTruncated>
            <span className="job-card__folder-name">{job.name}</span>
          </Tooltip>
        </div>

        <div className="job-card__header-actions">
          <Badge
            tone="accent"
            icon={waiting ? iconHourglass : iconLoader2}
            spin={!waiting}
            className={waiting ? "job-card__badge--queued" : undefined}
          >
            {externalJobStatusLabel(job, stopping)}
          </Badge>

          {onStop && (
            <IconButton
              icon={iconBan}
              label={`Stop job ${job.name}`}
              tooltip={stopTooltip(job, stopping)}
              size="xs"
              tone="warning"
              busy={stopping}
              onClick={() => onStop(job)}
            />
          )}
        </div>
      </div>

      <div className="job-card__source">
        {job.model ?? "Unknown model"}
        {job.info && (
          <>
            <Icon icon={iconDot} className="job-card__source-separator app-icon--dot" />
            {job.info}
          </>
        )}
      </div>

      {queued ? (
        <p className="job-card__waiting">
          <Icon icon={iconHourglass} className="job-card__waiting-icon" />
          <span className="job-card__waiting-text">
            Waiting in the {EXTERNAL_TRAINER_LABELS[job.provider]} queue
          </span>
        </p>
      ) : (
        <>
          <div className="job-card__meta">
            <dl className="job-card__stats">
              <JobStat
                label="Step"
                value={formatCount(job.step)}
                total={job.total_steps != null ? formatCount(job.total_steps) : "..."}
              />
              {job.epoch != null && (
                <JobStat
                  label="Epoch"
                  value={String(job.epoch)}
                  total={job.total_epochs != null ? String(job.total_epochs) : null}
                />
              )}
              {job.loss != null && <JobStat label="Loss" value={job.loss.toFixed(LOSS_DIGITS)} />}
            </dl>
            {remainingTime && <span className="job-card__remaining">{remainingTime}</span>}
          </div>

          <ProgressBar
            className="job-card__progress"
            value={progress}
            label={`Progress for ${job.name}`}
          />

          <LossGraph points={loss} />
        </>
      )}

      <TrainingSamples round={samples} compact onLightboxOpenChange={onLightboxOpenChange} />
    </article>
  );
}
