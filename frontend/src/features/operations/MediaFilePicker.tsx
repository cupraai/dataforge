import { useMemo, useRef } from "react";
import { folderLeafName, parentFolderPath } from "@/shared/lib/folderPath";
import { optionalThumbnailUrl } from "@/entities/asset/api/media";
import { LOADABLE_KINDS, loadableKind } from "@/entities/asset/model/loadableKind";
import { MediaPreview } from "@/entities/asset/ui/MediaPreview";
import { MediaTileGrid } from "@/entities/asset/ui/MediaTileGrid";
import { useSearchPopup } from "@/shared/hooks/useSearchPopup";
import { iconChevronDown, iconX } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { DURATION_QUICK_MS } from "@/shared/lib/motion";
import type { ComfyMediaKind, GalleryItem } from "@/shared/types";
import { AnchoredLayer } from "@/shared/ui/AnchoredLayer";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { MiddleTruncate } from "@/shared/ui/MiddleTruncate";
import { SearchInput } from "@/shared/ui/SearchInput";
import { Tooltip } from "@/shared/ui/Tooltip";

const PICKER_COLUMNS = 4;

function dimensions(item: GalleryItem): string | null {
  return item.file.width && item.file.height ? `${item.file.width} × ${item.file.height}` : null;
}

/** Newest first: the file is usually one just made for the run. */
function newestFirst(a: GalleryItem, b: GalleryItem): number {
  return (
    (b.file.modified_at ?? "").localeCompare(a.file.modified_at ?? "") ||
    a.file.name.localeCompare(b.file.name)
  );
}

interface MediaFilePickerProps {
  kind: ComfyMediaKind;
  /** What the file is for, as in the middle of a sentence: "start image", or a slot's own name. */
  name: string;
  value: string | null;
  /** The open folder's media; a saved run may point elsewhere and still works. */
  items: readonly GalleryItem[];
  disabled: boolean;
  /** A square with the name below it, for one of several; otherwise a field of its own. */
  tile?: boolean;
  onChange: (path: string | null) => void;
}

/** Picks a file by its picture. The search field keeps focus while the arrows move. */
export function MediaFilePicker({
  kind,
  name,
  value,
  items,
  disabled,
  tile = false,
  onChange,
}: MediaFilePickerProps) {
  const { one, many, icon } = LOADABLE_KINDS[kind];
  const title = name.charAt(0).toUpperCase() + name.slice(1);
  const candidates = useMemo(
    () => items.filter((item) => loadableKind(item.file.media_type) === kind).sort(newestFirst),
    [items, kind],
  );
  const {
    open,
    close,
    menuId,
    rootRef,
    panelRef,
    triggerProps,
    needle,
    activeOf,
    setActive,
    listId,
    optionId,
    searchRef,
    searchProps,
    handleRootKeyDown,
  } = useSearchPopup({
    opensAt: () => candidates.findIndex((item) => item.file.path === value),
  });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const matches = useMemo(
    () =>
      needle
        ? candidates.filter((item) => item.file.name.toLowerCase().includes(needle))
        : candidates,
    [candidates, needle],
  );

  const pick = (item: GalleryItem) => {
    onChange(item.file.path);
    close();
  };

  const chosen = value === null ? null : items.find((item) => item.file.path === value);
  const fileName = value === null ? null : folderLeafName(value);

  const total = `${candidates.length} ${candidates.length === 1 ? one : many}`;
  let meta = `Choose one of this folder's ${many}`;
  if (chosen) meta = dimensions(chosen) ?? "Choose another";
  else if (value !== null) meta = `In ${folderLeafName(parentFolderPath(value))}`;

  const thumb = (
    <span className="media-file-picker__thumb" aria-hidden="true">
      {value === null ? (
        <Icon icon={icon} />
      ) : (
        <MediaPreview kind={kind} src={optionalThumbnailUrl(value, 256)} />
      )}
    </span>
  );

  return (
    /* oxlint-disable-next-line
       jsx-a11y/no-static-element-interactions
       -- catches Escape from the trigger and panel */
    <div
      ref={rootRef}
      className={classNames(
        "media-file-picker",
        tile && "media-file-picker--tile",
        value !== null && "media-file-picker--filled",
      )}
      onKeyDown={handleRootKeyDown}
    >
      <Tooltip content={tile ? fileName : null}>
        <button
          ref={triggerRef}
          type="button"
          className="media-file-picker__trigger"
          aria-label={`${title}: ${fileName ?? "none"}`}
          disabled={disabled}
          {...triggerProps}
          aria-haspopup="dialog"
        >
          {thumb}
          {tile ? (
            <span className="media-file-picker__slot">{title}</span>
          ) : (
            <>
              <span className="media-file-picker__text">
                {fileName === null ? (
                  <span className="media-file-picker__title">No {name}</span>
                ) : (
                  <MiddleTruncate text={fileName} className="media-file-picker__title" />
                )}
                <span className="media-file-picker__meta">{meta}</span>
              </span>
              <Icon icon={iconChevronDown} className="media-file-picker__chevron" />
            </>
          )}
        </button>
      </Tooltip>
      {value !== null && (
        <IconButton
          icon={iconX}
          label={`Remove ${name}`}
          tooltip={false}
          size={tile ? "2xs" : "xs"}
          variant="ghost"
          className="media-file-picker__clear"
          disabled={disabled}
          onClick={() => {
            onChange(null);
            // This button leaves with the file, and would take the focus along.
            triggerRef.current?.focus();
          }}
        />
      )}
      <AnchoredLayer
        anchorRef={rootRef}
        floatingRef={panelRef}
        open={open}
        exitDuration={DURATION_QUICK_MS}
        id={menuId}
        className="media-file-picker__panel"
        role="dialog"
        label={`Choose ${name}`}
        placement={tile ? "top-start" : "top-end"}
      >
        <div className="media-file-picker__head">
          <SearchInput
            ref={searchRef}
            label={`Search ${many}`}
            placeholder={`Search ${many}`}
            className="media-file-picker__search"
            {...searchProps({
              count: matches.length,
              columns: PICKER_COLUMNS,
              onPick: (index) => pick(matches[index]),
            })}
          />
          <span className="media-file-picker__count" aria-live="polite">
            {needle ? `${matches.length} of ${candidates.length}` : total}
          </span>
        </div>
        <MediaTileGrid
          items={matches}
          value={value}
          active={activeOf(matches.length)}
          listId={listId}
          optionId={optionId}
          label={many.charAt(0).toUpperCase() + many.slice(1)}
          columns={PICKER_COLUMNS}
          emptyText={needle ? `No ${many} match.` : `This folder has no ${many}.`}
          onActivate={setActive}
          onPick={pick}
        />
      </AnchoredLayer>
    </div>
  );
}
