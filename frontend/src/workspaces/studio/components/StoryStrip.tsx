import { useCallback, useEffect, useMemo, useState, type RefObject } from "react";
import { galleryThumbnailPreviewUrl } from "@/entities/asset/model/thumbnail";
import {
  iconChevronLeft,
  iconChevronRight,
  iconClapperboard,
  iconPlay,
  iconRedo2,
  iconUndo2,
} from "@/shared/icons";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import { Button } from "@/shared/ui/Button";
import { IconButton } from "@/shared/ui/IconButton";
import { SegmentedControl } from "@/shared/ui/SegmentedControl";
import { Strip, type StripTick, type StripTone } from "@/shared/ui/Strip";
import { Tooltip } from "@/shared/ui/Tooltip";
import { useStudio, useStudioView } from "@/workspaces/studio/hooks/studioContext";
import {
  passesFilter,
  type PromptFilter,
  type PromptStates,
  type Standing,
} from "@/workspaces/studio/lib/standing";
import {
  countOf,
  isPrompt,
  partLabel,
  promptLabel,
  promptNumbers,
  promptsOf,
  promptsUnder,
  sectionsOf,
  type Item,
  type Story,
} from "@/workspaces/studio/lib/story";
import { reveal, stepCurrent } from "@/workspaces/studio/lib/storyActions";

interface StoryStripProps {
  story: Story;
  states: PromptStates;
  scrollerRef: RefObject<HTMLDivElement | null>;
  /** The numbers of the prompts that use each reference, by its id. */
  uses: ReadonlyMap<string, readonly number[]>;
  canUndo: boolean;
  canRedo: boolean;
  /** A take is there to be played. */
  canPlay: boolean;
  onPlay: () => void;
  onMakeVideo: () => void;
  makingVideo: boolean;
}

const TONES: Record<Standing, StripTone> = {
  unwritten: "none",
  new: "none",
  changed: "attn",
  ready: "ok",
  failed: "bad",
  waiting: "dim",
  rendering: "run",
};

const WORDS: Record<Standing, string> = {
  unwritten: "No text yet",
  new: "Not rendered yet",
  changed: "Changed since its take",
  ready: "Rendered",
  failed: "Failed",
  waiting: "Waiting",
  rendering: "Rendering",
};

/** The whole story as one tick per prompt, with gaps between its parts; and the view's tools. */
export function StoryStrip({
  story,
  states,
  scrollerRef,
  uses,
  canUndo,
  canRedo,
  canPlay,
  onPlay,
  onMakeVideo,
  makingVideo,
}: StoryStripProps) {
  const studio = useStudio();
  const tab = useStudioView((view) => view.tab);
  const current = useStudioView((view) => view.current);
  const lit = useStudioView((view) => view.lit);
  const cells = useMemo(
    () =>
      sectionsOf(story)
        .filter(({ prompts }) => prompts.length > 0)
        .flatMap(({ part, prompts }, index): Item[] =>
          index > 0 && part ? [part, ...prompts] : prompts,
        ),
    [story],
  );
  const numbers = useMemo(() => promptNumbers(story), [story]);
  // As text, so that typing in a prompt does not measure every row again.
  const shown = useShownCells(scrollerRef, cells.map(({ id }) => id).join(" "));

  const tick = useCallback(
    (item: Item): StripTick => {
      if (!isPrompt(item)) {
        const count = promptsUnder(story, item.id).length;
        return { height: 0, tone: "none", name: partLabel(item), detail: countOf(count, "prompt") };
      }
      const number = numbers.get(item.id) ?? 0;
      const users = lit === null ? null : (uses.get(lit) ?? []);
      const state = states.get(item.id);
      const standing = state?.standing ?? "unwritten";
      const file = state?.take?.item.file;
      return {
        height: standing === "unwritten" ? 0.3 : 0.8,
        tone: users ? (users.includes(number) ? "cand" : "dim") : TONES[standing],
        name: `${number}. ${promptLabel(item)}`,
        detail: WORDS[standing],
        thumbnailUrl: file && galleryThumbnailPreviewUrl(file.path, file.modified_at, file.size),
      };
    },
    [lit, numbers, states, story, uses],
  );

  return (
    <div className="studio__tools">
      {tab === "prompts" && <FilterChoice states={states} />}
      {tab === "focus" && <PromptPager story={story} />}
      {tab === "story" && (
        <div className="studio__story-tools">
          <Button size="sm" icon={iconPlay} disabled={!canPlay} onClick={onPlay}>
            Play the story
          </Button>
          <Tooltip content="The takes in order on one track, to cut in the video editor">
            <Button
              size="sm"
              icon={iconClapperboard}
              disabled={!canPlay}
              busy={makingVideo}
              onClick={onMakeVideo}
            >
              Make a video project
            </Button>
          </Tooltip>
        </div>
      )}
      <Strip
        className="studio__strip"
        label="Prompts of the story"
        items={cells}
        height={24}
        activeIndex={cells.findIndex(({ id }) => id === current)}
        windowRange={tab === "focus" ? undefined : shown}
        tick={tick}
        onSeek={(index) => {
          const target = cells.slice(index).find(isPrompt);
          if (target) reveal(studio, target.id);
        }}
      />
      <div className="studio__history">
        <IconButton
          icon={iconUndo2}
          label="Undo"
          shortcut={SHORTCUTS.studioUndo}
          variant="ghost"
          disabled={!canUndo}
          onClick={studio.editor.undo}
        />
        <IconButton
          icon={iconRedo2}
          label="Redo"
          shortcut={SHORTCUTS.studioRedo}
          variant="ghost"
          disabled={!canRedo}
          onClick={studio.editor.redo}
        />
      </div>
    </div>
  );
}

