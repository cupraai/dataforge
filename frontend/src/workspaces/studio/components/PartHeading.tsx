import { memo, useEffect, useRef, type ReactNode } from "react";
import { MAX_STUDIO_TITLE_LENGTH } from "@/shared/constants";
import { usePopupMenu } from "@/shared/hooks/usePopupMenu";
import {
  iconArrowDown,
  iconArrowUp,
  iconChevronDown,
  iconChevronRight,
  iconEllipsis,
  iconFlag,
  iconFoldVertical,
  iconGripVertical,
  iconMerge,
  iconPlus,
  iconTrash2,
  iconUnfoldVertical,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatClockDuration } from "@/shared/lib/format";
import { Button } from "@/shared/ui/Button";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { Menu, MenuItem, MenuSeparator } from "@/shared/ui/Menu";
import { useStudio, useStudioView } from "@/workspaces/studio/hooks/studioContext";
import { halfOf, useDragHandle, useDropTarget } from "@/workspaces/studio/hooks/useDragAndDrop";
import { STORY_FIELD } from "@/workspaces/studio/hooks/useStudioKeys";
import type { PartTally } from "@/workspaces/studio/lib/standing";
import {
  countOf,
  moveBeside,
  movePart,
  moveToPart,
  partLabel,
  partsOf,
  promptsUnder,
  renamePart,
  stepPart,
  type Part,
} from "@/workspaces/studio/lib/story";
import {
  addPart,
  addPrompt,
  deletePart,
  endOfPart,
  joinWithAbove,
  partAbove,
} from "@/workspaces/studio/lib/storyActions";
import { InsertLine } from "./InsertLine";
import { WorkflowMenuGroup } from "./WorkflowMenuGroup";

interface PartHeadingProps extends PartTally {
  part: Part;
  folded?: boolean;
  /** Stands above pictures, in Story: neither folded nor dragged. */
  still?: boolean;
  /** What is in it, while it is folded. */
  children?: ReactNode;
}

/** The heading of a part: its name, how much is in it, and what can be done with all of it. */
export const PartHeading = memo(function PartHeading({
  part,
  count,
  toRender,
  seconds,
  folded = false,
  still = false,
  children,
}: PartHeadingProps) {
  const { editor, renders, view } = useStudio();
  const { id } = part;
  const headingRef = useRef<HTMLElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const naming = useStudioView((shown) => shown.naming === id);
  const carried = useStudioView(({ dragged }) => dragged?.kind === "part" && dragged.id === id);
  const wanted = useStudioView((shown) => shown.wanted?.id === id);
  useEffect(() => {
    if (!wanted) return;
    view.setState({ wanted: null });
    headingRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [view, wanted]);
  useEffect(() => {
    if (naming) nameRef.current?.focus({ preventScroll: true });
  }, [naming]);

  const dragHandle = useDragHandle({ kind: "part", id }, headingRef);
  const drop = useDropTarget({
    placeFor: (dragged, event) => {
      if (dragged.kind === "prompt") return "into";
      return dragged.kind === "part" && dragged.id !== id ? halfOf(event, "y") : null;
    },
    onDrop: (dragged, place) => {
      if (place !== "into") editor.edit(movePart(dragged.id, id, place));
      // A folded part takes it at its end, an open one right where it was dropped.
      else editor.edit(folded ? moveToPart(dragged.id, id) : moveBeside(dragged.id, id, "after"));
    },
  });
  const fold = () =>
    view.setState((shown) => ({
      folded: folded ? shown.folded.filter((entry) => entry !== id) : [...shown.folded, id],
    }));

  return (
    <header
      ref={headingRef}
      className={classNames(
        "studio-part",
        still && "studio-part--still",
        carried && "studio-part--carried",
        drop.place && `studio-part--${drop.place}`,
      )}
      aria-label={`Part ${partLabel(part)}`}
      {...drop.dropProps}
    >
      {!still && (
        <>
          <span className="studio-part__grip" aria-hidden="true" {...dragHandle}>
            <Icon icon={iconGripVertical} />
          </span>
          <IconButton
            icon={folded ? iconChevronRight : iconChevronDown}
            size="xs"
            variant="ghost"
            label={`${folded ? "Unfold" : "Fold"} ${partLabel(part)}`}
            tooltip={false}
            aria-expanded={!folded}
            onClick={fold}
          />
        </>
      )}
      <input
        {...STORY_FIELD}
        ref={nameRef}
        className="studio-part__name"
        aria-label="Part name"
        placeholder={naming ? "Name this part" : "Untitled part"}
        maxLength={MAX_STUDIO_TITLE_LENGTH}
        spellCheck={false}
        value={part.name}
        onChange={(event) =>
          editor.edit(renamePart(id, event.target.value), { typing: `part ${id}` })
        }
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
          // Escape takes a heading back that was made by mistake.
          if (event.key !== "Escape" || !naming || part.name) return;
          event.preventDefault();
          event.stopPropagation();
          view.setState({ naming: null });
          editor.undo();
        }}
        onBlur={() => {
          if (naming) view.setState({ naming: null });
        }}
      />
      <span className="studio-part__count">
        {countOf(count, "prompt")}
        {seconds > 0 && `, ${formatClockDuration(seconds)}`}
      </span>
      {children}
      {drop.place === "into" && (
        <span className="studio-part__drop">
          Move to the {folded ? "end" : "start"} of this part
        </span>
      )}
      <div className="studio-part__end">
        {toRender > 0 && drop.place === null && (
          <Button
            size="xs"
            variant="text"
            aria-label={`Render ${countOf(toRender, "prompt")} of ${partLabel(part)}`}
            onClick={() => renders.start({ part: id })}
          >
            Render {toRender}
          </Button>
        )}
        <PartMenu part={part} still={still} />
      </div>
      {!folded && !still && count > 0 && <InsertLine afterId={id} underHeading />}
    </header>
  );
});

