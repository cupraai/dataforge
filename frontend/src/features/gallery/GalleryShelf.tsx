import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useFolderPrefetch } from "@/entities/folder/useFolderPrefetch";
import { useOpenFolderInNewTab } from "@/entities/folder/useOpenFolderInNewTab";
import { folderCardLabel } from "@/entities/folder/folderCards";
import { optionalThumbnailUrl } from "@/entities/asset/api/media";
import { useInspectedPath } from "@/entities/navigation/viewerStore";
import { useModelInfo } from "@/entities/asset/model/useModelInfo";
import { modelSummary } from "@/entities/asset/model/modelInfo";
import { modelKindLabel } from "@/entities/asset/model/modelKind";
import { mediaCacheKey } from "@/entities/asset/model/thumbnail";
import { studioProjectDetail, type ProjectSummary } from "@/entities/project/projectSummary";
import { useStudioProjectList } from "@/entities/project/useStudioProjectList";
import { useVideoProjectList } from "@/entities/project/useVideoProjectList";
import {
  iconBookImage,
  iconChevronLeft,
  iconChevronRight,
  iconClapperboard,
  iconFolder,
  iconModel,
  type AppIcon,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatClockDuration, formatCount, formatFileSize } from "@/shared/lib/format";
import type { FolderCoverItem, GalleryItem, Subfolder } from "@/shared/types";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";

const SHELF_COVER_THUMB_WIDTH = 96;
/** Subpixel tolerance so DPR rounding never flickers the edge fades or buttons. */
const SCROLL_EPSILON_PX = 1;
const MIN_SCROLL_STEP_PX = 160;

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

interface ShelfProjectItemProps {
  project: ProjectSummary;
  icon: AppIcon;
  /** Completes "Open ...". */
  what: string;
  detail: string;
  onOpen: (projectPath: string) => void;
}

function ShelfProjectItem({ project, icon, what, detail, onOpen }: ShelfProjectItemProps) {
  return (
    <button
      type="button"
      className="gallery-shelf__item"
      onClick={() => onOpen(project.path)}
      aria-label={`Open ${what}`}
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
          <Icon icon={icon} className="gallery-shelf__tile-icon" />
        )}
      </span>
      <span className="gallery-shelf__body">
        <b className="gallery-shelf__name">{project.name}</b>
        <small className="gallery-shelf__sub">
          <Icon icon={icon} className="gallery-shelf__sub-icon" />
          <span>{detail}</span>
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
  onOpenStudioProject?: (projectPath: string) => void;
  onOpenModel: (path: string) => void;
}

