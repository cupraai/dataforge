import { closeCompletion, completionStatus } from "@codemirror/autocomplete";
import { json } from "@codemirror/lang-json";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { yaml } from "@codemirror/lang-yaml";
import { foldGutter } from "@codemirror/language";
import { search } from "@codemirror/search";
import type { EditorState, Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { ReactCodeMirrorRef } from "@uiw/react-codemirror";
import CodeMirror from "@uiw/react-codemirror";
import {
  forwardRef,
  useCallback,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { createPortal } from "react-dom";
import { classNames } from "@/shared/lib/classNames";
import { closeCodeEditorSearchPanel } from "@/shared/lib/codeEditorSearch";
import { useEditorOptions } from "@/entities/preferences/editorPreferences";
import {
  getCodeEditorHighlightExtension,
  type CodeEditorLanguage,
} from "@/entities/caption/editor/codeEditorTheme";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import { CodeEditorFindBar } from "@/entities/caption/editor/CodeEditorFindBar";

const CODE_MIRROR_BASIC_SETUP = {
  lineNumbers: false,
  foldGutter: false,
  highlightActiveLine: false,
  highlightActiveLineGutter: false,
  dropCursor: false,
  indentOnInput: false,
  bracketMatching: false,
  closeBrackets: false,
  autocompletion: false,
} as const;

// Its own markers: the default ones are glyphs the editor font may lack, with a title tooltip.
const bracketFolding = foldGutter({
  markerDOM(open) {
    const marker = document.createElement("span");
    marker.className = open ? "cm-fold-marker" : "cm-fold-marker cm-fold-marker--folded";
    return marker;
  },
});

function languageExtension(language: CodeEditorLanguage): Extension {
  if (language === "markdown") return markdown({ base: markdownLanguage });
  if (language === "yaml") return yaml();
  if (language === "json") return json();
  return [];
}

/**
 * A gutter click, such as a fold, would focus CodeMirror's scroller, which it makes focusable; the
 * fold itself runs on click, which this leaves alone.
 */
function keepGutterClickUnfocused(event: MouseEvent<HTMLDivElement>) {
  if (event.target instanceof Element && event.target.closest(".cm-gutters")) {
    event.preventDefault();
  }
}

function focusAtEnd(view: EditorView) {
  view.focus();
  view.dispatch({ selection: { anchor: view.state.doc.length } });
}

export interface CodeMirrorEditorProps {
  language: CodeEditorLanguage;
  id?: string;
  value: string;
  placeholder?: string;
  className?: string;
  editable?: boolean;
  /** False keeps a read-only view out of the tab order and unfocused by clicks. */
  focusable?: boolean;
  /** Focus the editor once it exists, with the cursor at the end of the text. */
  autoFocus?: boolean;
  /** Override the editor preference when a field should never show line numbers. */
  lineNumbers?: boolean;
  /** Override whether code folding gutters and fold shortcuts are active. */
  folding?: boolean;
  /** False leaves undo/redo keys to a host that manages its own history (such as Studio). */
  history?: boolean;
  /** False lets Tab move focus out of the editor instead of inserting indentation. */
  indentWithTab?: boolean;
  /** Extra DOM attributes applied directly to `.cm-content`. Memoize when passed. */
  contentAttributes?: Readonly<Record<string, string>>;
  /** Extra extensions merged after the built-in language/search setup. */
  extensions?: Extension[];
  /** Defaults to on, in English, for Markdown and plain text. */
  spellcheck?: boolean;
  spellcheckLanguage?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
  onChange: (value: string) => void;
  onBlur?: () => void;
}

export const CodeMirrorEditor = forwardRef<ReactCodeMirrorRef, CodeMirrorEditorProps>(
  function CodeMirrorEditor(
    {
      language,
      id,
      value,
      placeholder,
      className,
      editable = true,
      focusable = true,
      autoFocus = false,
      lineNumbers: lineNumbersOverride,
      folding: foldingOverride,
      history = true,
      indentWithTab = true,
      contentAttributes,
      extensions: extraExtensions,
      spellcheck = language === "markdown" || language === "plaintext",
      spellcheckLanguage = "en",
      "aria-label": ariaLabel,
      "aria-describedby": ariaDescribedBy,
      "aria-invalid": ariaInvalid,
      onChange,
      onBlur,
    },
    ref,
  ) {
    // A stable onChange: a new one reconfigures the state and closes Ctrl+F search.
    const rootRef = useRef<HTMLDivElement>(null);
    const viewRef = useRef<EditorView | null>(null);
    const onChangeRef = useLatestRef(onChange);
    const handleChange = useCallback(
      (next: string) => {
        onChangeRef.current(next);
      },
      [onChangeRef],
    );

    const { lineWrap, lineNumbers: preferredLineNumbers } = useEditorOptions();
    const showLineNumbers = lineNumbersOverride ?? preferredLineNumbers;
    // Hand-typed JSON needs its brackets kept in pairs and folds; prose and templates do not.
    const brackets = language === "json";
    const showFolding = foldingOverride ?? brackets;
    const basicSetup = useMemo(
      () => ({
        ...CODE_MIRROR_BASIC_SETUP,
        lineNumbers: showLineNumbers,
        bracketMatching: brackets,
        closeBrackets: brackets,
        closeBracketsKeymap: brackets,
        foldKeymap: showFolding,
        history,
        historyKeymap: history,
      }),
      [brackets, history, showFolding, showLineNumbers],
    );

    const onBlurRef = useLatestRef(onBlur);

    // CodeMirror opens and closes the bar and keeps its place below the text; React draws it.
    const [find, setFind] = useState<{
      host: HTMLElement;
      view: EditorView;
      state: EditorState;
    } | null>(null);
    const findBar = useMemo(
      () =>
        search({
          literal: true,
          createPanel: (view) => {
            const host = document.createElement("div");
            return {
              dom: host,
              mount: () => setFind({ host, view, state: view.state }),
              update: ({ state }) => setFind((open) => open && { ...open, state }),
              destroy: () => setFind(null),
            };
          },
        }),
      [],
    );

    // First Escape dismisses a completion list or the find panel; host dialogs must not see it.
    const handleKeyDownCapture = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key !== "Escape") return;

      const view = viewRef.current;
      if (view && completionStatus(view.state) !== null) {
        closeCompletion(view);
        event.preventDefault();
        event.stopPropagation();
        return;
      }

      if (!closeCodeEditorSearchPanel(rootRef.current)) return;
      event.preventDefault();
      event.stopPropagation();
    }, []);

    const handleBlur = useCallback(
      (event: FocusEvent<HTMLDivElement>) => {
        const next = event.relatedTarget;
        if (next instanceof Node && event.currentTarget.contains(next)) return;
        onBlurRef.current?.();
      },
      [onBlurRef],
    );

    const extensions = useMemo(() => {
      const attrs: Record<string, string> = focusable ? { tabindex: "0" } : {};
      if (spellcheck) {
        attrs.spellcheck = "true";
        attrs.lang = spellcheckLanguage;
      } else {
        attrs.spellcheck = "false";
      }
      if (ariaLabel) {
        attrs["aria-label"] = ariaLabel;
      }
      if (ariaDescribedBy) {
        attrs["aria-describedby"] = ariaDescribedBy;
      }
      if (ariaInvalid) {
        attrs["aria-invalid"] = "true";
      }
      if (contentAttributes) {
        Object.assign(attrs, contentAttributes);
      }

      // search() must be permanent config; basicSetup only adds the keymap.
      return [
        languageExtension(language),
        showFolding ? bracketFolding : [],
        getCodeEditorHighlightExtension(language),
        findBar,
        lineWrap ? EditorView.lineWrapping : [],
        EditorView.contentAttributes.of(attrs),
        EditorView.domEventHandlers({
          wheel(event) {
            event.stopPropagation();
            return false;
          },
        }),
        ...(extraExtensions ?? []),
      ];
    }, [
      ariaDescribedBy,
      ariaInvalid,
      ariaLabel,
      contentAttributes,
      extraExtensions,
      findBar,
      focusable,
      language,
      lineWrap,
      showFolding,
      spellcheck,
      spellcheckLanguage,
    ]);

    return (
      <div
        ref={rootRef}
        className={classNames("code-editor", className)}
        data-scroll-lock-allow
        onKeyDownCapture={handleKeyDownCapture}
        onMouseDownCapture={focusable ? undefined : keepGutterClickUnfocused}
        onBlur={handleBlur}
      >
        <CodeMirror
          ref={(instance) => {
            viewRef.current = instance?.view ?? null;
            if (typeof ref === "function") ref(instance);
            else if (ref) ref.current = instance;
          }}
          id={id}
          className="code-editor__codemirror"
          value={value}
          placeholder={placeholder}
          aria-label={ariaLabel}
          aria-describedby={ariaDescribedBy}
          aria-invalid={ariaInvalid || undefined}
          editable={editable}
          indentWithTab={indentWithTab}
          extensions={extensions}
          onCreateEditor={autoFocus ? focusAtEnd : undefined}
          theme="none"
          basicSetup={basicSetup}
          onChange={handleChange}
        />
        {find &&
          createPortal(
            <CodeEditorFindBar view={find.view} state={find.state} editable={editable} />,
            find.host,
          )}
      </div>
    );
  },
);
