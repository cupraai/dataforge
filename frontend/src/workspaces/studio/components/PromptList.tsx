import { Fragment, type DragEvent, type RefObject } from "react";
import { iconClipboardPaste, iconFlag, iconPlus } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { Button } from "@/shared/ui/Button";
import { EmptyState } from "@/shared/ui/EmptyState";
import { useStudio, useStudioView } from "@/workspaces/studio/hooks/studioContext";
import {
  isToRender,
  passesFilter,
  type PromptFilter,
  type PromptState,
  type PromptStates,
} from "@/workspaces/studio/lib/standing";
import { promptNumbers, sectionsOf, type Prompt, type Story } from "@/workspaces/studio/lib/story";
import { addPart, addPrompt } from "@/workspaces/studio/lib/storyActions";
import { EmptyPart, PartHeading } from "./PartHeading";
import { TakePicture } from "./TakePicture";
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
  states: PromptStates;
  /** The takes are listed, so what is missing is really missing. */
  listed: boolean;
  /** How long a render usually takes, in seconds, by the workflow's id. */
  estimates: ReadonlyMap<string, number | null>;
  scrollerRef: RefObject<HTMLDivElement | null>;
  onPaste: () => void;
}

/** Every prompt of the story, in order and under the headings of its parts. */
export function PromptList({
  story,
  states,
  listed,
  estimates,
  scrollerRef,
  onPaste,
}: PromptListProps) {
  const studio = useStudio();
  const { workflows } = studio;
  const filter = useStudioView((shown) => shown.filter);
  // The prompt being worked on stays, also once it has become what the filter leaves out.
  const current = useStudioView((shown) => shown.current);
  const shows = ({ id }: Prompt) => {
    const state = states.get(id);
    return state !== undefined && (id === current || passesFilter(filter, state));
  };
  const folded = useStudioView((view) => view.folded);
  const naming = useStudioView((view) => view.naming !== null);
  // While a part is carried the list is only its headings, which it is dropped between.
  const carrying = useStudioView((view) => view.dragged?.kind === "part");
  const numbers = promptNumbers(story);
  const sections = sectionsOf(story)
    .map((section) => ({ ...section, shown: section.prompts.filter(shows) }))
    .filter(({ shown }) => filter === "all" || shown.length > 0);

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
      {sections.map(({ part, prompts, shown }) => {
        const closed = carrying || (part !== null && folded.includes(part.id));
        return (
          <Fragment key={part?.id ?? "start"}>
            {part && (
              <PartHeading
                part={part}
                count={prompts.length}
                toRender={
                  listed ? prompts.filter((prompt) => isOpen(states.get(prompt.id))).length : 0
                }
                seconds={lengthOf(prompts, states)}
                folded={closed}
              >
                {closed && !carrying && <PartPictures prompts={prompts} states={states} />}
              </PartHeading>
            )}
            {!closed &&
              shown.map((prompt) => {
                const workflow = workflows.get(prompt.workflow_id);
                const state = states.get(prompt.id);
                return (
                  workflow &&
                  state && (
                    <PromptRow
                      key={prompt.id}
                      prompt={prompt}
                      number={numbers.get(prompt.id) ?? 0}
                      workflow={workflow}
                      state={state}
                      listed={listed}
                      estimate={estimates.get(prompt.workflow_id) ?? null}
                    />
                  )
                );
              })}
            {!closed && part && prompts.length === 0 && <EmptyPart partId={part.id} />}
          </Fragment>
        );
      })}
      {sections.length === 0 && <NothingShown filter={filter} count={numbers.size} />}
      {!carrying && filter === "all" && (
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

function isOpen(state: PromptState | undefined): boolean {
  return state !== undefined && isToRender(state);
}

/** How long the clips on show run together, in whole seconds. */
function lengthOf(prompts: readonly Prompt[], states: PromptStates): number {
  return Math.round(
    prompts.reduce((sum, { id }) => sum + (states.get(id)?.take?.item.file.duration ?? 0), 0),
  );
}

/** As many as say what is in a folded part. */
const MOST_PICTURES = 12;

/** The takes of a folded part, small. */
function PartPictures({ prompts, states }: { prompts: readonly Prompt[]; states: PromptStates }) {
  return (
    <span className="studio-part__pictures" aria-hidden="true">
      {prompts.slice(0, MOST_PICTURES).map(({ id }) => {
        const take = states.get(id)?.take;
        return <span key={id}>{take && <TakePicture take={take} />}</span>;
      })}
    </span>
  );
}

/** Why the filter leaves nothing to show. */
function NothingShown({ filter, count }: { filter: PromptFilter; count: number }) {
  const { view } = useStudio();
  const show = (next: PromptFilter) => () => view.setState({ filter: next });
  return filter === "open" ? (
    <EmptyState
      buddy="queue-cleared"
      title="Everything is rendered"
      description={
        count === 1 ? "The prompt is up to date." : `All ${count} prompts are up to date.`
      }
      action={<Button onClick={show("all")}>Show all prompts</Button>}
    />
  ) : (
    <EmptyState
      buddy="resting"
      title="Nothing is rendered yet"
      description="A prompt shows up here once it has been rendered as it stands."
      action={<Button onClick={show("open")}>Show what is left to render</Button>}
    />
  );
}
