import type { ReactNode } from "react";
import { editorMediaKind } from "@/entities/project/mediaKinds";
import type { MediaProblem } from "@/workspaces/timeline/lib/previewEngine";
import type { Project } from "@/workspaces/timeline/lib/timeline";
import { iconCircleAlert, iconCircleCheck } from "@/shared/icons";
import { MEDIA_PROBLEM_EXPLANATIONS } from "@/shared/lib/mediaProblems";
import type { GalleryItem, VideoProjectSource, VideoProjectSourceStatus } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { Dialog } from "@/shared/ui/Dialog";
import { EmptyState } from "@/shared/ui/EmptyState";
import { Icon } from "@/shared/ui/Icon";
import { Select } from "@/shared/ui/Select";
import { Tooltip } from "@/shared/ui/Tooltip";

interface FilesDialogProps {
  project: Project;
  /** Files on the timeline that are gone or changed. */
  statuses: readonly VideoProjectSourceStatus[];
  /** Files on the timeline the preview cannot play. */
  problems: readonly MediaProblem[];
  /** The folder's files, to choose a replacement from. */
  items: readonly GalleryItem[];
  busy: boolean;
  /** Sources whose H.264 copy is being made. */
  converting: ReadonlySet<string>;
  onRelink: (sourceId: string, path: string) => void;
  onRetry: (sourceId: string) => void;
  onConvert: (sourceId: string) => void;
  onClose: () => void;
}

/** Missing, changed and unplayable files in one list, each with what can be done about it. */
export function FilesDialog({
  project,
  statuses,
  problems,
  items,
  busy,
  converting,
  onRelink,
  onRetry,
  onConvert,
  onClose,
}: FilesDialogProps) {
  const sourceOf = (id: string) => project.sources.find((source) => source.id === id);
  const replacements = (source: VideoProjectSource) => {
    const candidates = items.filter((item) => editorMediaKind(item.file.name) === source.kind);
    return (
      <Select
        size="sm"
        aria-label={`Replacement for ${source.name}`}
        value=""
        disabled={busy || candidates.length === 0}
        onChange={(event) => onRelink(source.id, event.target.value)}
      >
        <option value="">
          {candidates.length > 0 ? "Replace with..." : `No ${source.kind} files here`}
        </option>
        {candidates.map((item) => (
          <option key={item.file.path} value={item.file.path}>
            {item.file.name}
          </option>
        ))}
      </Select>
    );
  };
  const hasMissing = statuses.some((status) => status.state === "missing");
  const hasChanged = statuses.some((status) => status.state === "changed");
  const footnote =
    hasMissing && hasChanged
      ? "Export waits until each file is settled."
      : hasMissing
        ? "Export waits until each file is found."
        : hasChanged
          ? "Export waits until each change is accepted or replaced."
          : null;
  return (
    <Dialog
      title="Files"
      panelClassName="video-files-dialog"
      onClose={onClose}
      footer={
        <>
          {footnote && <span className="dialog__footnote">{footnote}</span>}
          <Button variant={statuses.length > 0 ? "secondary" : "primary"} onClick={onClose}>
            Close
          </Button>
        </>
      }
    >
      {statuses.length + problems.length === 0 ? (
        <EmptyState
          size="sm"
          variant="success"
          icon={iconCircleCheck}
          title="Every file is in place"
        />
      ) : (
        <ul className="video-files-dialog__list" data-scroll-lock-allow>
          {statuses.map((status) => {
            const source = sourceOf(status.source_id);
            if (!source) return null;
            const changed = status.state === "changed";
            return (
              <FileRow
                key={source.id}
                name={source.name}
                text={changed ? "Changed since it was added." : "Not in this folder any more."}
              >
                {changed && (
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() => onRelink(source.id, status.path)}
                  >
                    Use it as it is now
                  </Button>
                )}
                {replacements(source)}
              </FileRow>
            );
          })}
          {problems.map((problem) => {
            const source = sourceOf(problem.sourceId);
            if (!source) return null;
            const copying = converting.has(source.id);
            return (
              <FileRow
                key={source.id}
                name={source.name}
                text={`${MEDIA_PROBLEM_EXPLANATIONS[problem.kind]} The export reads it itself.`}
              >
                <Button size="sm" disabled={copying} onClick={() => onRetry(source.id)}>
                  Try again
                </Button>
                {source.kind === "video" && problem.kind !== "network" && (
                  <Tooltip content="Writes an H.264 copy beside the file and uses it here">
                    <Button
                      size="sm"
                      busy={copying}
                      busyLabel="Making a copy..."
                      onClick={() => onConvert(source.id)}
                    >
                      Make an H.264 copy
                    </Button>
                  </Tooltip>
                )}
              </FileRow>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}

function FileRow({ name, text, children }: { name: string; text: string; children: ReactNode }) {
  return (
    <li className="video-files-dialog__file">
      <Icon icon={iconCircleAlert} className="video-files-dialog__icon" />
      <div className="video-files-dialog__text">
        <strong>{name}</strong>
        <span>{text}</span>
      </div>
      <div className="video-files-dialog__actions">{children}</div>
    </li>
  );
}
