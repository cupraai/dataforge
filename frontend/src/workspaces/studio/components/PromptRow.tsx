import { memo, useEffect, useRef } from "react";
import { usePopupMenu } from "@/shared/hooks/usePopupMenu";
import {
  iconArrowDown,
  iconArrowUp,
  iconCopy,
  iconEllipsis,
  iconFlag,
  iconPlay,
  iconPlus,
  iconRefresh,
  iconTrash2,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { Button } from "@/shared/ui/Button";
import { IconButton } from "@/shared/ui/IconButton";
import { Menu, MenuGroup, MenuItem, MenuSeparator } from "@/shared/ui/Menu";
import { Tooltip } from "@/shared/ui/Tooltip";
import { useStudio, useStudioView } from "@/workspaces/studio/hooks/studioContext";
import type { OpenWorkflow } from "@/workspaces/studio/lib/openWorkflow";
import { halfOf, useDragHandle, useDropTarget } from "@/workspaces/studio/hooks/useDragAndDrop";
import { usePlugs } from "@/workspaces/studio/hooks/usePlugs";
import type { PromptState } from "@/workspaces/studio/lib/standing";
import {
  editPrompt,
  moveBeside,
  partLabel,
  partsOf,
  promptLabel,
  promptsUnder,
  stepPrompt,
  type Prompt,
} from "@/workspaces/studio/lib/story";
import {
  addPart,
  addPrompt,
  copyPrompt,
  deletePrompt,
  plugReference,
  sendToPart,
} from "@/workspaces/studio/lib/storyActions";
import { ChangedMark } from "./ChangedMark";
import { InsertLine } from "./InsertLine";
import { OwnSettings } from "./OwnSettings";
import { PromptOutput } from "./PromptOutput";
import { PromptSlots } from "./PromptSlots";
import { PromptText } from "./PromptText";
import { PromptTitle } from "./PromptTitle";
import { WorkflowMenuGroup } from "./WorkflowMenuGroup";

interface PromptRowProps {
  prompt: Prompt;
  /** Its place in the story, counted from 1. */
  number: number;
  workflow: OpenWorkflow;
  state: PromptState;
  /** The takes are listed, so what is missing is really missing. */
  listed: boolean;
  /** How long a render of it usually takes, in seconds; null when nothing says so. */
  estimate: number | null;
}

/** One prompt: its title, what is plugged in, its text, its own settings, and its takes. */
export const PromptRow = memo(function PromptRow({
  prompt,
  number,
  workflow,
  state,
  listed,
  estimate,
}: PromptRowProps) {
  const studio = useStudio();
  const { editor, references, renders, view } = studio;
  const { id } = prompt;
  const { groups } = workflow;
  const rowRef = useRef<HTMLElement>(null);
  const textRef = useRef<Pick<HTMLElement, "focus">>(null);
  const { rows, plugged } = usePlugs(prompt, groups);
  // Only a prompt that is not rendered like the rest says so.
  const isOther = [...studio.workflows.keys()][0] !== workflow.workflow.id;

  const current = useStudioView((shown) => shown.current === id);
  const lit = useStudioView(
    (shown) =>
      shown.lit !== null &&
      plugged.has(shown.lit) &&
      !references.some((entry) => entry.id === shown.lit && entry.in_every_prompt),
  );
  const wanted = useStudioView((shown) => (shown.wanted?.id === id ? shown.wanted : null));
  useEffect(() => {
    if (!wanted) return;
    view.setState({ wanted: null });
    rowRef.current?.scrollIntoView?.({ block: wanted.type ? "nearest" : "start" });
    if (wanted.type) textRef.current?.focus({ preventScroll: true });
  }, [view, wanted]);

  const dragHandle = useDragHandle({ kind: "prompt", id }, rowRef);
  const drop = useDropTarget({
    placeFor: (dragged, event) => {
      if (dragged.kind === "reference") return "into";
      return dragged.kind === "prompt" && dragged.id !== id ? halfOf(event, "y") : null;
    },
    onDrop: (dragged, place) => {
      if (place === "into") plugReference(studio, prompt, workflow, dragged.id);
      else editor.edit(moveBeside(dragged.id, id, place));
    },
  });

  const { standing } = state;
  const canRender = listed && workflow.preset !== null;
  const isInLine = standing === "waiting" || standing === "rendering";
  const makeCurrent = () => view.setState({ current: id });
  return (
    <article
      ref={rowRef}
      data-prompt={id}
      className={classNames(
        "studio-row",
        current && "studio-row--current",
        lit && "studio-row--lit",
        drop.place && `studio-row--${drop.place}`,
      )}
      aria-label={`Prompt ${number}, ${promptLabel(prompt)}`}
      onFocusCapture={makeCurrent}
      onPointerDownCapture={makeCurrent}
      {...drop.dropProps}
    >
      <span className="studio-row__number" {...dragHandle}>
        {number}
      </span>
      <div className="studio-row__body">
        <div className="studio-row__head">
          <PromptTitle prompt={prompt} number={number} />
          {isOther && (
            <Tooltip content={`Rendered with ${workflow.workflow.preset}`}>
              <span className="studio-row__workflow">{workflow.workflow.preset}</span>
            </Tooltip>
          )}
          {standing === "changed" && <ChangedMark changed={state.changed} />}
          <PromptMenu prompt={prompt} number={number} wasRendered={state.takes.length > 0} />
        </div>
        <PromptSlots prompt={prompt} groups={groups} rows={rows} />
        <PromptText
          ref={textRef}
          prompt={prompt}
          groups={groups}
          slotRows={rows}
          plugged={plugged}
          presetName={workflow.workflow.preset}
          label={`Prompt ${number}`}
          placeholder="Describe the picture. Type @ to name a reference."
          onType={(change) => editor.edit(editPrompt(id, change), { typing: `text ${id}` })}
        />
        <div className="studio-row__foot">
          <OwnSettings prompt={prompt} open={workflow} />
          <Button
            size="xs"
            className="studio-row__render"
            icon={standing === "ready" ? iconRefresh : iconPlay}
            busy={standing === "rendering"}
            busyLabel="Rendering"
            disabled={!canRender || isInLine || standing === "unwritten"}
            aria-label={`Render prompt ${number}`}
            onClick={() => renders.start({ prompt: id })}
          >
            {standing === "waiting" ? "Waiting" : "Render"}
          </Button>
        </div>
      </div>
      <PromptOutput
        promptId={id}
        number={number}
        state={state}
        canRender={canRender}
        estimate={estimate}
      />
      <InsertLine afterId={id} />
    </article>
  );
});

interface PromptMenuProps {
  prompt: Prompt;
  number: number;
  wasRendered: boolean;
}

function PromptMenu(props: PromptMenuProps) {
  const { number } = props;
  const menu = usePopupMenu();
  return (
    <div ref={menu.rootRef}>
      <IconButton
        icon={iconEllipsis}
        label={`More for prompt ${number}`}
        tooltip="More"
        size="xs"
        variant="ghost"
        {...menu.triggerProps}
      />
      <Menu menu={menu} label={`Prompt ${number}`} placement="bottom-end">
        <PromptMenuItems {...props} onClose={menu.close} />
      </Menu>
    </div>
  );
}

/** Rendered only while the menu is open, so a row need not follow the rest of the story. */
function PromptMenuItems({
  prompt,
  number,
  wasRendered,
  onClose,
}: PromptMenuProps & { onClose: () => void }) {
  const studio = useStudio();
  const { editor } = studio;
  const { id } = prompt;
  const story = editor.read();
  const at = story.items.findIndex((item) => item.id === id);
  const parts = partsOf(story);
  const pick = (action: () => void) => () => {
    onClose();
    action();
  };
  return (
    <>
      <MenuItem icon={iconCopy} label="Duplicate" onSelect={pick(() => copyPrompt(studio, id))} />
      <MenuItem
        icon={iconPlus}
        label="Insert a prompt below"
        onSelect={pick(() => addPrompt(studio, at + 1))}
      />
      <MenuItem
        icon={iconFlag}
        label="Start a part here"
        onSelect={pick(() => addPart(studio, at))}
      />
      <MenuSeparator />
      <MenuItem
        icon={iconArrowUp}
        label="Move up"
        disabled={at === 0}
        onSelect={pick(() => editor.edit(stepPrompt(id, -1)))}
      />
      <MenuItem
        icon={iconArrowDown}
        label="Move down"
        disabled={at === story.items.length - 1}
        onSelect={pick(() => editor.edit(stepPrompt(id, 1)))}
      />
      {parts.length > 1 && (
        <MenuGroup label="Move to part">
          {parts.map((part) => {
            const here = promptsUnder(story, part.id).some((entry) => entry.id === id);
            return (
              <MenuItem
                key={part.id}
                kind="radio"
                checked={here}
                label={partLabel(part)}
                onSelect={pick(() => {
                  if (!here) sendToPart(studio, prompt, part);
                })}
              />
            );
          })}
        </MenuGroup>
      )}
      <WorkflowMenuGroup prompts={[prompt]} onClose={onClose} />
      <MenuSeparator />
      <MenuItem
        icon={iconTrash2}
        tone="danger"
        label="Delete prompt"
        onSelect={pick(() => deletePrompt(studio, prompt, number, wasRendered))}
      />
    </>
  );
}