/** One horizontal row above the gallery: subfolders, Studio and video projects, and models. */
export function GalleryShelf({
  folderPath,
  revision,
  subfolders,
  models,
  filteredModels,
  searchQuery,
  onOpenFolder,
  onOpenVideoProject,
  onOpenStudioProject,
  onOpenModel,
}: GalleryShelfProps) {
  const inspectedPath = useInspectedPath();
  const { data: videoProjects = [] } = useVideoProjectList(
    folderPath,
    Boolean(onOpenVideoProject),
    revision,
  );
  const { data: stories = [] } = useStudioProjectList(
    folderPath,
    Boolean(onOpenStudioProject),
    revision,
  );
  const needle = searchQuery.trim().toLowerCase();
  const matches = ({ name }: ProjectSummary) => name.toLowerCase().includes(needle);
  const shownVideoProjects = videoProjects.filter(matches);
  const shownStories = stories.filter(matches);

  const hasSubfolders = subfolders.length > 0;
  const hasModels = models.length > 0;
  const hasItems = hasSubfolders || stories.length > 0 || videoProjects.length > 0 || hasModels;

  const visibleCount =
    subfolders.length + shownStories.length + shownVideoProjects.length + filteredModels.length;

  const scrollerRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState({ left: false, right: false });

  const updateOverflow = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const maxScroll = scroller.scrollWidth - scroller.clientWidth;
    const left = maxScroll > SCROLL_EPSILON_PX && scroller.scrollLeft > SCROLL_EPSILON_PX;
    const right =
      maxScroll > SCROLL_EPSILON_PX && scroller.scrollLeft < maxScroll - SCROLL_EPSILON_PX;
    setOverflow((current) =>
      current.left === left && current.right === right ? current : { left, right },
    );
  }, []);

  useLayoutEffect(() => {
    if (!hasItems) return;
    const scroller = scrollerRef.current;
    if (!scroller) return;
    updateOverflow();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateOverflow);
    observer.observe(scroller);
    if (trackRef.current) observer.observe(trackRef.current);
    return () => observer.disconnect();
  }, [hasItems, updateOverflow]);

  useLayoutEffect(() => {
    if (!hasItems) return;
    updateOverflow();
  }, [
    hasItems,
    updateOverflow,
    visibleCount,
    subfolders,
    shownStories.length,
    shownVideoProjects.length,
    filteredModels,
  ]);

  if (!hasItems) return null;

  const scrollByDirection = (direction: -1 | 1) => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const step = Math.max(MIN_SCROLL_STEP_PX, Math.round(scroller.clientWidth * 0.75));
    const delta = direction * step;
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    if (typeof scroller.scrollBy === "function") {
      scroller.scrollBy({ left: delta, behavior: reducedMotion ? "auto" : "smooth" });
    } else {
      scroller.scrollLeft += delta;
    }
  };

  const fadeClass =
    overflow.left && overflow.right
      ? "gallery-shelf__scroller--fade-both"
      : overflow.left
        ? "gallery-shelf__scroller--fade-left"
        : overflow.right
          ? "gallery-shelf__scroller--fade-right"
          : undefined;

  return (
    <div className={classNames("gallery-shelf", visibleCount === 0 && "gallery-shelf--empty")}>
      {overflow.left && (
        <IconButton
          icon={iconChevronLeft}
          label="Scroll shelf left"
          tooltip={false}
          size="md"
          shape="round"
          className="gallery-shelf__nav gallery-shelf__nav--prev"
          onClick={() => scrollByDirection(-1)}
        />
      )}

      <div
        ref={scrollerRef}
        className={classNames("gallery-shelf__scroller", fadeClass)}
        onScroll={updateOverflow}
      >
        <div ref={trackRef} className="gallery-shelf__track">
          {hasSubfolders && (
            <section className="gallery-shelf__group" aria-label="Subfolders">
              {subfolders.map((subfolder) => (
                <ShelfFolderItem key={subfolder.path} folder={subfolder} onOpen={onOpenFolder} />
              ))}
            </section>
          )}

          {stories.length > 0 && onOpenStudioProject && (
            <section className="gallery-shelf__group" aria-label="Studio projects">
              {shownStories.map((project) => (
                <ShelfProjectItem
                  key={project.path}
                  project={project}
                  icon={iconBookImage}
                  what={`the story ${project.name} in Studio`}
                  detail={studioProjectDetail(project)}
                  onOpen={onOpenStudioProject}
                />
              ))}
            </section>
          )}

          {videoProjects.length > 0 && onOpenVideoProject && (
            <section className="gallery-shelf__group" aria-label="Video projects">
              {shownVideoProjects.map((project) => (
                <ShelfProjectItem
                  key={project.path}
                  project={project}
                  icon={iconClapperboard}
                  what={`the video project ${project.name} in the video editor`}
                  detail={`${formatClockDuration(project.duration)} · ${project.clip_count} ${project.clip_count === 1 ? "clip" : "clips"}`}
                  onOpen={onOpenVideoProject}
                />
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
      </div>

      {overflow.right && (
        <IconButton
          icon={iconChevronRight}
          label="Scroll shelf right"
          tooltip={false}
          size="md"
          shape="round"
          className="gallery-shelf__nav gallery-shelf__nav--next"
          onClick={() => scrollByDirection(1)}
        />
      )}
    </div>
  );
}
