import { useState } from "react";
import { useFolderPrefetch } from "@/entities/folder/useFolderPrefetch";
import { useOpenFolderInNewTab } from "@/entities/folder/useOpenFolderInNewTab";
import { folderCardLabel } from "@/entities/folder/folderCards";
import { optionalThumbnailUrl } from "@/entities/asset/api/media";
import { useGallerySelectionContext } from "@/features/gallery/GallerySelectionContext";
import { useModelInfo } from "@/entities/asset/model/useModelInfo";
import { modelSummary } from "@/entities/asset/model/modelInfo";
import { modelKindLabel } from "@/entities/asset/model/modelKind";
import { mediaCacheKey } from "@/entities/asset/model/thumbnail";
import { useVideoProjectList } from "@/entities/project/useVideoProjectList";
import { iconClapperboard, iconFolder, iconModel } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatClockDuration, formatCount, formatFileSize } from "@/shared/lib/format";
import type { FolderCoverItem, GalleryItem, Subfolder, VideoProjectSummary } from "@/shared/types";
import { Icon } from "@/shared/ui/Icon";

const SHELF_COVER_THUMB_WIDTH = 96;

function ShelfCoverCell({ entry }: { entry: FolderCoverItem }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="gallery-shelf__cover-cell">
      {!failed && (
        <img
          src={optionalThumbnailUrl(
            entry.path,
            SHELF_COVER_THUMB_WIDTH,
            mediaCacheKey(entry.modified_at, entry.size),
          )}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setFailed(true)}
        />
      )}
    </span>
  );
}

function ShelfFolderItem({
  folder,
  onOpen,
}: {
  folder: Subfolder;
  onOpen: (path: string) => void;
}) {
  const prefetch = useFolderPrefetch();
  const openInNewTab = useOpenFolderInNewTab();

  const fileCount = folder.file_count ?? null;
  const hasCover = fileCount !== null && folder.cover.length > 0;
  const subtitle =
    // The line keeps its height while the folder is still being counted.
    fileCount === null
      ? "\u00a0"
      : fileCount === 0
        ? "No media"
        : `${formatCount(fileCount)} ${fileCount === 1 ? "file" : "files"}`;

  return (
    <button
      type="button"
      className="gallery-shelf__item"
      onClick={() => onOpen(folder.path)}
      {...prefetch(folder.path)}
      {...openInNewTab(folder.path)}
      aria-label={folderCardLabel(folder)}
    >
      <span
        className={classNames(
          "gallery-shelf__mos",
          !hasCover && "gallery-shelf__mos--icon",
          hasCover && folder.cover.length === 1 && "gallery-shelf__mos--one",
        )}
        data-count={hasCover ? folder.cover.length : undefined}
        aria-hidden="true"
      >
        {hasCover ? (
          folder.cover.map((entry) => (
            <ShelfCoverCell
              key={`${entry.path}|${entry.modified_at}|${entry.size}`}
              entry={entry}
            />
          ))
        ) : (
          <Icon icon={iconFolder} className="gallery-shelf__tile-icon" />
        )}
      </span>
      <span className="gallery-shelf__body">
        <b className="gallery-shelf__name">{folder.name}</b>
        <small className="gallery-shelf__sub">
          <Icon icon={iconFolder} className="gallery-shelf__sub-icon" />
          <span>{subtitle}</span>
          {folder.issue_count != null && folder.issue_count > 0 && (
            <span className="gallery-shelf__issue">
              · {formatCount(folder.issue_count)} flagged
            </span>
          )}
        </small>
      </span>
    </button>
  );
}

function ShelfProjectItem({
  project,
  onOpen,
}: {
  project: VideoProjectSummary;
  onOpen: (projectPath: string) => void;
}) {
  const clips = `${project.clip_count} ${project.clip_count === 1 ? "clip" : "clips"}`;

  return (
    <button
      type="button"
      className="gallery-shelf__item"
      onClick={() => onOpen(project.path)}
      aria-label={`Open the video project ${project.name} in the video editor`}
    >
      <span
        className={classNames(
          "gallery-shelf__mos",
          project.thumbnail_path ? "gallery-shelf__mos--one" : "gallery-shelf__mos--icon",
        )}
        aria-hidden="true"
      >
        {project.thumbnail_path ? (
          <img src={optionalThumbnailUrl(project.thumbnail_path, 200)} alt="" loading="lazy" />
        ) : (
          <Icon icon={iconClapperboard} className="gallery-shelf__tile-icon" />
        )}
      </span>
      <span className="gallery-shelf__body">
        <b className="gallery-shelf__name">{project.name}</b>
        <small className="gallery-shelf__sub">
          <Icon icon={iconClapperboard} className="gallery-shelf__sub-icon" />
          <span>
            {formatClockDuration(project.duration)} · {clips}
          </span>
        </small>
      </span>
    </button>
  );
}

