import { folderLeafName, parentFolderPath } from "@/features/folder/lib/folderPath";
import { optionalThumbnailUrl } from "@/features/gallery/api/media";
import { useAllVideoProjects } from "@/features/videoEditor/hooks/useVideoProjectList";
import { formatTimecode } from "@/features/videoEditor/lib/timeline";
import { formatApiError } from "@/shared/api/http";
import { iconClapperboard, iconTriangleAlert } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatRelativeTime } from "@/shared/lib/format";
import { Dialog } from "@/shared/ui/Dialog";
import { EmptyState } from "@/shared/ui/EmptyState";
import { Icon } from "@/shared/ui/Icon";
import { Tooltip } from "@/shared/ui/Tooltip";

/** Every project the app knows, in any folder, by its picture. */
export function ProjectsDialog({
  currentPath,
  onOpen,
  onClose,
}: {
  currentPath: string | null;
  onOpen: (path: string) => void;
  onClose: () => void;
}) {
  const query = useAllVideoProjects();
  return (
    <Dialog
      title="Open a project"
      description="Projects save themselves. This one is saved before another opens."
      panelClassName="video-projects-dialog"
      onClose={onClose}
    >
      {query.isPending && <p className="field__hint">Loading projects...</p>}
      {query.isError && (
        <EmptyState
          size="sm"
          variant="error"
          role="alert"
          icon={iconTriangleAlert}
          title="Projects could not be listed"
          description={formatApiError(query.error)}
        />
      )}
      {query.data?.length === 0 && (
        <EmptyState size="sm" icon={iconClapperboard} title="No saved projects yet" />
      )}
      <ul className="video-projects-dialog__list" data-scroll-lock-allow>
        {(query.data ?? []).map((project) => {
          const open = project.path === currentPath;
          const folder = parentFolderPath(project.path);
          return (
            <li key={project.path}>
              <button
                type="button"
                className={classNames(
                  "video-projects-dialog__project",
                  open && "video-projects-dialog__project--open",
                )}
                aria-label={`Open ${project.name}`}
                disabled={open}
                onClick={() => onOpen(project.path)}
              >
                <span className="video-projects-dialog__picture" aria-hidden="true">
                  {project.thumbnail_path ? (
                    <img src={optionalThumbnailUrl(project.thumbnail_path, 200)} alt="" />
                  ) : (
                    <Icon icon={iconClapperboard} />
                  )}
                </span>
                <span className="video-projects-dialog__text">
                  <span className="video-projects-dialog__name">{project.name}</span>
                  <Tooltip content={folder}>
                    <span className="video-projects-dialog__meta">
                      {folderLeafName(folder)},{" "}
                      {formatTimecode(project.duration, project.frame_rate)}, {project.clip_count}{" "}
                      {project.clip_count === 1 ? "clip" : "clips"}
                    </span>
                  </Tooltip>
                </span>
                <span className="video-projects-dialog__when">
                  {open ? "Open now" : formatRelativeTime(project.updated_at)}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}
