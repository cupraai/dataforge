import { MAX_STUDIO_TITLE_LENGTH } from "@/shared/constants";
import { useStudio } from "@/workspaces/studio/hooks/studioContext";
import { STORY_FIELD } from "@/workspaces/studio/hooks/useStudioKeys";
import { editPrompt, type Prompt } from "@/workspaces/studio/lib/story";

/** The prompt's title, typed right where it stands. */
export function PromptTitle({ prompt, number }: { prompt: Prompt; number: number }) {
  const { editor } = useStudio();
  const { id } = prompt;
  return (
    <input
      {...STORY_FIELD}
      className="studio-title"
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
  );
}
