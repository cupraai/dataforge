import type { CSSProperties } from "react";
import type { EditorNotice } from "@/features/videoEditor/lib/editorNotice";
import { seconds } from "@/features/videoEditor/lib/sliderUnits";
import {
  clipEnd,
  type Clip,
  type Project,
  type TimeRange,
} from "@/features/videoEditor/lib/timeline";
import { iconCircleAlert, iconInfo, iconLoader2, iconTriangleAlert } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import type { VideoProjectExportState } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { Icon } from "@/shared/ui/Icon";
import { Tooltip } from "@/shared/ui/Tooltip";

const NOTICE_ICONS = {
  info: iconInfo,
  warning: iconTriangleAlert,
  error: iconCircleAlert,
} as const;

/** What the selection or the marked range covers. */
function measured(clips: readonly Clip[], range: TimeRange | null): string | null {
  if (clips.length > 0) {
    const start = Math.min(...clips.map((clip) => clip.start));
    const length = seconds.format(Math.max(...clips.map(clipEnd)) - start);
    return clips.length > 1 ? `${clips.length} clips, ${length}` : length;
  }
  return range && range.end > range.start
    ? `Range, ${seconds.format(range.end - range.start)}`
    : null;
}

/** What the pointer does now, why something did not work, and the export that is running. */
export function EditorStatusBar({
  hint,
  notice,
  project,
  selected,
  range,
  exporting,
  onStopExport,
  onSettings,
}: {
  hint: string;
  notice: EditorNotice | null;
  project: Project;
  selected: readonly Clip[];
  range: TimeRange | null;
  exporting: VideoProjectExportState | undefined;
  onStopExport: () => void;
  onSettings: () => void;
}) {
  const percent = exporting ? Math.round(exporting.progress * 100) : 0;
  const length = measured(selected, range);
  const format = `${project.width} × ${project.height}, ${Number(project.frame_rate.toFixed(3))} fps`;
  return (
    <footer className="status-bar video-editor__status" aria-label="Status">
      <p
        className={classNames("video-editor__say", notice && `video-editor__say--${notice.tone}`)}
        role={notice?.tone === "error" ? "alert" : "status"}
      >
        {notice && <Icon icon={NOTICE_ICONS[notice.tone]} />}
        <Tooltip content={notice?.text ?? hint} placement="top" whenTruncated>
          <span className="video-editor__say-text">{notice?.text ?? hint}</span>
        </Tooltip>
      </p>
      <span className="status-bar__grow" aria-hidden="true" />
      {exporting && (
        <span className="video-editor__exporting" role="status">
          <Icon icon={iconLoader2} spin className="status-bar__spinner" />
          <strong>Exporting {exporting.output_name}</strong>
          <span className="status-bar__job-count">{percent}%</span>
          <span
            className="status-bar__job-bar"
            aria-hidden="true"
            style={{ "--status-progress": `${percent}%` } as CSSProperties}
          />
          <Button size="xs" variant="text" onClick={onStopExport}>
            Stop
          </Button>
        </span>
      )}
      {length && <span className="video-editor__measured">{length}</span>}
      <Tooltip content="Project settings" placement="top">
        <button
          type="button"
          className="status-bar__svc"
          aria-label={`Project settings: ${format}`}
          onClick={onSettings}
        >
          {format}
        </button>
      </Tooltip>
    </footer>
  );
}
