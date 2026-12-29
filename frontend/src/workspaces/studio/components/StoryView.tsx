import { Fragment, type RefObject } from "react";
import { iconFlag, iconPlus } from "@/shared/icons";
import { Button } from "@/shared/ui/Button";
import { useStudio } from "@/workspaces/studio/hooks/studioContext";
import { scrollAtEdges } from "@/workspaces/studio/hooks/useDragAndDrop";
import { tallyOf, type PromptStates } from "@/workspaces/studio/lib/standing";
import { promptNumbers, sectionsOf, type Story } from "@/workspaces/studio/lib/story";
import { addPart, addPrompt } from "@/workspaces/studio/lib/storyActions";
import { EmptyPart, PartHeading } from "./PartHeading";
import { StoryPicture } from "./StoryPicture";

interface StoryViewProps {
  story: Story;
  states: PromptStates;
  /** The takes are listed, so what is missing is really missing. */
  listed: boolean;
  /** How long a render usually takes, in seconds, by the workflow's id. */
  estimates: ReadonlyMap<string, number | null>;
  scrollerRef: RefObject<HTMLDivElement | null>;
}

/** The takes on show in the order of the story, part by part, with gaps for what has none. */
export function StoryView({ story, states, listed, estimates, scrollerRef }: StoryViewProps) {
  const studio = useStudio();
  const numbers = promptNumbers(story);
  return (
    <div
      ref={scrollerRef}
      className="studio__scroll studio-story"
      data-scroll-lock-allow
      // Only scrolls; what is dragged is taken by the pictures and headings.
      onDragOver={scrollAtEdges}
    >
      {sectionsOf(story).map(({ part, prompts }) => (
        <Fragment key={part?.id ?? "start"}>
          {part && (
            <PartHeading
              part={part}
              {...tallyOf(prompts, states, studio.workflows, listed)}
              still
            />
          )}
          {prompts.length > 0 && (
            <div className="studio-story__pictures">
              {prompts.map((prompt) => {
                const state = states.get(prompt.id);
                return (
                  state && (
                    <StoryPicture
                      key={prompt.id}
                      prompt={prompt}
                      number={numbers.get(prompt.id) ?? 0}
                      state={state}
                      canRender={listed && !!studio.workflows.get(prompt.workflow_id)?.preset}
                      estimate={estimates.get(prompt.workflow_id) ?? null}
                    />
                  )
                );
              })}
            </div>
          )}
          {part && prompts.length === 0 && <EmptyPart partId={part.id} handle="picture" />}
        </Fragment>
      ))}
      <div className="studio-story__end">
        <Button icon={iconPlus} onClick={() => addPrompt(studio)}>
          Add prompt
        </Button>
        <Button icon={iconFlag} onClick={() => addPart(studio)}>
          Add part
        </Button>
      </div>
    </div>
  );
}
