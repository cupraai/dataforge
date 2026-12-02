import { ProgressBar } from "@/shared/ui/ProgressBar";
import { IconButton } from "@/shared/ui/IconButton";
import { iconBan, iconClapperboard, iconLoader2 } from "@/shared/icons";
import type { VideoProjectExportState } from "@/shared/types";
import { classNames } from "@/shared/lib/classNames";
import { openableCardProps } from "@/features/jobs/lib/cardClick";
import { Badge } from "@/shared/ui/Badge";
import { Icon } from "@/shared/ui/Icon";
import { Tooltip } from "@/shared/ui/Tooltip";

interface VideoExportCardProps {
  item: VideoProjectExportState;
  isCurrentFolder?: boolean;
  onOpenFolder?: (folderPath: string) => void;
  onCancel: (exportId: string) => void;
}

/** A video export while it renders; its outcome is announced by a notification. */
export function VideoExportCard({
  item,
  isCurrentFolder = false,
  onOpenFolder,
  onCancel,
}: VideoExportCardProps) {
  const progress = Math.round(item.progress * 100);
  const openFolder = onOpenFolder ? () => onOpenFolder(item.folder) : undefined;

  return (
    /* oxlint-disable-next-line
       jsx-a11y/no-noninteractive-element-interactions,
       jsx-a11y/no-noninteractive-tabindex
       -- the card is the control; a button role would nest its own buttons */
    <article
      className={classNames(
        "job-card job-card--external job-card--active",
        isCurrentFolder && "job-card--current",
        openFolder && "job-card--openable",
      )}
      aria-label={`video export ${item.output_name}`}
      {...openableCardProps(openFolder)}
    >
      <div className="job-card__header">
        <div className="job-card__folder job-card__folder--static">
          <Icon icon={iconClapperboard} className="job-card__folder-icon" />
          <Tooltip content={item.output_name} whenTruncated>
            <span className="job-card__folder-name">{item.output_name}</span>
          </Tooltip>
        </div>

        <div className="job-card__header-actions">
          <Badge tone="accent" icon={iconLoader2} spin>
            Exporting
          </Badge>

          <IconButton
            icon={iconBan}
            label={`Cancel export ${item.output_name}`}
            tooltip="Cancel export"
            onClick={() => onCancel(item.id)}
            size="xs"
            tone="warning"
          />
        </div>
      </div>

      <div className="job-card__source">{item.project_name}</div>

      <div className="job-card__meta">
        <span className="job-card__meta-count">{progress}%</span>
      </div>

      <ProgressBar
        className="job-card__progress"
        value={progress}
        label={`Progress for ${item.output_name}`}
      />
    </article>
  );
}
