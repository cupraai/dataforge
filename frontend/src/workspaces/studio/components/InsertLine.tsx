import { iconFlag, iconPlus } from "@/shared/icons";
import { Icon } from "@/shared/ui/Icon";
import { Tooltip } from "@/shared/ui/Tooltip";
import { useStudio } from "@/workspaces/studio/hooks/studioContext";
import { addPart, addPrompt } from "@/workspaces/studio/lib/storyActions";

interface InsertLineProps {
  /** The heading or prompt whose lower edge this line is. */
  afterId: string;
  /** Right under a heading, where another heading would leave an empty part. */
  underHeading?: boolean;
}

/** The line between two rows: point at it to add something right there. */
export function InsertLine({ afterId, underHeading = false }: InsertLineProps) {
  const studio = useStudio();
  const at = () => studio.editor.read().items.findIndex(({ id }) => id === afterId) + 1;
  return (
    <div className="studio-insert">
      <button type="button" aria-label="Add a prompt here" onClick={() => addPrompt(studio, at())}>
        <Icon icon={iconPlus} />
        Prompt
      </button>
      {!underHeading && (
        <Tooltip content="Start a part here. The prompts below join it.">
          <button
            type="button"
            aria-label="Start a part here"
            onClick={() => addPart(studio, at())}
          >
            <Icon icon={iconFlag} />
            Part
          </button>
        </Tooltip>
      )}
    </div>
  );
}
