import { useExternalTrainingLoss } from "@/features/jobs/hooks/useTrainingLoss";
import { useExternalTrainingSamples } from "@/features/jobs/hooks/useTrainingSamples";
import { openableCardProps } from "@/features/jobs/lib/cardClick";
import {
  EXTERNAL_TRAINER_LABELS,
  externalJobProgressPercent,
  externalJobRemainingTimeLabel,
  externalJobStatusLabel,
} from "@/features/jobs/lib/externalJobs";
import { iconActivity, iconCircleStop } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatCount } from "@/shared/lib/format";
import type { ExternalJob } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { Icon } from "@/shared/ui/Icon";
import { ProgressBar } from "@/shared/ui/ProgressBar";
import { Tooltip } from "@/shared/ui/Tooltip";
import { LossGraph } from "./LossGraph";
import { TrainingSamples } from "./TrainingSamples";

const LOSS_DIGITS = 4;

interface ExternalJobCardProps {
  job: ExternalJob;
  onOpenFolder?: (folderPath: string) => void;
  onStop?: (job: ExternalJob) => void;
  stopping?: boolean;
  onLightboxOpenChange?: (open: boolean) => void;
}

function positionLabel(job: ExternalJob): string {
  const total = job.total_steps == null ? null : formatCount(job.total_steps);
  if (job.status === "queued") return total ? `${total} steps` : "Waiting to start";
  return total ? `Step ${formatCount(job.step)} of ${total}` : `Step ${formatCount(job.step)}`;
}

function factsLabel(job: ExternalJob): string {
  const epoch =
    job.epoch == null
      ? null
      : job.total_epochs == null
        ? `epoch ${job.epoch}`
        : `epoch ${job.epoch} of ${job.total_epochs}`;
  // Trainers often repeat their status as the detail.
  const info = job.info === externalJobStatusLabel(job) ? null : job.info;
  return [EXTERNAL_TRAINER_LABELS[job.provider], job.model, epoch, info]
    .filter(Boolean)
    .join(" · ");
}

/** A run in an external trainer: where it is, its loss and samples, and a way to stop it. */
export function ExternalJobCard({
  job,
  onOpenFolder,
  onStop,
  stopping = false,
  onLightboxOpenChange,
}: ExternalJobCardProps) {
  const samples = useExternalTrainingSamples(job);
  const loss = useExternalTrainingLoss(job);
  const datasetFolder = job.dataset_folder;
  const openDataset = datasetFolder && onOpenFolder ? () => onOpenFolder(datasetFolder) : undefined;
  const facts = factsLabel(job);
  // A queued run can wait a long time with nothing happening yet; a paused one waits for a resume.
  const waiting = (job.status === "queued" || job.status === "paused") && !stopping;
  const status = externalJobStatusLabel(job, stopping);

  return (
    <article
      className={classNames("job-card", openDataset && "job-card--openable")}
      aria-label={`external job ${job.name}`}
      {...openableCardProps(openDataset)}
    >
      <div className="job-card__header">
        <Icon icon={iconActivity} className="job-card__icon" />
        <Tooltip content={job.name} whenTruncated>
          <h4 className="job-card__title">{job.name}</h4>
        </Tooltip>
        <span className={classNames("job-card__state", !waiting && "job-card__state--active")}>
          {stopping ? status : (externalJobRemainingTimeLabel(job) ?? status)}
        </span>
      </div>

      <div className="job-card__copy">
        <p className="job-card__summary">{positionLabel(job)}</p>
        <Tooltip content={facts} whenTruncated>
          <p className="job-card__source">{facts}</p>
        </Tooltip>
      </div>

      {job.status !== "queued" && (
        <>
          <ProgressBar value={externalJobProgressPercent(job)} label={`Progress for ${job.name}`} />
          {(job.loss != null || loss.length > 1) && (
            <h5 className="job-card__part">
              Loss
              {job.loss != null && (
                <span className="job-card__part-value">{job.loss.toFixed(LOSS_DIGITS)}</span>
              )}
            </h5>
          )}
          <LossGraph points={loss} />
        </>
      )}

      <TrainingSamples round={samples} onLightboxOpenChange={onLightboxOpenChange} />

      {(openDataset || onStop) && (
        <div className="job-card__footer job-card__footer--spread">
          {openDataset && (
            <Button size="xs" onClick={openDataset}>
              Open dataset
            </Button>
          )}
          {onStop && (
            <Button
              size="xs"
              icon={iconCircleStop}
              className="job-card__stop"
              disabled={stopping || job.status === "saving" || job.status === "stopping"}
              onClick={() => onStop(job)}
            >
              {job.stop_saves_checkpoint ? "Stop and save" : "Stop"}
            </Button>
          )}
        </div>
      )}
    </article>
  );
}
