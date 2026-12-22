import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useFolderPrefetch } from "@/features/folder/hooks/useFolderPrefetch";
import { useOpenFolderInNewTab } from "@/features/folder/hooks/useOpenFolderInNewTab";
import { folderCardLabel } from "@/features/folder/lib/folderCards";
import { folderReviewCountsQueryOptions } from "@/features/folder/lib/folderQuery";
import { optionalThumbnailUrl } from "@/features/gallery/api/media";
import { useGallerySelectionContext } from "@/features/gallery/context/GallerySelectionContext";
import { modelKindStyle } from "@/features/gallery/lib/modelKind";
import { mediaCacheKey } from "@/features/gallery/lib/thumbnail";
import { useVideoProjectList } from "@/features/videoEditor/hooks/useVideoProjectList";
import { formatTimecode } from "@/features/videoEditor/lib/timeline";
import {
  iconBadgeCheck,
  iconClapperboard,
  iconCopyCheck,
  iconFolder,
  iconSquareExclamationPoint,
  iconTriangleAlert,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatCount, formatFileSize, formatModifiedAt } from "@/shared/lib/format";
import type { FolderCoverItem, GalleryItem, Subfolder, VideoProjectSummary } from "@/shared/types";
import { Icon } from "@/shared/ui/Icon";
import { Tooltip } from "@/shared/ui/Tooltip";

const SHELF_COVER_THUMB_WIDTH = 96;

function countLabel(count: number, singular: string, plural: string): string {
  if (count === 0) return `No ${plural}`;
  return `${formatCount(count)} ${count === 1 ? singular : plural}`;
}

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
  const {
    data: counts,
    isError: failed,
    refetch,
  } = useQuery({ ...folderReviewCountsQueryOptions(folder.path), enabled: false });
  const loadCounts = () => void refetch({ cancelRefetch: false });

  const fileCount = folder.file_count ?? null;
  const captionedCount = folder.captioned_count ?? null;
  const hasCover = fileCount !== null && folder.cover.length > 0;
  const subtitle =
    fileCount === null
      ? "…"
      : fileCount === 0
        ? "Empty"
        : `${formatCount(fileCount)} ${fileCount === 1 ? "file" : "files"}`;

  const tooltip = (
    <span className="folder-card__tip">
      <span className="folder-card__tip-name">{folder.name}</span>
      {fileCount !== null && captionedCount !== null && (
        <span>
          {formatCount(captionedCount)} / {formatCount(fileCount)} captioned
        </span>
      )}
      {counts ? (
        <div className="folder-card__tip-counts">
          <span>
            <Icon icon={iconTriangleAlert} />{" "}
            {countLabel(counts.issue_count, "caption issue", "caption issues")}
          </span>
          <span>
            <Icon icon={iconBadgeCheck} />{" "}
            {countLabel(counts.quality_count, "quality finding", "quality findings")}
          </span>
          <span>
            <Icon icon={iconCopyCheck} />{" "}
            {countLabel(counts.duplicate_group_count, "duplicate group", "duplicate groups")}
          </span>
          <span>
            <Icon icon={iconSquareExclamationPoint} />{" "}
            {countLabel(counts.candidate_count, "staged candidate", "staged candidates")}
          </span>
        </div>
      ) : (
        <span>{failed ? "Counts unavailable" : "Counting..."}</span>
      )}
    </span>
  );

  return (
    <Tooltip content={tooltip}>
      <button
        type="button"
        className="gallery-shelf__item"
        onClick={() => onOpen(folder.path)}
        {...prefetch(folder.path)}
        {...openInNewTab(folder.path)}
        onMouseEnter={loadCounts}
        onFocus={loadCounts}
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
    </Tooltip>
  );
}

function ShelfProjectItem({
  project,
  onOpen,
}: {
  project: VideoProjectSummary;
  onOpen: (projectPath: string) => void;
}) {
  const edited = new Date(project.updated_at);
  const hasEdited = !Number.isNaN(edited.getTime());
  const clips = `${project.clip_count} ${project.clip_count === 1 ? "clip" : "clips"}`;

  const tooltip = (
    <span className="video-project-card__tip">
      <span className="video-project-card__tip-name">{project.name}</span>
      {hasEdited && <span>Edited {edited.toLocaleString()}</span>}
    </span>
  );

  return (
    <Tooltip content={tooltip}>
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
              {formatTimecode(project.duration)} · {clips}
            </span>
          </small>
        </span>
      </button>
    </Tooltip>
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
  const size = model.size ? formatFileSize(model.size) : null;
  const modified = model.modified_at ? formatModifiedAt(model.modified_at) : null;
  const kind = modelKindStyle(model.model_kind);
  const tone = `model-tone--${kind.tone}`;
  const meta = [size, modified].filter(Boolean).join(" · ");

  const tooltip = (
    <span className={classNames("model-card__tip", tone)}>
      <span className="model-card__tip-kind">{kind.label}</span>
      <span className="model-card__tip-name">{model.name}</span>
      {meta && <span>{meta}</span>}
    </span>
  );

  return (
    <Tooltip content={tooltip}>
      <button
        data-inspected={inspected || undefined}
        type="button"
        className={classNames("gallery-shelf__item gallery-shelf__item--model", tone)}
        onClick={() => onOpen(model.path)}
        aria-label={`Open the model ${model.name}`}
      >
        <span className="gallery-shelf__mos gallery-shelf__mos--icon" aria-hidden="true">
          <Icon icon={kind.icon} className="gallery-shelf__tile-icon" />
        </span>
        <span className="gallery-shelf__body">
          <b className="gallery-shelf__name">{model.name}</b>
          <small className="gallery-shelf__sub">
            <Icon icon={kind.icon} className="gallery-shelf__sub-icon" />
            <span>{[kind.label, size].filter(Boolean).join(" · ")}</span>
          </small>
        </span>
      </button>
    </Tooltip>
  );
}

interface GalleryShelfProps {
  folderPath?: string;
  fingerprint?: string;
  subfolders: Subfolder[];
  filteredSubfolders: Subfolder[];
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
  fingerprint,
  subfolders,
  filteredSubfolders,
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
    fingerprint,
  );
  const needle = searchQuery.trim().toLowerCase();
  const filteredProjects = needle
    ? projects.filter((project) => project.name.toLowerCase().includes(needle))
    : projects;

  const hasSubfolders = subfolders.length > 0;
  const hasProjects = Boolean(onOpenVideoProject) && projects.length > 0;
  const hasModels = models.length > 0;
  if (!hasSubfolders && !hasProjects && !hasModels) return null;

  const visibleCount = filteredSubfolders.length + filteredProjects.length + filteredModels.length;

  return (
    <div className={classNames("gallery-shelf", visibleCount === 0 && "gallery-shelf--empty")}>
      {hasSubfolders && (
        <section className="gallery-shelf__group" aria-label="Subfolders">
          {filteredSubfolders.map((subfolder) => (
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
              key={model.path}
              model={model}
              inspected={inspectedPath === model.path}
              onOpen={onOpenModel}
            />
          ))}
        </section>
      )}
    </div>
  );
}
