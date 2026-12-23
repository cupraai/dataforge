import { openableCardProps } from "@/features/jobs/lib/cardClick";
import { iconClapperboard } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import type { VideoProjectExportState } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { Icon } from "@/shared/ui/Icon";
import { ProgressBar } from "@/shared/ui/ProgressBar";
import { Tooltip } from "@/shared/ui/Tooltip";

interface VideoExportCardProps {
  item: VideoProjectExportState;
  onOpenFolder?: (folderPath: string) => void;
  onCancel: (exportId: string) => void;
}

/** A video export while it renders; its outcome is announced by a notification. */
export function VideoExportCard({ item, onOpenFolder, onCancel }: VideoExportCardProps) {
  const progress = Math.round(item.progress * 100);
  const openFolder = onOpenFolder ? () => onOpenFolder(item.folder) : undefined;

  return (
    <article
      className={classNames("job-card", openFolder && "job-card--openable")}
      aria-label={`video export ${item.output_name}`}
      {...openableCardProps(openFolder)}
    >
      <div className="job-card__header">
        <Icon icon={iconClapperboard} className="job-card__icon" />
        <h4 className="job-card__title">Export video</h4>
        <span className="job-card__state job-card__state--active">{progress}%</span>
      </div>

      <ProgressBar value={progress} label={`Progress for ${item.output_name}`} />

      <div className="job-card__meta">
        <div className="job-card__copy">
          <Tooltip content={item.output_name} whenTruncated>
            <p className="job-card__summary">{item.output_name}</p>
          </Tooltip>
          <p className="job-card__source">{item.project_name}</p>
        </div>
        <Button
          size="xs"
          aria-label={`Cancel export ${item.output_name}`}
          onClick={() => onCancel(item.id)}
        >
          Cancel
        </Button>
      </div>
    </article>
  );
}
