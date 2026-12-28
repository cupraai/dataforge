import { useCallback, useEffect, useMemo, useState, type RefObject } from "react";
import { iconRedo2, iconUndo2 } from "@/shared/icons";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import { IconButton } from "@/shared/ui/IconButton";
import { Strip, type StripTick } from "@/shared/ui/Strip";
import { useStudio, useStudioView } from "@/workspaces/studio/hooks/studioContext";
import {
  countOf,
  isPrompt,
  partLabel,
  promptLabel,
  promptNumbers,
  promptsUnder,
  sectionsOf,
  type Item,
  type Story,
} from "@/workspaces/studio/lib/story";
import { reveal } from "@/workspaces/studio/lib/storyActions";

interface StoryStripProps {
  story: Story;
  scrollerRef: RefObject<HTMLDivElement | null>;
  /** The numbers of the prompts that use each reference, by its id. */
  uses: ReadonlyMap<string, readonly number[]>;
  canUndo: boolean;
  canRedo: boolean;
}

/** The whole story as one tick per prompt, with gaps between its parts, and undo beside it. */
export function StoryStrip({ story, scrollerRef, uses, canUndo, canRedo }: StoryStripProps) {
  const studio = useStudio();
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
      const written = item.text.trim() !== "";
      const users = lit === null ? null : (uses.get(lit) ?? []);
      return {
        height: written ? 0.8 : 0.3,
        tone: users ? (users.includes(number) ? "cand" : "dim") : written ? "ok" : "none",
        name: `${number}. ${promptLabel(item)}`,
        detail: written ? undefined : "No text yet",
      };
    },
    [lit, numbers, story, uses],
  );

  return (
    <div className="studio__tools">
      <Strip
        className="studio__strip"
        label="Prompts of the story"
        items={cells}
        height={24}
        activeIndex={cells.findIndex(({ id }) => id === current)}
        windowRange={shown}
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

/** A row counts as in view once this much of it shows. */
const SHOWS_PX = 30;

/** The first and the exclusive last of the cells whose rows are on screen. */
function useShownCells(
  scrollerRef: RefObject<HTMLDivElement | null>,
  cellIds: string,
): readonly [number, number] {
  const [range, setRange] = useState<readonly [number, number]>([0, 0]);
  const folded = useStudioView((view) => view.folded);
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
  }, [cellIds, folded, scrollerRef]);
  return range;
}