function ShelfModelItem({
  model,
  inspected,
  onOpen,
}: {
  model: GalleryItem;
  inspected: boolean;
  onOpen: (path: string) => void;
}) {
  const size = model.file.size ? formatFileSize(model.file.size) : null;
  const header = useModelInfo(model.file);
  const kind = modelKindLabel(model.model.kind);
  // The listing knows the kind; rank and architecture come with the file's header.
  const summary =
    header.status === "ready"
      ? modelSummary(header.info)
      : [kind, size].filter(Boolean).join(" · ");

  return (
    <button
      data-inspected={inspected || undefined}
      type="button"
      className="gallery-shelf__item gallery-shelf__item--model"
      onClick={() => onOpen(model.file.path)}
      aria-label={`Open the model ${model.file.name}`}
    >
      <span className="gallery-shelf__mos gallery-shelf__mos--icon" aria-hidden="true">
        <Icon icon={iconModel} className="gallery-shelf__tile-icon" />
      </span>
      <span className="gallery-shelf__body">
        <b className="gallery-shelf__name">{model.file.name}</b>
        <small className="gallery-shelf__sub">
          <Icon icon={iconModel} className="gallery-shelf__sub-icon" />
          <span>{summary}</span>
        </small>
      </span>
    </button>
  );
}

interface GalleryShelfProps {
  folderPath?: string;
  revision?: number;
  subfolders: Subfolder[];
  models: GalleryItem[];
  filteredModels: GalleryItem[];
  searchQuery: string;
  onOpenFolder: (path: string) => void;
  onOpenVideoProject?: (projectPath: string) => void;
  onOpenModel: (path: string) => void;
}

/** One horizontal row holding subfolders, video projects, and model files above the gallery. */
export function GalleryShelf({
  folderPath,
  revision,
  subfolders,
  models,
  filteredModels,
  searchQuery,
  onOpenFolder,
  onOpenVideoProject,
  onOpenModel,
}: GalleryShelfProps) {
  const { inspectedPath } = useGallerySelectionContext();
  const { data: projects = [] } = useVideoProjectList(
    folderPath,
    Boolean(folderPath && onOpenVideoProject),
    revision,
  );
  const needle = searchQuery.trim().toLowerCase();
  const filteredProjects = needle
    ? projects.filter((project) => project.name.toLowerCase().includes(needle))
    : projects;

  const hasSubfolders = subfolders.length > 0;
  const hasProjects = Boolean(onOpenVideoProject) && projects.length > 0;
  const hasModels = models.length > 0;
  if (!hasSubfolders && !hasProjects && !hasModels) return null;

  const visibleCount = subfolders.length + filteredProjects.length + filteredModels.length;

  return (
    <div className={classNames("gallery-shelf", visibleCount === 0 && "gallery-shelf--empty")}>
      {hasSubfolders && (
        <section className="gallery-shelf__group" aria-label="Subfolders">
          {subfolders.map((subfolder) => (
            <ShelfFolderItem key={subfolder.path} folder={subfolder} onOpen={onOpenFolder} />
          ))}
        </section>
      )}

      {hasProjects && onOpenVideoProject && (
        <section className="gallery-shelf__group" aria-label="Video projects">
          {filteredProjects.map((project) => (
            <ShelfProjectItem key={project.path} project={project} onOpen={onOpenVideoProject} />
          ))}
        </section>
      )}

      {hasModels && (
        <section className="gallery-shelf__group" aria-label="Models">
          {filteredModels.map((model) => (
            <ShelfModelItem
              key={model.file.path}
              model={model}
              inspected={inspectedPath === model.file.path}
              onOpen={onOpenModel}
            />
          ))}
        </section>
      )}
    </div>
  );
}
