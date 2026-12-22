import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useFolderPrefetch } from "@/features/folder/hooks/useFolderPrefetch";
import { useOpenFolderInNewTab } from "@/features/folder/hooks/useOpenFolderInNewTab";
import { folderCardLabel } from "@/features/folder/lib/folderCards";
import { folderReviewCountsQueryOptions } from "@/features/folder/lib/folderQuery";
import { optionalThumbnailUrl } from "@/features/gallery/api/media";
import { mediaCacheKey } from "@/features/gallery/lib/thumbnail";
import {
  iconBadgeCheck,
  iconCopyCheck,
  iconFolder,
  iconFolderPlus,
  iconSquareExclamationPoint,
  iconTriangleAlert,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatCount } from "@/shared/lib/format";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import type { FolderCoverItem, Subfolder } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { Icon } from "@/shared/ui/Icon";
import { Ring } from "@/shared/ui/Ring";
import { Tooltip } from "@/shared/ui/Tooltip";

const OVERVIEW_COVER_THUMB_WIDTH = 320;

function countLabel(count: number, singular: string, plural: string): string {
  if (count === 0) return `No ${plural}`;
  return `${formatCount(count)} ${count === 1 ? singular : plural}`;
}

function OverviewCoverCell({ entry }: { entry: FolderCoverItem }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="folder-overview__cover-cell">
      {!failed && (
        <img
          src={optionalThumbnailUrl(
            entry.path,
            OVERVIEW_COVER_THUMB_WIDTH,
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

function OverviewCard({ folder, onOpen }: { folder: Subfolder; onOpen: (path: string) => void }) {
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
  const coverage =
    fileCount !== null && fileCount > 0 && captionedCount !== null ? captionedCount / fileCount : 0;
  const subtitle =
    fileCount === null
      ? "…"
      : fileCount === 0
        ? "Empty"
        : `${Math.floor(coverage * 100)}% captioned`;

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
        className="folder-overview__card"
        onClick={() => onOpen(folder.path)}
        {...prefetch(folder.path)}
        {...openInNewTab(folder.path)}
        onMouseEnter={loadCounts}
        onFocus={loadCounts}
        aria-label={folderCardLabel(folder)}
      >
        <span
          className={classNames(
            "folder-overview__mosaic",
            !hasCover && "folder-overview__mosaic--empty",
          )}
          data-count={hasCover ? folder.cover.length : undefined}
          aria-hidden="true"
        >
          {hasCover ? (
            folder.cover.map((entry) => (
              <OverviewCoverCell
                key={`${entry.path}|${entry.modified_at}|${entry.size}`}
                entry={entry}
              />
            ))
          ) : (
            <Icon icon={iconFolder} className="folder-overview__empty-icon" />
          )}
        </span>
        <span className="folder-overview__name">
          <Ring value={coverage} />
          <b>{folder.name}</b>
          <em>{fileCount === null ? "…" : formatCount(fileCount)}</em>
        </span>
        <small className="folder-overview__sub">
          {subtitle}
          {folder.issue_count != null && folder.issue_count > 0
            ? ` · ${formatCount(folder.issue_count)} flagged`
            : ""}
        </small>
      </button>
    </Tooltip>
  );
}

interface FolderOverviewProps {
  folders: Subfolder[];
  onOpen: (path: string) => void;
  onCreateFolder?: () => void;
}

/** Picture-first folder grid shown when the current folder holds only subfolders. */
export function FolderOverview({ folders, onOpen, onCreateFolder }: FolderOverviewProps) {
  return (
    <section className="folder-overview" aria-label="Subfolders">
      <header className="folder-overview__header">
        <h2 className="folder-overview__title">
          {formatCount(folders.length)} {folders.length === 1 ? "folder" : "folders"}
        </h2>
        {onCreateFolder && (
          <Button icon={iconFolderPlus} shortcut={SHORTCUTS.newFolder} onClick={onCreateFolder}>
            New folder
          </Button>
        )}
      </header>
      <div className="folder-overview__grid">
        {folders.map((folder) => (
          <OverviewCard key={folder.path} folder={folder} onOpen={onOpen} />
        ))}
      </div>
    </section>
  );
}
