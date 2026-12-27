import { useId, type ReactNode } from "react";
import { SavedSnippetMenu } from "@/features/operations/SavedSnippetMenu";
import { appendSnippet } from "@/features/operations/appendSnippet";
import { COMFY_CAPTION_TOKEN } from "@/shared/constants";
import { iconCircleAlert } from "@/shared/icons";
import { isJsonCaption, jsonCaptionNote } from "@/entities/caption/jsonCaption";
import { CaptionEditor } from "@/entities/caption/ui/CaptionEditor";
import { Field } from "@/shared/ui/Field";
import { Icon } from "@/shared/ui/Icon";
import { Tooltip } from "@/shared/ui/Tooltip";

interface ComfyPromptFieldProps {
  value: string;
  /** The preset has no prompt node: the field stays, empty and off. */
  blocked: boolean;
  placeholder: string;
  /** The hint below that explains an empty field, where there is one. */
  hintId?: string;
  disabled: boolean;
  /** Before the saved prompts menu, for an option about the prompt. */
  labelEnd?: ReactNode;
  /** Under the field while no JSON note takes its place. */
  hint?: ReactNode;
  /** Placeholders the job fills in, highlighted in the prompt. Memoize it. */
  tokens?: readonly string[];
  onChange: (text: string) => void;
}

/** Focuses the editor the field labels: its editable content, or the control itself. */
function focusEditor(id: string) {
  const host = document.getElementById(id);
  (host?.querySelector<HTMLElement>("[contenteditable='true']") ?? host)?.focus();
}

/**
 * The ComfyUI dialogs' prompt, which takes the form's spare height. A prompt opening with `{` is
 * edited as JSON, with Ideogram 4 keys offered and checked as in the caption editor.
 */
export function ComfyPromptField({
  value,
  blocked,
  placeholder,
  hintId,
  disabled,
  labelEnd,
  hint,
  tokens,
  onChange,
}: ComfyPromptFieldProps) {
  const editorId = useId();
  const shown = blocked ? "" : value;
  // The caption placeholder opens with a brace too, but is no JSON.
  const json = !shown.trimStart().startsWith(COMFY_CAPTION_TOKEN) && isJsonCaption(shown, null);
  const note = json ? jsonCaptionNote(shown) : null;
  return (
    <Field
      id={editorId}
      label="Prompt"
      labelEnd={
        <>
          {labelEnd}
          <SavedSnippetMenu
            book="comfy_prompts"
            text={shown}
            disabled={disabled || blocked}
            onInsert={(text) => {
              onChange(appendSnippet(value, text));
              focusEditor(editorId);
            }}
          />
        </>
      }
      hint={
        note ? (
          <span className="comfy-prompt-field__note">
            <Icon icon={iconCircleAlert} className="comfy-prompt-field__note-icon" />
            <Tooltip content={note} whenTruncated>
              <span className="comfy-prompt-field__note-text">{note}</span>
            </Tooltip>
          </span>
        ) : (
          hint
        )
      }
      className="comfy-preset-layout__prompt"
    >
      {(control) => (
        <CaptionEditor
          id={control.id}
          className={json ? undefined : "code-editor--prose"}
          aria-label="Prompt"
          aria-describedby={
            [hintId, control["aria-describedby"]].filter(Boolean).join(" ") || undefined
          }
          value={shown}
          placeholder={blocked ? "This preset has no prompt node" : placeholder}
          editable={!disabled && !blocked}
          json={json}
          placeholderTokens={tokens}
          onChange={onChange}
        />
      )}
    </Field>
  );
}
