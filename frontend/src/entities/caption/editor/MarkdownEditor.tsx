import { EditorView } from "@codemirror/view";
import type { ReactCodeMirrorRef } from "@uiw/react-codemirror";
import { useMemo, useRef, useState, type Ref } from "react";
import { useRovingToolbar } from "@/shared/hooks/useRovingToolbar";
import {
  iconBold,
  iconCode,
  iconHeading1,
  iconHeading2,
  iconHeading3,
  iconItalic,
  iconLink,
  iconList,
  iconListOrdered,
  iconQuote,
  iconRemoveFormatting,
  iconStrikethrough,
  type AppIcon,
} from "@/shared/icons";
import {
  clearMarkdown,
  markdownFormatsAt,
  toggleMarkdown,
  type MarkdownFormat,
} from "@/entities/caption/editor/markdownFormat";
import { CodeMirrorEditor, type CodeMirrorEditorProps } from "./CodeMirrorEditor";
import { IconButton } from "@/shared/ui/IconButton";

interface FormatButton {
  /** Null clears every format. */
  format: MarkdownFormat | null;
  icon: AppIcon;
  label: string;
}

const GROUPS: readonly (readonly FormatButton[])[] = [
  [
    { format: "heading1", icon: iconHeading1, label: "Heading 1" },
    { format: "heading2", icon: iconHeading2, label: "Heading 2" },
    { format: "heading3", icon: iconHeading3, label: "Heading 3" },
  ],
  [
    { format: "bold", icon: iconBold, label: "Bold" },
    { format: "italic", icon: iconItalic, label: "Italic" },
    { format: "strikethrough", icon: iconStrikethrough, label: "Strikethrough" },
    { format: "code", icon: iconCode, label: "Code" },
  ],
  [
    { format: "bullets", icon: iconList, label: "Bulleted list" },
    { format: "numbers", icon: iconListOrdered, label: "Numbered list" },
    { format: "quote", icon: iconQuote, label: "Quote" },
  ],
  [
    { format: "link", icon: iconLink, label: "Link" },
    { format: null, icon: iconRemoveFormatting, label: "Remove formatting" },
  ],
];
const BUTTONS = GROUPS.flat();

const NO_FORMATS: ReadonlySet<MarkdownFormat> = new Set();

function sameFormats(a: ReadonlySet<MarkdownFormat>, b: ReadonlySet<MarkdownFormat>): boolean {
  return a.size === b.size && [...a].every((format) => b.has(format));
}

type MarkdownEditorProps = Omit<CodeMirrorEditorProps, "language" | "extensions"> & {
  ref?: Ref<ReactCodeMirrorRef>;
};

/** A Markdown text under a row of formatting buttons, which show what the cursor stands in. */
export function MarkdownEditor({ ref, editable = true, ...props }: MarkdownEditorProps) {
  const editorRef = useRef<ReactCodeMirrorRef | null>(null);
  const [formats, setFormats] = useState(NO_FORMATS);
  const toolbar = useRovingToolbar(BUTTONS.length);

  const extensions = useMemo(
    () => [
      EditorView.updateListener.of(({ view, state, docChanged, selectionSet, focusChanged }) => {
        // Nobody has put the cursor anywhere yet while the text is only being read.
        if (!view.hasFocus || !(docChanged || selectionSet || focusChanged)) return;
        const next = markdownFormatsAt(state);
        setFormats((current) => (sameFormats(current, next) ? current : next));
      }),
    ],
    [],
  );

  const run = (format: MarkdownFormat | null) => {
    const view = editorRef.current?.view;
    if (!view) return;
    if (format) toggleMarkdown(view, format);
    else clearMarkdown(view);
  };

  return (
    <div className="markdown-editor">
      {/* oxlint-disable-next-line
          jsx-a11y/interactive-supports-focus
          -- roving tabindex; the buttons take focus */}
      <div
        className="markdown-editor__bar"
        role="toolbar"
        aria-label="Formatting"
        onKeyDown={toolbar.onKeyDown}
        // A press must not take the focus, and with it the selection, out of the text.
        onMouseDown={(event) => event.preventDefault()}
      >
        {GROUPS.map((group) => (
          <span key={group[0].label} className="markdown-editor__group">
            {group.map(({ format, icon, label }) => (
              <IconButton
                key={label}
                {...toolbar.buttonProps(BUTTONS.findIndex((button) => button.label === label))}
                icon={icon}
                label={label}
                size="xs"
                variant="ghost"
                pressed={format ? formats.has(format) : undefined}
                disabled={!editable}
                onClick={() => run(format)}
              />
            ))}
          </span>
        ))}
      </div>
      <CodeMirrorEditor
        {...props}
        ref={(instance) => {
          editorRef.current = instance;
          if (typeof ref === "function") ref(instance);
          else if (ref) ref.current = instance;
        }}
        language="markdown"
        editable={editable}
        extensions={extensions}
      />
    </div>
  );
}
