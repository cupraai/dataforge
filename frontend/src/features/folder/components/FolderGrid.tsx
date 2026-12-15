import { Button } from "@/shared/ui/Button";
import { useId, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useClampedGridMotion } from "@/features/folder/hooks/useClampedGridMotion";
import { useFolderPrefetch } from "@/features/folder/hooks/useFolderPrefetch";
import { useOpenFolderInNewTab } from "@/features/folder/hooks/useOpenFolderInNewTab";
import { clampFolders, folderCardLabel } from "@/features/folder/lib/folderCards";
import { readFolderExpanded, writeFolderExpanded } from "@/features/folder/lib/folderExpansion";
import { folderReviewCountsQueryOptions } from "@/features/folder/lib/folderQuery";
import {
  iconBadgeCheck,
  iconChevronDown,
  iconChevronUp,
  iconCopyCheck,
  iconFolder,
  iconFolderOpen,
  iconFolderTree,
  iconImage,
  iconSquareExclamationPoint,
  iconTriangleAlert,
} from "@/shared/icons";
import { optionalThumbnailUrl } from "@/features/gallery/api/media";
import { mediaCacheKey } from "@/features/gallery/lib/thumbnail";
import { formatCount } from "@/shared/lib/format";
import type { FolderCoverItem, Subfolder } from "@/shared/types";
import { Icon } from "@/shared/ui/Icon";
import { SectionHeader } from "@/shared/ui/SectionHeader";
import { Tooltip } from "@/shared/ui/Tooltip";

/** A mosaic cell is half the 4rem tile; this is twice that, for high-density screens. */
export const FOLDER_COVER_THUMB_WIDTH = 96;