/** Where the prompt in Focus stands, and the way to its neighbours. */
function PromptPager({ story }: { story: Story }) {
  const studio = useStudio();
  const current = useStudioView((view) => view.current);
  const prompts = promptsOf(story);
  const at = Math.max(
    0,
    prompts.findIndex(({ id }) => id === current),
  );
  return (
    <div className="studio__pager" role="group" aria-label="Prompts">
      <IconButton
        icon={iconChevronLeft}
        label="Previous prompt"
        shortcut={SHORTCUTS.studioPreviousPrompt}
        variant="ghost"
        size="sm"
        disabled={at === 0}
        onClick={() => stepCurrent(studio, -1, false)}
      />
      <span>
        {prompts.length === 0 ? 0 : at + 1} of {prompts.length}
      </span>
      <IconButton
        icon={iconChevronRight}
        label="Next prompt"
        shortcut={SHORTCUTS.studioNextPrompt}
        variant="ghost"
        size="sm"
        disabled={at >= prompts.length - 1}
        onClick={() => stepCurrent(studio, 1, false)}
      />
    </div>
  );
}

function FilterChoice({ states }: { states: PromptStates }) {
  const { view } = useStudio();
  const filter = useStudioView((shown) => shown.filter);
  const count = (by: PromptFilter) =>
    [...states.values()].filter((state) => passesFilter(by, state)).length;
  return (
    <SegmentedControl<PromptFilter>
      label="Prompts to show"
      size="sm"
      value={filter}
      options={[
        { value: "all", label: "All", count: count("all") },
        { value: "open", label: "To render", count: count("open") },
        { value: "ready", label: "Rendered", count: count("ready") },
      ]}
      // The current prompt always shows, which would keep one the choice leaves out.
      onChange={(next) => view.setState({ filter: next, current: null })}
    />
  );
}

/** A row counts as in view once this much of it shows. */
const SHOWS_PX = 30;

/** The first and the exclusive last of the cells whose rows are on screen. */
function useShownCells(
  scrollerRef: RefObject<HTMLDivElement | null>,
  cellIds: string,
): readonly [number, number] {
  const [range, setRange] = useState<readonly [number, number]>([0, 0]);
  const folded = useStudioView((view) => view.folded);
  const filter = useStudioView((view) => view.filter);
  const tab = useStudioView((view) => view.tab);
  useEffect(() => {
    const list = scrollerRef.current;
    if (!list) return;
    const read = () => {
      const { top, bottom } = list.getBoundingClientRect();
      let first = -1;
      let end = 0;
      for (const [index, id] of cellIds.split(" ").entries()) {
        const row = list.querySelector(`[data-prompt="${id}"]`)?.getBoundingClientRect();
        if (!row || row.bottom < top + SHOWS_PX || row.top > bottom - SHOWS_PX) continue;
        if (first < 0) first = index;
        end = index + 1;
      }
      setRange((before) =>
        before[0] === Math.max(0, first) && before[1] === end ? before : [Math.max(0, first), end],
      );
    };
    read();
    list.addEventListener("scroll", read, { passive: true });
    const observer = new ResizeObserver(read);
    observer.observe(list);
    return () => {
      list.removeEventListener("scroll", read);
      observer.disconnect();
    };
  }, [cellIds, filter, folded, scrollerRef, tab]);
  return range;
}
