import { useId } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { readStudioText } from "@/entities/project/api/studioProjects";
import { formatApiError } from "@/shared/api/http";
import { useDebouncedValue } from "@/shared/hooks/useDebouncedValue";
import type { StudioTake } from "@/shared/types";
import { DisclosureButton } from "@/shared/ui/Disclosure";
import { useStudio, useStudioView } from "@/workspaces/studio/hooks/studioContext";
import type { Prompt, Story } from "@/workspaces/studio/lib/story";

/** The text is asked for once typing rests this long. */
const REST_MS = 250;

interface SentTextProps {
  story: Story;
  prompt: Prompt;
  /** The take on show, whose text may have been another one. */
  take: StudioTake | null;
}

/** The exact text that is sent, with the tags of the references and what every prompt adds. */
export function SentText({ story, prompt, take }: SentTextProps) {
  const { view } = useStudio();
  const open = useStudioView((shown) => shown.showsSent);
  const id = useId();
  return (
    <section className="studio-settings__section">
      <DisclosureButton
        variant="subsection"
        open={open}
        controls={id}
        label="What ComfyUI gets"
        onClick={() => view.setState({ showsSent: !open })}
      />
      <div id={id} hidden={!open} className="studio-sent">
        {open && <Texts story={story} prompt={prompt} take={take} />}
      </div>
    </section>
  );
}

function Texts({ story, prompt, take }: SentTextProps) {
  const { folder } = useStudio();
  // Only what the text depends on, so that a save does not ask for it again.
  const asked = useDebouncedValue(
    JSON.stringify({
      ...story,
      revision: 0,
      updated_at: story.created_at,
      items: [{ ...prompt, title: "", chosen_take: null }],
    }),
    REST_MS,
  );
  const { data, error } = useQuery({
    queryKey: ["studio-text", folder, asked, prompt.id],
    queryFn: () =>
      readStudioText({ folder, project: JSON.parse(asked) as Story, prompt_id: prompt.id }),
    placeholderData: keepPreviousData,
    retry: false,
    gcTime: 0,
  });
  if (error) return <p className="studio-sent__problem">{formatApiError(error)}</p>;
  if (!data) return null;
  return (
    <>
      <p className="studio-sent__text">{data.text || "Nothing yet."}</p>
      {take && take.text !== data.text && (
        <>
          <h4>Take {take.number} got</h4>
          <p className="studio-sent__text">{take.text}</p>
        </>
      )}
    </>
  );
}
