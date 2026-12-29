import {
  useMemo,
  useState,
  type DragEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { AudioWaveform } from "@/entities/asset/ui/AudioWaveform";
import { galleryItemThumbnailPreviewUrl, mediaCacheKey } from "@/entities/asset/model/thumbnail";
import { filmstripUrl } from "@/entities/project/api/videoProjects";
import type { MediaView } from "@/workspaces/timeline/hooks/useEditorLayout";
import { editorMediaKind, type EditorMediaKind } from "@/entities/project/mediaKinds";
import {
  setDraggedSources,
  SOURCE_DRAG_TYPE,
  type DraggedSource,
} from "@/workspaces/timeline/lib/sourceDrag";
import { VIDEO_PROJECT_VIDEO_EXTENSIONS } from "@/shared/constants";
import {
  iconCheck,
  iconCircleDashed,
  iconFilm,
  iconInsert,
  iconLayoutGrid,
  iconList,
  iconPlus,
  iconX,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatClockDuration } from "@/shared/lib/format";
import type { GalleryItem } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { EmptyState } from "@/shared/ui/EmptyState";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { SearchInput } from "@/shared/ui/SearchInput";
import { SegmentedControl } from "@/shared/ui/SegmentedControl";
import { Tooltip } from "@/shared/ui/Tooltip";

const EDITOR_VIDEO_FORMATS = VIDEO_PROJECT_VIDEO_EXTENSIONS.map((extension) =>
  extension.slice(1).toUpperCase(),
).join(", ");

type MediaFilter = EditorMediaKind | "all";

const FILTERS: { kind: MediaFilter; label: string }[] = [
  { kind: "all", label: "All" },
  { kind: "video", label: "Video" },
  { kind: "image", label: "Image" },
  { kind: "audio", label: "Audio" },
];

interface MediaBrowserProps {
  items: GalleryItem[];
  /** How many clips show each file, by its path. */
  uses: ReadonlyMap<string, number>;
  view: MediaView;
  onView: (view: MediaView) => void;
  /** The picked files' paths, in the order they were picked. */
  picks: readonly string[];
  onPicks: (paths: string[]) => void;
  /** Shows one file in the monitor. */
  onOpen: (item: GalleryItem) => void;
  /** Places files at the playhead, one after another. */
  onAdd: (paths: readonly string[], insert: boolean) => void;
  /** Set on narrow viewports where Media floats as an overlay drawer. */
  onClose?: () => void;
}

/** The folder's files: a click shows one, a drag places it, and several go in as picked. */
export function MediaBrowser({
  items,
  uses,
  view,
  onView,
  picks,
  onPicks,
  onOpen,
  onAdd,
  onClose,
}: MediaBrowserProps) {
  const [filter, setFilter] = useState<MediaFilter>("all");
  const [search, setSearch] = useState("");
  const [unusedOnly, setUnusedOnly] = useState(false);
  const files = useMemo(
    () =>
      items.flatMap((item) => {
        const kind = editorMediaKind(item.file.name);
        return kind ? [{ item, kind }] : [];
      }),
    [items],
  );
  const counts = useMemo(() => {
    const result: Record<MediaFilter, number> = { all: 0, video: 0, image: 0, audio: 0 };
    for (const { kind } of files) {
      result.all += 1;
      result[kind] += 1;
    }
    return result;
  }, [files]);
  const needle = search.trim().toLowerCase();
  const shown = files.filter(
    ({ item, kind }) =>
      (filter === "all" || kind === filter) &&
      item.file.name.toLowerCase().includes(needle) &&
      !(unusedOnly && uses.has(item.file.path)),
  );

  const pick = (item: GalleryItem, event: MouseEvent) => {
    const { path } = item.file;
    if (event.ctrlKey || event.metaKey) {
      onPicks(picks.includes(path) ? picks.filter((other) => other !== path) : [...picks, path]);
      return;
    }
    const last = picks.at(-1);
    const from = last ? shown.findIndex((entry) => entry.item.file.path === last) : -1;
    if (event.shiftKey && from >= 0) {
      const to = shown.findIndex((entry) => entry.item.file.path === path);
      const between = shown
        .slice(Math.min(from, to), Math.max(from, to) + 1)
        .map((entry) => entry.item.file.path);
      if (to < from) between.reverse();
      onPicks([...picks, ...between.filter((other) => !picks.includes(other))]);
      return;
    }
    onPicks([path]);
    onOpen(item);
  };

  /** What a drag takes along: every picked file when it starts on one of them. */
  const dragOf = (path: string): DraggedSource[] =>
    (picks.includes(path) ? picks : [path]).flatMap((wanted) => {
      const file = files.find(({ item }) => item.file.path === wanted);
      if (!file) return [];
      return [{ path: wanted, kind: file.kind, duration: file.item.file.duration ?? null }];
    });

  return (
    <aside className="video-editor__media" aria-label="Media">
      <div className="video-editor__media-tools">
        <SearchInput
          label="Search media"
          placeholder="Search media"
          value={search}
          onChange={setSearch}
        />
        <IconButton
          icon={iconCircleDashed}
          label="Only files not on the timeline"
          tooltip={unusedOnly ? "Show every file" : "Only files not on the timeline"}
          pressed={unusedOnly}
          size="sm"
          variant="ghost"
          onClick={() => setUnusedOnly((on) => !on)}
        />
        <IconButton
          icon={view === "grid" ? iconList : iconLayoutGrid}
          label={view === "grid" ? "Show as a list" : "Show as tiles"}
          size="sm"
          variant="ghost"
          onClick={() => onView(view === "grid" ? "list" : "grid")}
        />
        {onClose && (
          <IconButton
            icon={iconX}
            label="Close Media"
            tooltip={false}
            size="sm"
            variant="ghost"
            onClick={onClose}
          />
        )}
      </div>
      <div className="video-editor__media-kinds">
        <SegmentedControl
          label="Kind of file"
          size="sm"
          stretch
          value={filter}
          options={FILTERS.map(({ kind, label }) => ({ value: kind, label, count: counts[kind] }))}
          onChange={setFilter}
        />
      </div>
      {shown.length > 0 ? (
        <ul
          className={classNames("video-editor__files", `video-editor__files--${view}`)}
          data-scroll-lock-allow
        >
          {shown.map(({ item, kind }) => (
            <MediaFile
              key={item.file.path}
              item={item}
              kind={kind}
              list={view === "list"}
              uses={uses.get(item.file.path) ?? 0}
              picked={picks.includes(item.file.path)}
              order={picks.length > 1 ? picks.indexOf(item.file.path) + 1 : 0}
              onPick={(event) => pick(item, event)}
              onAdd={() => onAdd([item.file.path], false)}
              dragged={() => dragOf(item.file.path)}
            />
          ))}
        </ul>
      ) : files.length === 0 ? (
        <EmptyState
          size="sm"
          icon={iconFilm}
          className="video-editor__no-files"
          title="No usable media here"
          description={
            `This folder has no ${EDITOR_VIDEO_FORMATS} videos, images, or audio the editor ` +
            "can use."
          }
        />
      ) : (
        <EmptyState
          size="sm"
          className="video-editor__no-files"
          title="No files match"
          action={
            <Button
              size="sm"
              onClick={() => {
                setSearch("");
                setFilter("all");
                setUnusedOnly(false);
              }}
            >
              Show all
            </Button>
          }
        />
      )}
      <footer className="video-editor__media-foot">
        <Tooltip content="At the playhead; what follows moves along" placement="top">
          <Button
            icon={iconInsert}
            disabled={picks.length === 0}
            onClick={() => onAdd(picks, true)}
          >
            Insert
          </Button>
        </Tooltip>
        <Tooltip
          content="At the playhead, on the first free track. Ctrl+click picks several files."
          placement="top"
        >
          <Button
            icon={iconPlus}
            variant={picks.length > 1 ? "primary" : "secondary"}
            className="video-editor__media-add"
            disabled={picks.length === 0}
            onClick={() => onAdd(picks, false)}
          >
            {picks.length > 1 ? `Add ${picks.length} in order` : "Add to timeline"}
          </Button>
        </Tooltip>
      </footer>
    </aside>
  );
}

function MediaFile({
  item,
  kind,
  list,
  uses,
  picked,
  order,
  onPick,
  onAdd,
  dragged,
}: {
  item: GalleryItem;
  kind: EditorMediaKind;
  list: boolean;
  uses: number;
  picked: boolean;
  /** Its place among several picked files; 0 for none. */
  order: number;
  onPick: (event: MouseEvent) => void;
  onAdd: () => void;
  /** The files a drag from here takes along. */
  dragged: () => DraggedSource[];
}) {
  const [hover, setHover] = useState<number | null>(null);
  const { duration } = item.file;
  const length = duration ? formatClockDuration(duration) : "--:--";
  const startDrag = (event: DragEvent<HTMLLIElement>) => {
    const sources = dragged();
    setDraggedSources(sources);
    event.dataTransfer.setData(SOURCE_DRAG_TYPE, JSON.stringify(sources.map(({ path }) => path)));
    event.dataTransfer.effectAllowed = "copy";
    if (sources.length < 2) return;
    // A count instead of the one tile the pointer happened to be on.
    const badge = document.createElement("div");
    badge.className = "video-editor__drag-badge";
    badge.textContent = `${sources.length} files`;
    document.body.append(badge);
    event.dataTransfer.setDragImage(badge, -10, -6);
    window.setTimeout(() => badge.remove());
  };
  const place = [order > 0 && `, number ${order}`, uses > 0 && ", on the timeline"]
    .filter(Boolean)
    .join("");
  return (
    <li
      className={classNames("video-editor__file", `video-editor__file--${kind}`)}
      draggable
      onDragStart={startDrag}
      onDragEnd={() => setDraggedSources([])}
    >
      <button
        type="button"
        className="video-editor__file-open"
        aria-pressed={picked}
        aria-label={`${item.file.name}${place}`}
        onClick={onPick}
        onDoubleClick={onAdd}
        onKeyDown={(event) => {
          // Enter shows it, as a click does; Shift+Enter adds it, as a double-click does.
          if (event.key !== "Enter" || !event.shiftKey) return;
          event.preventDefault();
          onAdd();
        }}
      >
        <span
          className="video-editor__file-thumb"
          onPointerMove={(event: ReactPointerEvent<HTMLSpanElement>) => {
            if (kind !== "video" || !duration || event.pointerType === "touch") return;
            const box = event.currentTarget.getBoundingClientRect();
            const at = (event.clientX - box.left) / Math.max(1, box.width);
            setHover(Math.min(1, Math.max(0, at)));
          }}
          onPointerLeave={() => setHover(null)}
        >
          {kind === "audio" ? (
            <AudioWaveform
              src={galleryItemThumbnailPreviewUrl(item.file)}
              className="video-editor__file-wave"
            />
          ) : (
            <img
              src={galleryItemThumbnailPreviewUrl(item.file)}
              alt=""
              loading="lazy"
              draggable={false}
            />
          )}
          {hover !== null && duration && <HoverFrame item={item} duration={duration} at={hover} />}
          {kind !== "image" && (
            <span className="video-editor__file-length">
              {hover !== null && duration ? formatClockDuration(hover * duration) : length}
            </span>
          )}
          {order > 0 && <span className="video-editor__file-order">{order}</span>}
          {uses > 0 && (
            <span className="video-editor__file-used">
              <Icon icon={iconCheck} />
              {uses > 1 && uses}
            </span>
          )}
        </span>
        <Tooltip content={item.file.name} whenTruncated>
          <span className="video-editor__file-name">{item.file.name}</span>
        </Tooltip>
        {list && (
          <span className="video-editor__file-meta">{kind === "image" ? "Still" : length}</span>
        )}
      </button>
    </li>
  );
}

const HOVER_FRAMES = 12;
const HOVER_FRAME_HEIGHT = 96;
/** A tile's width over its height, as in the styles. */
const TILE_SHAPE = 1.6;

/** The video at the pointer's place, from one picture of twelve frames in a row. */
function HoverFrame({ item, duration, at }: { item: GalleryItem; duration: number; at: number }) {
  const url = filmstripUrl(
    item.file.path,
    0,
    duration,
    HOVER_FRAMES,
    HOVER_FRAME_HEIGHT,
    mediaCacheKey(item.file.modified_at, item.file.size) ?? "",
  );
  const frame = Math.min(HOVER_FRAMES - 1, Math.floor(at * HOVER_FRAMES));
  const shape = item.file.width && item.file.height ? item.file.width / item.file.height : 16 / 9;
  return (
    <>
      <span
        className="video-editor__file-frame"
        style={{
          // Covers the tile as the still picture under it does.
          ...(shape > TILE_SHAPE ? { height: "100%" } : { width: "100%" }),
          aspectRatio: shape,
          backgroundImage: `url("${url}")`,
          backgroundSize: `${HOVER_FRAMES * 100}% 100%`,
          backgroundPosition: `${(frame / (HOVER_FRAMES - 1)) * 100}% 0`,
        }}
        aria-hidden="true"
      />
      <span
        className="video-editor__file-scrub"
        style={{ left: `${at * 100}%` }}
        aria-hidden="true"
      />
    </>
  );
}
