import { useEffect, useMemo, useState, type RefObject } from "react";
import { notice } from "@/entities/project/editorNotice";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import { iconClipboardPaste, iconPlus, iconUndo2 } from "@/shared/icons";
import { Button } from "@/shared/ui/Button";
import { EmptyState } from "@/shared/ui/EmptyState";
import { useStudio } from "@/workspaces/studio/hooks/studioContext";
import { filledSlots } from "@/workspaces/studio/lib/slots";
import { insertItems, newPrompt } from "@/workspaces/studio/lib/story";
import { reveal } from "@/workspaces/studio/lib/storyActions";
import { PromptText } from "./PromptText";

const FILM_FRAMES = Array.from({ length: 9 }, (_frame, index) => index);

interface FirstPromptProps {
  /** Set to what puts the prompt into the story as it stands, for when the page is left. */
  keepDraftRef: RefObject<(() => void) | null>;
  /** The last prompt was deleted just now, for example. */
  canUndo: boolean;
  onPaste: () => void;
}

/** A project without a prompt: the first one is written right here. */
export function FirstPrompt({ keepDraftRef, canUndo, onPaste }: FirstPromptProps) {
  const studio = useStudio();
  const { editor, references, say, workflows } = studio;
  const [open] = workflows.values();
  const [prompt, setPrompt] = useState(() => newPrompt(open.workflow.id));
  const plugged = useMemo(
    () =>
      new Set(
        filledSlots(prompt, open.groups, references).flatMap((row) =>
          row.flatMap((slot) => slot?.reference.id ?? []),
        ),
      ),
    [open.groups, prompt, references],
  );
  const ready = prompt.text.trim() !== "";
  const someone = references.find(({ kind }) => kind === "image");

  const keepRef = useLatestRef(() => {
    if (ready) editor.edit(insertItems(0, prompt));
  });
  useEffect(() => {
    keepDraftRef.current = () => keepRef.current();
    return () => {
      keepDraftRef.current = null;
    };
  }, [keepDraftRef, keepRef]);

  const add = () => {
    if (!ready) return;
    editor.edit(insertItems(0, prompt));
    reveal(studio, prompt.id, true);
    say(notice.done("Your first prompt. Go on writing, or drag references onto it."));
  };

  return (
    <div className="studio__scroll studio-first" data-scroll-lock-allow>
      {/* oxlint-disable-next-line
          jsx-a11y/no-static-element-interactions
          -- Ctrl+Enter works from the field and the buttons */}
      <div
        className="studio-first__in"
        onKeyDown={(event) => {
          if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
          event.preventDefault();
          add();
        }}
      >
        <div className="studio-first__film" aria-hidden="true">
          {FILM_FRAMES.map((frame) => (
            <span key={frame} />
          ))}
        </div>
        <EmptyState
          buddy="studio"
          title="Write the first prompt"
          description="The story grows from there. Type @ to name a reference."
        />
        <PromptText
          prompt={prompt}
          groups={open.groups}
          plugged={plugged}
          label="First prompt"
          rows={4}
          placeholder={
            someone
              ? `@${someone.name} in the last light of the day...`
              : "A lighthouse at dawn, mist over the water..."
          }
          onType={(change) => setPrompt(change)}
        />
        <div className="studio-first__foot">
          <span className="studio-first__workflow">{open.workflow.preset}</span>
          {canUndo && (
            <Button variant="text" icon={iconUndo2} onClick={editor.undo}>
              Undo
            </Button>
          )}
          <Button variant="text" icon={iconClipboardPaste} onClick={onPaste}>
            Paste a list
          </Button>
          <Button variant="primary" icon={iconPlus} disabled={!ready} onClick={add}>
            Add prompt
          </Button>
        </div>
      </div>
    </div>
  );
}
