import { useState } from "react";
import { useSearchPopup } from "@/shared/hooks/useSearchPopup";
import { useChanged } from "@/shared/hooks/useChanged";
import { iconReplace, iconTrash2 } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { MAX_STUDIO_NAME_LENGTH, MAX_STUDIO_TEXT_LENGTH } from "@/shared/constants";
import type { StudioReference } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { Checkbox } from "@/shared/ui/Checkbox";
import { Field, TextArea, TextInput } from "@/shared/ui/Field";
import { useStudio } from "@/workspaces/studio/hooks/studioContext";
import { halfOf, useDragHandle, useDropTarget } from "@/workspaces/studio/hooks/useDragAndDrop";
import { STORY_FIELD } from "@/workspaces/studio/hooks/useStudioKeys";
import { nameProblem, renameReference } from "@/workspaces/studio/lib/mentions";
import { removeReference } from "@/workspaces/studio/lib/slots";
import { countOf, promptsOf, type Change } from "@/workspaces/studio/lib/story";
import { reveal } from "@/workspaces/studio/lib/storyActions";
import { FolderFiles } from "./FolderFiles";
import { ReferencePicture } from "./ReferencePicture";
import { StudioPopover } from "./StudioPopover";

interface ReferenceTileProps {
  reference: StudioReference;
  /** The numbers of the prompts it is plugged into. */
  usedIn: readonly number[];
}

const changeReference =
  (id: string, patch: Partial<StudioReference>): Change =>
  (story) => ({
    ...story,
    references: story.references.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)),
  });

const reorder =
  (id: string, besideId: string, side: "before" | "after"): Change =>
  (story) => {
    const moved = story.references.find((entry) => entry.id === id);
    if (!moved || id === besideId) return story;
    const rest = story.references.filter((entry) => entry !== moved);
    const at = rest.findIndex((entry) => entry.id === besideId) + (side === "after" ? 1 : 0);
    return { ...story, references: [...rest.slice(0, at), moved, ...rest.slice(at)] };
  };

/** One reference on the shelf: what it is called, where it is used, and dragging it to a prompt. */
export function ReferenceTile({ reference, usedIn }: ReferenceTileProps) {
  const studio = useStudio();
  const { editor, files, references, view } = studio;
  const { id, name, kind } = reference;
  const popup = useSearchPopup();
  const [replacing, setReplacing] = useState(false);
  const opened = useChanged(popup.open) && popup.open;
  if (opened && replacing) setReplacing(false);
  const drag = useDragHandle({ kind: "reference", id });
  const drop = useDropTarget({
    placeFor: (dragged, event) => {
      if (dragged.kind !== "reference" || dragged.id === id) return null;
      const other = references.find((entry) => entry.id === dragged.id);
      return other?.kind === kind ? halfOf(event, "x") : null;
    },
    onDrop: (dragged, place) => {
      if (place !== "into") editor.edit(reorder(dragged.id, id, place));
    },
  });
  const missing = files !== null && !files.has(reference.file);
  const used = reference.in_every_prompt ? "All" : usedIn.length || "";

  return (
    /* oxlint-disable-next-line
       jsx-a11y/no-static-element-interactions
       -- lights up its prompts, takes drops, and catches Escape */
    <div
      ref={popup.rootRef}
      className={classNames(
        "studio-reference",
        drop.place && `studio-reference--${drop.place}`,
        missing && "studio-reference--missing",
      )}
      onMouseEnter={() => view.setState({ lit: id })}
      onMouseLeave={() => view.setState({ lit: null })}
      onKeyDown={popup.handleRootKeyDown}
      {...drop.dropProps}
    >
      <button
        type="button"
        className="studio-reference__main"
        aria-label={[
          name,
          missing ? "file missing" : kind,
          reference.in_every_prompt ? "in every prompt" : `in ${countOf(usedIn.length, "prompt")}`,
        ].join(", ")}
        {...popup.triggerProps}
        {...drag}
        aria-haspopup="dialog"
      >
        <ReferencePicture reference={reference} time />
        <span className="studio-reference__name">
          <b>{name}</b>
          <em>{used}</em>
        </span>
      </button>
      <StudioPopover
        popup={popup}
        label={name}
        className={replacing ? "studio-popover--files" : "studio-popover--reference"}
      >
        {replacing ? (
          <FolderFiles
            popup={popup}
            title={`Replace ${name}`}
            only={kind}
            onPick={({ file }) => {
              popup.close();
              editor.edit(changeReference(id, { file: file.name }), {
                done: `${name} shows ${file.name} now.`,
              });
            }}
            onBack={() => setReplacing(false)}
          />
        ) : (
          <>
            <div className="studio-popover__picture">
              <ReferencePicture reference={reference} time />
            </div>
            {missing && (
              <p className="field__hint field__hint--error">
                {reference.file} is not in the folder any more. Replace it, or put it back.
              </p>
            )}
            <ReferenceName reference={reference} />
            <Field
              label="Description"
              hint={`Stands for the first @${name} of a prompt, unless the model has tags for references.`}
            >
              {(control) => (
                <TextArea
                  {...control}
                  {...STORY_FIELD}
                  rows={2}
                  maxLength={MAX_STUDIO_TEXT_LENGTH}
                  value={reference.description}
                  placeholder={name}
                  onChange={(event) =>
                    editor.edit(changeReference(id, { description: event.target.value }), {
                      typing: `description ${id}`,
                    })
                  }
                />
              )}
            </Field>
            <Checkbox
              label="Use in every prompt"
              hint={`After the ${kind} references a prompt has itself`}
              checked={reference.in_every_prompt}
              onChange={(in_every_prompt) => editor.edit(changeReference(id, { in_every_prompt }))}
            />
            {!reference.in_every_prompt && (
              <div className="field">
                <span className="field__label">
                  {usedIn.length ? "Plugged in at" : "Not plugged in yet"}
                </span>
                {usedIn.length > 0 && (
                  <div className="studio-popover__uses">
                    {usedIn.map((number) => (
                      <button
                        key={number}
                        type="button"
                        aria-label={`Go to prompt ${number}`}
                        onClick={() => {
                          popup.close();
                          const prompt = promptsOf(editor.read())[number - 1];
                          if (prompt) reveal(studio, prompt.id);
                        }}
                      >
                        {number}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            <div className="studio-popover__foot">
              <Button size="sm" icon={iconReplace} onClick={() => setReplacing(true)}>
                Replace...
              </Button>
              <Button
                size="sm"
                variant="danger"
                icon={iconTrash2}
                onClick={() => {
                  popup.close();
                  editor.edit(removeReference(id), {
                    done: `${name} is out of the project. The file stays where it is.`,
                  });
                }}
              >
                Remove
              </Button>
            </div>
          </>
        )}
      </StudioPopover>
    </div>
  );
}

/** Taken over when the field is left, as prompts change along with the name. */
function ReferenceName({ reference }: { reference: StudioReference }) {
  const { editor, references } = useStudio();
  const [name, setName] = useState(reference.name);
  if (useChanged(reference.name)) setName(reference.name);
  const problem = nameProblem(name, reference.id, references);
  return (
    <Field label="Name" error={problem ?? undefined}>
      {(control) => (
        <TextInput
          {...control}
          size="sm"
          maxLength={MAX_STUDIO_NAME_LENGTH}
          value={name}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
          onBlur={() => {
            const trimmed = name.trim();
            if (problem) setName(reference.name);
            else if (trimmed !== reference.name) {
              editor.edit(renameReference(reference.id, trimmed));
            }
          }}
        />
      )}
    </Field>
  );
}
