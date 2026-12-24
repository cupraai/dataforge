import { useState } from "react";
import { useFolderPrefetch } from "@/features/folder/hooks/useFolderPrefetch";
import { useOpenFolderInNewTab } from "@/features/folder/hooks/useOpenFolderInNewTab";
import { folderCardLabel } from "@/features/folder/lib/folderCards";
import { optionalThumbnailUrl } from "@/features/gallery/api/media";
import { mediaCacheKey } from "@/features/gallery/lib/thumbnail";
import { iconFolder, iconFolderPlus } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatCount } from "@/shared/lib/format";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import type { FolderCoverItem, Subfolder } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { Icon } from "@/shared/ui/Icon";
import { Ring } from "@/shared/ui/Ring";

const OVERVIEW_COVER_THUMB_WIDTH = 320;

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

  const fileCount = folder.file_count ?? null;
  const captionedCount = folder.captioned_count ?? null;
  const hasCover = fileCount !== null && folder.cover.length > 0;
  const coverage =
    fileCount !== null && fileCount > 0 && captionedCount !== null ? captionedCount / fileCount : 0;
  const subtitle =
    // The line keeps its height while the folder is still being counted.
    fileCount === null
      ? "\u00a0"
      : fileCount === 0
        ? "No media"
        : `${Math.floor(coverage * 100)}% captioned`;

  return (
    <button
      type="button"
      className="folder-overview__card"
      onClick={() => onOpen(folder.path)}
      {...prefetch(folder.path)}
      {...openInNewTab(folder.path)}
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
        <em>{fileCount !== null && formatCount(fileCount)}</em>
      </span>
      <small className="folder-overview__sub">
        {subtitle}
        {folder.issue_count != null && folder.issue_count > 0
          ? ` · ${formatCount(folder.issue_count)} flagged`
          : ""}
      </small>
    </button>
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
