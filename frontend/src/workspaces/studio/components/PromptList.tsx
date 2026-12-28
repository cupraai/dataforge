import { Fragment, type DragEvent, type RefObject } from "react";
import { iconClipboardPaste, iconFlag, iconPlus } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { Button } from "@/shared/ui/Button";
import { useStudio, useStudioView } from "@/workspaces/studio/hooks/studioContext";
import { promptNumbers, sectionsOf, type Story } from "@/workspaces/studio/lib/story";
import { addPart, addPrompt } from "@/workspaces/studio/lib/storyActions";
import { EmptyPart, PartHeading } from "./PartHeading";
import { PromptRow } from "./PromptRow";

/** Dragging this close to an edge scrolls the list. */
const EDGE_PX = 50;
const EDGE_STEP_PX = 12;

function scrollAtEdges(event: DragEvent) {
  const list = event.currentTarget;
  const { top, bottom } = list.getBoundingClientRect();
  if (event.clientY < top + EDGE_PX) list.scrollTop -= EDGE_STEP_PX;
  else if (event.clientY > bottom - EDGE_PX) list.scrollTop += EDGE_STEP_PX;
}

interface PromptListProps {
  story: Story;
  scrollerRef: RefObject<HTMLDivElement | null>;
  onPaste: () => void;
}

/** Every prompt of the story, in order and under the headings of its parts. */
export function PromptList({ story, scrollerRef, onPaste }: PromptListProps) {
  const studio = useStudio();
  const { workflows } = studio;
  const folded = useStudioView((view) => view.folded);
  const naming = useStudioView((view) => view.naming !== null);
  // While a part is carried the list is only its headings, which it is dropped between.
  const carrying = useStudioView((view) => view.dragged?.kind === "part");
  const numbers = promptNumbers(story);

  return (
    <div
      ref={scrollerRef}
      className={classNames(
        "studio__scroll",
        "studio-list",
        carrying && "studio-list--carrying",
        naming && "studio-list--naming",
      )}
      data-scroll-lock-allow
      // Only scrolls; what is dragged is taken by the rows and headings.
      onDragOver={scrollAtEdges}
    >
      {sectionsOf(story).map(({ part, prompts }) => {
        const closed = carrying || (part !== null && folded.includes(part.id));
        return (
          <Fragment key={part?.id ?? "start"}>
            {part && <PartHeading part={part} count={prompts.length} folded={closed} />}
            {!closed &&
              prompts.map((prompt) => {
                const workflow = workflows.get(prompt.workflow_id);
                return (
                  workflow && (
                    <PromptRow
                      key={prompt.id}
                      prompt={prompt}
                      number={numbers.get(prompt.id) ?? 0}
                      workflow={workflow}
                    />
                  )
                );
              })}
            {!closed && part && prompts.length === 0 && <EmptyPart partId={part.id} />}
          </Fragment>
        );
      })}
      {!carrying && (
        <div className="studio-list__end">
          <Button icon={iconPlus} onClick={() => addPrompt(studio)}>
            Add prompt
          </Button>
          <Button icon={iconClipboardPaste} onClick={onPaste}>
            Paste prompts...
          </Button>
          <Button icon={iconFlag} onClick={() => addPart(studio)}>
            Add part
          </Button>
        </div>
      )}
    </div>
  );
}
