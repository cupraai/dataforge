import type { ReactCodeMirrorRef } from "@uiw/react-codemirror";
import { useCallback, useMemo, type Ref } from "react";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import type { SaveState } from "@/shared/hooks/useDebouncedSave";
import { classNames } from "@/shared/lib/classNames";
import type { VocabularyEntry } from "@/entities/caption/captionVocabulary";
import { leaveModEnterToHost } from "@/entities/caption/editor/codeEditorCommitKey";
import { vocabularyCompletion } from "@/entities/caption/editor/codeEditorCompletion";
import { ideogramCompletion } from "@/entities/caption/editor/codeEditorIdeogram";
import {
  captionWidgets,
  reportElementAtCursor,
  type CaptionWidgetHandlers,
} from "@/entities/caption/editor/codeEditorJsonWidgets";
import { editsAsIdeogram } from "@/entities/caption/ideogramCaption";
import {
  literalMatchHighlight,
  placeholderTokenHighlight,
  queryMatchHighlight,
} from "@/entities/caption/editor/codeEditorQueryHighlight";
import { useEditorOptions } from "@/entities/preferences/editorPreferences";
import {
  CodeMirrorEditor,
  type CodeMirrorEditorProps,
} from "@/entities/caption/editor/CodeMirrorEditor";

export type CaptionEditorProps = Omit<
  CodeMirrorEditorProps,
  "language" | "onBlur" | "extensions" | "spellcheck" | "spellcheckLanguage"
> & {
  /** Autosave or explicit save feedback. */
  saveState?: SaveState;
  /** Gallery toolbar search — highlight matching spans in the caption. */
  searchQuery?: string;
  searchRegex?: boolean;
  /** Fixed phrases to highlight the same way, e.g. the wording an issue flags. Memoize it. */
  highlightTerms?: readonly string[];
  /** Placeholders a job fills in, such as `{caption}`, marked as such. Memoize it. */
  placeholderTokens?: readonly string[];
  /** Words and tags this folder's captions already use. Memoize it. */
  completions?: readonly VocabularyEntry[];
  /**
   * A structured JSON caption: JSON highlighting, and no word suggestions or spellcheck. One that
   * is Ideogram's gets widgets beside its values, and key completion.
   */
  json?: boolean;
  /** With `json`: width over height of the picture, for the small pictures of its boxes. */
  aspect?: number;
  /** With `json`: what the widgets do; without them they only show what the text holds. */
  widgets?: { readonly current: CaptionWidgetHandlers };
  /** With `widgets`: the element the cursor is in while the editor has focus. */
  onActiveElementChange?: (index: number | null) => void;
  ref?: Ref<ReactCodeMirrorRef>;
};

const NO_HIGHLIGHT_TERMS: readonly string[] = [];
const NO_COMPLETIONS: readonly VocabularyEntry[] = [];

export function CaptionEditor({
  className,
  saveState = "idle",
  searchQuery = "",
  searchRegex = false,
  highlightTerms = NO_HIGHLIGHT_TERMS,
  placeholderTokens = NO_HIGHLIGHT_TERMS,
  completions = NO_COMPLETIONS,
  json = false,
  aspect = 1,
  widgets,
  onActiveElementChange,
  value,
  onChange,
  ...props
}: CaptionEditorProps) {
  const { captionSpellcheck, captionSpellcheckLanguage, captionSuggestions } = useEditorOptions();
  const ideogram = json && editsAsIdeogram(value);

  const handleBlur = useCallback(() => {
    const trimmed = value.trim();
    if (trimmed !== value) {
      onChange(trimmed);
    }
  }, [onChange, value]);

  // One listener per editor; it reads the latest callback.
  const onActiveElementRef = useLatestRef(onActiveElementChange);
  const activeElement = useMemo(
    () => reportElementAtCursor(onActiveElementRef),
    [onActiveElementRef],
  );

  const extensions = useMemo(
    () => [
      leaveModEnterToHost,
      queryMatchHighlight(searchQuery, searchRegex),
      literalMatchHighlight(highlightTerms),
      placeholderTokenHighlight(placeholderTokens),
      ideogram ? [ideogramCompletion, captionWidgets({ aspect, handlers: widgets ?? null })] : [],
      ideogram && widgets ? activeElement : [],
      ...(completions.length > 0 && !json
        ? [vocabularyCompletion(completions, captionSuggestions)]
        : []),
    ],
    [
      searchQuery,
      searchRegex,
      highlightTerms,
      placeholderTokens,
      completions,
      captionSuggestions,
      json,
      ideogram,
      aspect,
      widgets,
      activeElement,
    ],
  );

  return (
    <CodeMirrorEditor
      language={json ? "json" : "plaintext"}
      className={classNames(
        "code-editor--caption",
        saveState !== "idle" && `code-editor--${saveState}`,
        className,
      )}
      value={value}
      onChange={onChange}
      onBlur={handleBlur}
      extensions={extensions}
      spellcheck={captionSpellcheck && !json}
      spellcheckLanguage={captionSpellcheckLanguage}
      {...props}
    />
  );
}
