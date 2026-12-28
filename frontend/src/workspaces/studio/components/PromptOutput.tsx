import { useStudio } from "@/workspaces/studio/hooks/studioContext";
import { openInFocus } from "@/workspaces/studio/lib/storyActions";
import { OutputPicture, type OutputPictureProps } from "./OutputPicture";
import { TakeStrip } from "./TakeStrip";

/** What a prompt has been rendered to, with its other takes below; or how far that is. */
export function PromptOutput(props: Omit<OutputPictureProps, "onOpen" | "children">) {
  const studio = useStudio();
  const { promptId, number, state } = props;
  return (
    <div className="studio-output">
      <OutputPicture {...props} onOpen={() => openInFocus(studio, promptId)} />
      <TakeStrip promptId={promptId} number={number} takes={state.takes} shown={state.take} />
    </div>
  );
}