function PartMenu({ part, still }: { part: Part; still: boolean }) {
  const menu = usePopupMenu();
  return (
    <div ref={menu.rootRef}>
      <IconButton
        icon={iconEllipsis}
        label={`More for ${partLabel(part)}`}
        tooltip="More"
        size="xs"
        variant="ghost"
        {...menu.triggerProps}
      />
      <Menu
        menu={menu}
        label={partLabel(part)}
        placement="bottom-end"
        className="studio-part__menu"
      >
        <PartMenuItems part={part} still={still} onClose={menu.close} />
      </Menu>
    </div>
  );
}

function PartMenuItems({
  part,
  still,
  onClose,
}: {
  part: Part;
  still: boolean;
  onClose: () => void;
}) {
  const studio = useStudio();
  const { editor, view } = studio;
  const { id } = part;
  const story = editor.read();
  const parts = partsOf(story);
  const at = parts.findIndex((entry) => entry.id === id);
  const prompts = promptsUnder(story, id);
  const count = prompts.length;
  const above = partAbove(studio, id);
  const allFolded = useStudioView(({ folded }) =>
    parts.every((entry) => folded.includes(entry.id)),
  );
  const pick = (action: () => void) => () => {
    onClose();
    action();
  };
  return (
    <>
      <MenuItem
        icon={iconPlus}
        label="Add a prompt"
        onSelect={pick(() => addPrompt(studio, endOfPart(studio, id)))}
      />
      <MenuItem
        icon={iconFlag}
        label="Add a part after it"
        onSelect={pick(() => addPart(studio, endOfPart(studio, id)))}
      />
      <MenuSeparator />
      <MenuItem
        icon={iconArrowUp}
        label="Move up"
        disabled={at === 0}
        onSelect={pick(() => editor.edit(stepPart(id, -1)))}
      />
      <MenuItem
        icon={iconArrowDown}
        label="Move down"
        disabled={at === parts.length - 1}
        onSelect={pick(() => editor.edit(stepPart(id, 1)))}
      />
      {!still && (
        <MenuItem
          icon={allFolded ? iconUnfoldVertical : iconFoldVertical}
          label={allFolded ? "Unfold all parts" : "Fold all parts"}
          onSelect={pick(() =>
            view.setState({ folded: allFolded ? [] : parts.map((entry) => entry.id) }),
          )}
        />
      )}
      <WorkflowMenuGroup prompts={prompts} onClose={onClose} />
      <MenuSeparator />
      {count > 0 && (
        <MenuItem
          icon={iconMerge}
          label={above ? `Join with ${partLabel(above)}` : "Remove the heading"}
          description={`Keeps its ${count === 1 ? "prompt" : `${count} prompts`}`}
          onSelect={pick(() => joinWithAbove(studio, part))}
        />
      )}
      <MenuItem
        icon={iconTrash2}
        tone="danger"
        label={count > 0 ? `Delete part and ${countOf(count, "prompt")}` : "Delete part"}
        onSelect={pick(() => deletePart(studio, part))}
      />
    </>
  );
}

/** What stands in place of prompts in a part that has none; ``handle`` is what drags one. */
export function EmptyPart({ partId, handle }: { partId: string; handle: "number" | "picture" }) {
  const studio = useStudio();
  const drop = useDropTarget({
    placeFor: (dragged) => (dragged.kind === "prompt" ? "into" : null),
    onDrop: (dragged) => studio.editor.edit(moveToPart(dragged.id, partId)),
  });
  return (
    <div
      className={classNames("studio-part-empty", drop.place && "studio-part-empty--over")}
      {...drop.dropProps}
    >
      <p>
        {drop.place
          ? "Drop to move it here"
          : `This part is empty. Drag prompts here by their ${handle}, or write one.`}
      </p>
      <Button
        size="xs"
        icon={iconPlus}
        onClick={() => addPrompt(studio, endOfPart(studio, partId))}
      >
        Add prompt
      </Button>
    </div>
  );
}
