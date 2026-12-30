import { Fragment, type RefObject } from "react";
import { iconClipboardPaste, iconFlag, iconPlus } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { Button } from "@/shared/ui/Button";
import { EmptyState } from "@/shared/ui/EmptyState";
import { useStudio, useStudioView } from "@/workspaces/studio/hooks/studioContext";
import { scrollAtEdges } from "@/workspaces/studio/hooks/useDragAndDrop";
import {
  passesFilter,
  tallyOf,
  type PromptFilter,
  type PromptStates,
} from "@/workspaces/studio/lib/standing";
import { promptNumbers, sectionsOf, type Prompt, type Story } from "@/workspaces/studio/lib/story";
import { addPart, addPrompt, showTab } from "@/workspaces/studio/lib/storyActions";
import { EmptyPart, PartHeading } from "./PartHeading";
import { TakePicture } from "./TakePicture";
import { PromptRow } from "./PromptRow";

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
                {...tallyOf(prompts, states, workflows, listed)}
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
            {!closed && part && prompts.length === 0 && (
              <EmptyPart partId={part.id} handle="number" />
            )}
          </Fragment>
        );
      })}
      {sections.length === 0 && (
        <NothingShown
          filter={filter}
          count={numbers.size}
          ready={[...states.values()].filter((state) => passesFilter("ready", state)).length}
        />
      )}
      {!carrying && filter === "all" && (
        <div className="studio-list__end">
          <Button icon={iconPlus} onClick={() => addPrompt(studio)}>
            Add prompt
          </Button>
          <Button icon={iconClipboardPaste} onClick={onPaste}>
            Paste a story...
          </Button>
          <Button icon={iconFlag} onClick={() => addPart(studio)}>
            Add part
          </Button>
        </div>
      )}
    </div>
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

interface NothingShownProps {
  filter: PromptFilter;
  count: number;
  /** How many of them are rendered as they stand. */
  ready: number;
}

/** Why the filter leaves nothing to show, and where to go on. */
function NothingShown({ filter, count, ready }: NothingShownProps) {
  const studio = useStudio();
  const show = (next: PromptFilter) => () => studio.view.setState({ filter: next });
  if (filter === "ready") {
    return (
      <EmptyState
        buddy="resting"
        title="Nothing is rendered yet"
        description="A prompt shows up here once it has been rendered as it stands."
        action={<Button onClick={show("open")}>Show what is left to render</Button>}
      />
    );
  }
  if (ready === 0) {
    return (
      <EmptyState
        buddy="resting"
        title="Nothing to render yet"
        description="A prompt shows up here once it has a text."
        action={<Button onClick={show("all")}>Show all prompts</Button>}
      />
    );
  }
  return (
    <EmptyState
      buddy="queue-cleared"
      title="Everything is rendered"
      description={
        ready < count
          ? `${ready} of ${count} prompts ${ready === 1 ? "is" : "are"} up to date. The rest has no text yet.`
          : count === 1
            ? "The prompt is up to date."
            : `All ${count} prompts are up to date.`
      }
      action={
        <>
          <Button variant="primary" onClick={() => showTab(studio, "story")}>
            Go to the story
          </Button>
          <Button onClick={show("all")}>Show all prompts</Button>
        </>
      }
    />
  );
}
