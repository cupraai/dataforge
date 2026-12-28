import { memo, useLayoutEffect, useRef } from "react";
import { optionalThumbnailUrl } from "@/entities/asset/api/media";
import { isAudio } from "@/entities/asset/model/itemKind";
import { hasQualityFindings } from "@/entities/asset/model/quality";
import { mediaCacheKey } from "@/entities/asset/model/thumbnail";
import { iconAudioLines } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import type { GalleryItem } from "@/shared/types";
import { Icon } from "@/shared/ui/Icon";

const ITEM_STEP_PX = 78;
const WINDOW_RADIUS = 24;
const FILM_THUMB_WIDTH = 144;

function filmItemState(item: GalleryItem): "attn" | "cand" | "none" | "" {
  if (item.review.has_issue_file || hasQualityFindings(item) || item.review.has_duplicate_file)
    return "attn";
  if (item.candidate.has_candidate) return "cand";
  if (!item.caption.has_description) return "none";
  return "";
}

interface InspectorFilmstripProps {
  items: readonly GalleryItem[];
  index: number;
  disabled?: boolean;
  onSelectIndex: (index: number) => void;
}

/** Virtualized 74px horizontal filmstrip at the bottom of Focus view. */
export const InspectorFilmstrip = memo(function InspectorFilmstrip({
  items,
  index,
  disabled = false,
  onSelectIndex,
}: InspectorFilmstripProps) {
  const scrollRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || index < 0) return;
    el.scrollTo({ left: index * ITEM_STEP_PX - el.clientWidth / 2 + ITEM_STEP_PX / 2 });
  }, [index]);

  if (items.length <= 1) return null;

  const start = Math.max(0, index - WINDOW_RADIUS);
  const end = Math.min(items.length, index + WINDOW_RADIUS + 1);

  return (
    <div className="inspector-film" ref={scrollRef} role="region" aria-label="Filmstrip">
      <div className="inspector-film__track" style={{ width: `${items.length * ITEM_STEP_PX}px` }}>
        {items.slice(start, end).map((item, offset) => {
          const itemIndex = start + offset;
          const active = itemIndex === index;
          const state = filmItemState(item);
          return (
            <button
              key={item.file.path}
              type="button"
              className={classNames("inspector-film__item", active && "inspector-film__item--on")}
              style={{ left: `${itemIndex * ITEM_STEP_PX}px` }}
              aria-label={item.file.name}
              aria-current={active ? "true" : undefined}
              disabled={disabled}
              onClick={() => {
                if (!active) onSelectIndex(itemIndex);
              }}
            >
              {isAudio(item) ? (
                <Icon icon={iconAudioLines} className="inspector-film__audio-icon" />
              ) : (
                <img
                  src={optionalThumbnailUrl(
                    item.file.path,
                    FILM_THUMB_WIDTH,
                    mediaCacheKey(item.file.modified_at, item.file.size),
                  )}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  draggable={false}
                />
              )}
              <span
                className={classNames(
                  "inspector-film__bar",
                  state && `inspector-film__bar--${state}`,
                )}
                aria-hidden="true"
              />
            </button>
          );
        })}
      </div>
    </div>
  );
});
