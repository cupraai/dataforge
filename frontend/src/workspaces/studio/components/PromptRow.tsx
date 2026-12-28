import { memo, useEffect, useMemo, useRef } from "react";
import { notice } from "@/entities/project/editorNotice";
import { MAX_STUDIO_TITLE_LENGTH } from "@/shared/constants";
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
import { STORY_FIELD } from "@/workspaces/studio/hooks/useStudioKeys";
import { setOwn, sharedFallback } from "@/workspaces/studio/lib/settings";
import { filledSlots, plugAnywhere, whyNotPlugged } from "@/workspaces/studio/lib/slots";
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
  sendToPart,
} from "@/workspaces/studio/lib/storyActions";
import { InsertLine } from "./InsertLine";
import { PromptOutput } from "./PromptOutput";
import { PromptSlots } from "./PromptSlots";
import { PromptText } from "./PromptText";
import { SettingField } from "./SettingField";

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
  const { editor, references, renders, say, view } = useStudio();
  const { id } = prompt;
  const { groups, settings } = workflow;
  const rowRef = useRef<HTMLElement>(null);
  const textRef = useRef<Pick<HTMLElement, "focus">>(null);
  const rows = useMemo(() => filledSlots(prompt, groups, references), [groups, prompt, references]);
  const plugged = useMemo(
    () => new Set(rows.flatMap((row) => row.flatMap((slot) => slot?.reference.id ?? []))),
    [rows],
  );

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
  const presetName = workflow.workflow.preset;
  const plug = (referenceId: string) => {
    const reference = references.find((entry) => entry.id === referenceId);
    if (!reference) return;
    const next = plugAnywhere(prompt, groups, reference);
    if (next === prompt) say(notice.refusal(whyNotPlugged(prompt, groups, reference, presetName)));
    else editor.edit(editPrompt(id, () => next));
  };
  const drop = useDropTarget({
    placeFor: (dragged, event) => {
      if (dragged.kind === "reference") return "into";
      return dragged.kind === "prompt" && dragged.id !== id ? halfOf(event, "y") : null;
    },
    onDrop: (dragged, place) => {
      if (place === "into") plug(dragged.id);
      else editor.edit(moveBeside(dragged.id, id, place));
    },
  });

  const { standing } = state;
  const canRender = listed && workflow.preset !== null;
  const isInLine = standing === "waiting" || standing === "rendering";
  const ownSettings = settings.filter(({ name }) => workflow.workflow.per_prompt.includes(name));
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
          <input
            {...STORY_FIELD}
            className="studio-row__title"
            aria-label={`Title of prompt ${number}`}
            placeholder="Untitled"
            maxLength={MAX_STUDIO_TITLE_LENGTH}
            spellCheck={false}
            value={prompt.title}
            onChange={(event) => {
              const title = event.target.value;
              editor.edit(
                editPrompt(id, (entry) => ({ ...entry, title })),
                { typing: `title ${id}` },
              );
            }}
          />
          {standing === "changed" && <ChangedMark changed={state.changed} />}
          <PromptMenu prompt={prompt} number={number} wasRendered={state.takes.length > 0} />
        </div>
        <PromptSlots prompt={prompt} groups={groups} rows={rows} />
        <PromptText
          ref={textRef}
          prompt={prompt}
          groups={groups}
          plugged={plugged}
          label={`Prompt ${number}`}
          placeholder="Describe the picture. Type @ to name a reference."
          onType={(change) => editor.edit(editPrompt(id, change), { typing: `text ${id}` })}
        />
        <div className="studio-row__foot">
          {ownSettings.map((setting) => (
            <SettingField
              key={setting.name}
              named
              setting={setting}
              value={prompt.inputs[setting.name]}
              fallback={sharedFallback(setting, workflow.workflow)}
              onChange={(value) => editor.edit(setOwn(id, setting.name, value))}
            />
          ))}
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
        prompt={prompt}
        number={number}
        state={state}
        canRender={canRender}
        estimate={estimate}
      />
      <InsertLine afterId={id} />
    </article>
  );
});

/** Says what a rendering would do differently from the take on show. */
function ChangedMark({ changed }: { changed: readonly string[] }) {
  const text =
    changed.length > 2
      ? `${changed.slice(0, 2).join(", ")} and ${changed.length - 2} more`
      : changed.join(" and ");
  return (
    <Tooltip content={`Different from the take on show: ${changed.join(", ")}`}>
      <span className="studio-row__changed">{text} changed</span>
    </Tooltip>
  );
}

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