function FolderCoverCell({ entry }: { entry: FolderCoverItem }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="folder-card__cover-cell">
      {!failed && (
        <img
          src={optionalThumbnailUrl(
            entry.path,
            FOLDER_COVER_THUMB_WIDTH,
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

/** The folder's oldest media once its stats arrive; until then, or without any, the icon. */
function FolderCardTile({ folder }: { folder: Subfolder }) {
  if (folder.file_count === null || folder.cover.length === 0) {
    return (
      <span className="folder-card__tile" aria-hidden="true">
        <Icon icon={iconFolder} className="folder-card__icon folder-card__icon--closed" />
        <Icon icon={iconFolderOpen} className="folder-card__icon folder-card__icon--open" />
      </span>
    );
  }
  return (
    <span
      className="folder-card__tile folder-card__tile--mosaic"
      data-count={folder.cover.length}
      aria-hidden="true"
    >
      {folder.cover.map((entry) => (
        // Keyed by version too, so a replaced file gets another try at its thumbnail.
        <FolderCoverCell key={`${entry.path}|${entry.modified_at}|${entry.size}`} entry={entry} />
      ))}
    </span>
  );
}

function FolderCardStats({ folder }: { folder: Subfolder }) {
  const { file_count: fileCount, captioned_count: captionedCount } = folder;

  if (fileCount === null || captionedCount === null) {
    return (
      <span className="folder-card__stat folder-card__stat--pending" aria-hidden="true">
        <Icon icon={iconImage} className="folder-card__stat-icon" />
        <span className="folder-card__stat-placeholder" />
      </span>
    );
  }

  const allCaptioned = captionedCount === fileCount;
  return (
    <span
      className={`folder-card__stat folder-card__stat--${allCaptioned ? "success" : "warning"}`}
    >
      <Icon icon={iconImage} className="folder-card__stat-icon" />
      <strong>{captionedCount}</strong> / {fileCount} captioned
    </span>
  );
}

function FolderCardFindings({ folder }: { folder: Subfolder }) {
  const { issue_count: issues } = folder;
  if (!issues) return null;

  return (
    <span className="folder-card__findings" aria-hidden="true">
      <span className="folder-card__finding folder-card__finding--issue">
        <Icon icon={iconTriangleAlert} className="folder-card__finding-icon" />
        {formatCount(issues)}
      </span>
    </span>
  );
}

function FolderCardCoverage({ folder }: { folder: Subfolder }) {
  const { file_count: fileCount, captioned_count: captionedCount } = folder;
  if (!fileCount || typeof captionedCount !== "number") return null;

  const tone = captionedCount === fileCount ? "success" : "warning";
  return (
    <span className={`folder-card__coverage folder-card__coverage--${tone}`} aria-hidden="true">
      <span
        className="folder-card__coverage-fill"
        style={{ width: `${(captionedCount / fileCount) * 100}%` }}
      />
    </span>
  );
}

function countLabel(count: number, singular: string, plural: string): string {
  if (count === 0) return `No ${plural}`;
  return `${formatCount(count)} ${count === 1 ? singular : plural}`;
}

function FolderCard({ folder, onOpen }: { folder: Subfolder; onOpen: (path: string) => void }) {
  const prefetch = useFolderPrefetch();
  const openInNewTab = useOpenFolderInNewTab();
  // Read on every hover, so a job that ran meanwhile shows.
  const {
    data: counts,
    isError: failed,
    refetch,
  } = useQuery({ ...folderReviewCountsQueryOptions(folder.path), enabled: false });
  const loadCounts = () => void refetch({ cancelRefetch: false });

  const tooltip = (
    <span className="folder-card__tip">
      <span className="folder-card__tip-name">{folder.name}</span>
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
        className="folder-card"
        onClick={() => onOpen(folder.path)}
        {...prefetch(folder.path)}
        {...openInNewTab(folder.path)}
        onMouseEnter={loadCounts}
        onFocus={loadCounts}
        aria-label={folderCardLabel(folder)}
      >
        <FolderCardTile folder={folder} />
        <span className="folder-card__body">
          <span className="folder-card__head">
            <span className="folder-card__name">{folder.name}</span>
            <FolderCardFindings folder={folder} />
          </span>
          {folder.file_count !== 0 && <FolderCardStats folder={folder} />}
        </span>
        <FolderCardCoverage folder={folder} />
      </button>
    </Tooltip>
  );
}

interface FolderGridProps {
  folders: Subfolder[];
  /** Which folder these are the children of, so the expansion is remembered against it. */
  folderPath?: string;
  totalCount?: number;
  onOpen: (path: string) => void;
}

export function FolderGrid({ folders, folderPath, totalCount, onOpen }: FolderGridProps) {
  // Seeded per mount, and navigation remounts, so the stored choice matches the folder.
  const [expanded, setExpanded] = useState(() => readFolderExpanded(folderPath));
  const gridId = useId();
  const gridRef = useRef<HTMLDivElement>(null);
  const clamp = useMemo(() => clampFolders(folders), [folders]);
  const motion = useClampedGridMotion(gridRef, ".folder-card", clamp.visible.length);
  const shown = expanded || motion.closing ? folders : clamp.visible;

  const toggleExpanded = () => {
    const next = !expanded;
    motion.begin(next ? "open" : "close");
    setExpanded(next);
    writeFolderExpanded(folderPath, next);
  };

  return (
    <section className="folder-section" aria-label="Subfolders">
      <SectionHeader
        section="folder"
        icon={iconFolderTree}
        title="Folders"
        count={folders.length}
        total={totalCount}
      />
      {folders.length > 0 && (
        <div ref={gridRef} className="folder-grid" id={gridId}>
          {shown.map((folder) => (
            <FolderCard key={folder.path} folder={folder} onOpen={onOpen} />
          ))}
        </div>
      )}
      {clamp.hidden > 0 && (
        <div className="folder-more">
          <Button
            icon={expanded ? iconChevronUp : iconChevronDown}
            aria-expanded={expanded}
            aria-controls={gridId}
            onClick={toggleExpanded}
            size="xs"
          >
            {expanded ? "Show fewer folders" : `Show ${clamp.hidden} more folders`}
            {!expanded && clamp.hiddenFlagged > 0 && (
              <span className="folder-more__findings">
                <Icon icon={iconTriangleAlert} className="folder-more__findings-icon" />
                {clamp.hiddenFlagged} need review
              </span>
            )}
          </Button>
        </div>
      )}
    </section>
  );
}
