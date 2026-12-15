import { useCallback, useMemo } from "react";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import type { SaveState } from "@/shared/hooks/useDebouncedSave";
import { classNames } from "@/shared/lib/classNames";
import type { VocabularyEntry } from "@/features/gallery/lib/captionVocabulary";
import { leaveModEnterToHost } from "@/shared/lib/codeEditorCommitKey";
import { vocabularyCompletion } from "@/shared/lib/codeEditorCompletion";
import { ideogramActiveElement, ideogramEditing } from "@/shared/lib/codeEditorIdeogram";
import { ideogramBoxMarkers } from "@/shared/lib/codeEditorIdeogramMarkers";
import { editsAsIdeogram } from "@/shared/lib/ideogramCaption";
import {
  literalMatchHighlight,
  placeholderTokenHighlight,
  queryMatchHighlight,
} from "@/shared/lib/codeEditorQueryHighlight";
import { useEditorOptions } from "@/shared/preferences/editorPreferences";
import { CodeMirrorEditor, type CodeMirrorEditorProps } from "./CodeMirrorEditor";

export type CaptionEditorVariant = "success" | "warning" | "muted";

export type CaptionEditorProps = Omit<
  CodeMirrorEditorProps,
  "language" | "onBlur" | "extensions" | "spellcheck" | "spellcheckLanguage"
> & {
  /** Placeholder / empty-state tone from caption status display. */
  variant?: CaptionEditorVariant;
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
   * is Ideogram's gets colour swatches and key completion.
   */
  json?: boolean;
  /** With `json`: numbers each boxed Ideogram element in its box's colour on the image. */
  boxMarkers?: boolean;
  /** With `boxMarkers`: the element the cursor is in while the editor has focus. */
  onActiveElementChange?: (index: number | null) => void;
};

const NO_HIGHLIGHT_TERMS: readonly string[] = [];
const NO_COMPLETIONS: readonly VocabularyEntry[] = [];

export function CaptionEditor({
  className,
  variant,
  saveState = "idle",
  searchQuery = "",
  searchRegex = false,
  highlightTerms = NO_HIGHLIGHT_TERMS,
  placeholderTokens = NO_HIGHLIGHT_TERMS,
  completions = NO_COMPLETIONS,
  json = false,
  boxMarkers = false,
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
    () => ideogramActiveElement(onActiveElementRef),
    [onActiveElementRef],
  );

  const extensions = useMemo(
    () => [
      leaveModEnterToHost,
      queryMatchHighlight(searchQuery, searchRegex),
      literalMatchHighlight(highlightTerms),
      placeholderTokenHighlight(placeholderTokens),
      ideogram ? ideogramEditing : [],
      json && boxMarkers ? [ideogramBoxMarkers, activeElement] : [],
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
      boxMarkers,
      activeElement,
    ],
  );

  return (
    <CodeMirrorEditor
      language={json ? "json" : "plaintext"}
      className={classNames(
        "code-editor--caption",
        variant && `code-editor--${variant}`,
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
