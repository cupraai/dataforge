import { useEffect, useMemo, useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { folderLeafName, parentFolderPath } from "@/shared/lib/folderPath";
import { optionalThumbnailUrl } from "@/entities/asset/api/media";
import { groupIntoRows, rowCacheKey } from "@/shared/lib/groupIntoRows";
import { galleryThumbnailPreviewUrl } from "@/entities/asset/model/thumbnail";
import { AudioWaveform } from "@/entities/asset/ui/AudioWaveform";
import { useSearchPopup } from "@/shared/hooks/useSearchPopup";
import {
  iconAudioLines,
  iconCheck,
  iconChevronDown,
  iconImage,
  iconVideo,
  iconX,
  type AppIcon,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatDurationSeconds } from "@/shared/lib/format";
import { DURATION_QUICK_MS } from "@/shared/lib/motion";
import type { ComfyMediaKind, GalleryItem } from "@/shared/types";
import { AnchoredLayer } from "@/shared/ui/AnchoredLayer";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { MiddleTruncate } from "@/shared/ui/MiddleTruncate";
import { SearchInput } from "@/shared/ui/SearchInput";
import { Tooltip } from "@/shared/ui/Tooltip";

/** The picker's styles lay out as many. */
const PICKER_COLUMNS = 4;

/** Close to a row's height, until it is measured. */
const ROW_ESTIMATE = 176;
const ROW_GAP = 8;

const KINDS: Record<ComfyMediaKind, { one: string; many: string; icon: AppIcon }> = {
  image: { one: "image", many: "images", icon: iconImage },
  video: { one: "video", many: "videos", icon: iconVideo },
  audio: { one: "audio file", many: "audio files", icon: iconAudioLines },
};

function matchesKind(item: GalleryItem, kind: ComfyMediaKind): boolean {
  if (kind === "video") {
    return item.file.media_type === "video" || item.file.media_type === "gif";
  }
  return item.file.media_type === kind;
}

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

function Preview({ kind, src }: { kind: ComfyMediaKind; src: string }) {
  return kind === "audio" ? (
    <AudioWaveform src={src} className="media-file-picker__waveform" />
  ) : (
    <img src={src} alt="" loading="lazy" draggable={false} />
  );
}

interface TileGridProps {
  kind: ComfyMediaKind;
  items: readonly GalleryItem[];
  value: string | null;
  active: number;
  listId: string;
  optionId: (index: number) => string;
  label: string;
  emptyText: string;
  onActivate: (index: number) => void;
  onPick: (item: GalleryItem) => void;
}

/** Only the rows in view: a folder can hold thousands of files. */
function TileGrid({
  kind,
  items,
  value,
  active,
  listId,
  optionId,
  label,
  emptyText,
  onActivate,
  onPick,
}: TileGridProps) {
  // Owned here: a parent's ref attaches after the virtualizer first looks for it, and the
  // list would open empty.
  const scrollRef = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => groupIntoRows([...items], PICKER_COLUMNS), [items]);
  // Flags TanStack Virtual for the React Compiler, which this app does not use.
  // oxlint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_ESTIMATE,
    gap: ROW_GAP,
    overscan: 2,
    getItemKey: (index) => rowCacheKey((rows[index] ?? []).map((item) => item.file)),
  });

  // Keeps the keyboard's tile in view, and opens on the chosen one.
  const { scrollToIndex } = virtualizer;
  const activeRow = Math.floor(active / PICKER_COLUMNS);
  useEffect(() => {
    if (rows.length > 0) scrollToIndex?.(activeRow, { align: "auto" });
  }, [activeRow, rows.length, scrollToIndex]);

  return (
    <div ref={scrollRef} className="media-file-picker__scroll">
      {items.length === 0 ? (
        <p className="media-file-picker__empty">{emptyText}</p>
      ) : (
        <div
          id={listId}
          role="listbox"
          aria-label={label}
          className="media-file-picker__list"
          style={{ height: `${virtualizer.getTotalSize()}px` }}
        >
          {virtualizer.getVirtualItems().map((row) => (
            <div
              key={row.key}
              ref={virtualizer.measureElement}
              data-index={row.index}
              role="presentation"
              className="media-file-picker__row"
              style={{ transform: `translateY(${row.start}px)` }}
            >
              {(rows[row.index] ?? []).map((item, column) => {
                const index = row.index * PICKER_COLUMNS + column;
                const chosen = item.file.path === value;
                return (
                  /* oxlint-disable-next-line
                     jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus
                     -- activedescendant option; the search field keeps focus */
                  <div
                    key={item.file.path}
                    id={optionId(index)}
                    role="option"
                    aria-selected={chosen}
                    aria-setsize={items.length}
                    aria-posinset={index + 1}
                    aria-label={item.file.name}
                    className={classNames(
                      "media-file-picker__tile",
                      index === active && "media-file-picker__tile--active",
                      chosen && "media-file-picker__tile--chosen",
                    )}
                    onPointerMove={() => onActivate(index)}
                    onClick={() => onPick(item)}
                  >
                    <span className="media-file-picker__media">
                      {/* The gallery's own thumbnail, so it is usually cached already. */}
                      <Preview
                        kind={kind}
                        src={galleryThumbnailPreviewUrl(
                          item.file.path,
                          item.file.modified_at,
                          item.file.size,
                        )}
                      />
                      {item.file.duration != null && (
                        <span className="media-file-picker__duration">
                          {formatDurationSeconds(item.file.duration)}
                        </span>
                      )}
                      {chosen && (
                        <span className="media-file-picker__check" aria-hidden="true">
                          <Icon icon={iconCheck} />
                        </span>
                      )}
                    </span>
                    <MiddleTruncate text={item.file.name} className="media-file-picker__name" />
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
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
  const { one, many, icon } = KINDS[kind];
  const title = name.charAt(0).toUpperCase() + name.slice(1);
  const candidates = useMemo(
    () => items.filter((item) => matchesKind(item, kind)).sort(newestFirst),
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
        <Preview kind={kind} src={optionalThumbnailUrl(value, 256)} />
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
        <TileGrid
          kind={kind}
          items={matches}
          value={value}
          active={activeOf(matches.length)}
          listId={listId}
          optionId={optionId}
          label={many.charAt(0).toUpperCase() + many.slice(1)}
          emptyText={needle ? `No ${many} match.` : `This folder has no ${many}.`}
          onActivate={setActive}
          onPick={pick}
        />
      </AnchoredLayer>
    </div>
  );
}
