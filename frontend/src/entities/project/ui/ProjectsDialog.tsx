import type { UseQueryResult } from "@tanstack/react-query";
import { optionalThumbnailUrl } from "@/entities/asset/api/media";
import type { ProjectSummary } from "@/entities/project/projectSummary";
import { formatApiError } from "@/shared/api/http";
import { iconTriangleAlert, type AppIcon } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { folderLeafName, parentFolderPath } from "@/shared/lib/folderPath";
import { formatRelativeTime } from "@/shared/lib/format";
import { Dialog } from "@/shared/ui/Dialog";
import { EmptyState } from "@/shared/ui/EmptyState";
import { Icon } from "@/shared/ui/Icon";
import { Tooltip } from "@/shared/ui/Tooltip";

interface ProjectsDialogProps<Summary extends ProjectSummary> {
  query: Pick<UseQueryResult<Summary[]>, "data" | "error" | "isPending" | "isError">;
  icon: AppIcon;
  /** What a project holds, after its folder. */
  detail: (project: Summary) => string;
  currentPath: string | null;
  onOpen: (path: string) => void;
  onClose: () => void;
}

/** Every project of one kind the app knows, in any folder, by its picture. */
export function ProjectsDialog<Summary extends ProjectSummary>({
  query,
  icon,
  detail,
  currentPath,
  onOpen,
  onClose,
}: ProjectsDialogProps<Summary>) {
  return (
    <Dialog
      title="Open a project"
      description="Projects save themselves. This one is saved before another opens."
      panelClassName="projects-dialog"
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
        <EmptyState size="sm" icon={icon} title="No saved projects yet" />
      )}
      <ul className="projects-dialog__list" data-scroll-lock-allow>
        {(query.data ?? []).map((project) => {
          const open = project.path === currentPath;
          const folder = parentFolderPath(project.path);
          return (
            <li key={project.path}>
              <button
                type="button"
                className={classNames(
                  "projects-dialog__project",
                  open && "projects-dialog__project--open",
                )}
                aria-label={`Open ${project.name}`}
                disabled={open}
                onClick={() => onOpen(project.path)}
              >
                <span className="projects-dialog__picture" aria-hidden="true">
                  {project.thumbnail_path ? (
                    <img src={optionalThumbnailUrl(project.thumbnail_path, 200)} alt="" />
                  ) : (
                    <Icon icon={icon} />
                  )}
                </span>
                <span className="projects-dialog__text">
                  <span className="projects-dialog__name">{project.name}</span>
                  <Tooltip content={folder}>
                    <span className="projects-dialog__meta">
                      {folderLeafName(folder)}, {detail(project)}
                    </span>
                  </Tooltip>
                </span>
                <span className="projects-dialog__when">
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
