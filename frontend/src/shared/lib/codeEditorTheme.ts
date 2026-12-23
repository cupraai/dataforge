import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { tags } from "@lezer/highlight";

export type CodeEditorLanguage = "markdown" | "yaml" | "json" | "plaintext";

// Two inks and one accent: what stands out is the structure, never the values' types.
const markdownHighlightStyle = HighlightStyle.define([
  { tag: tags.heading, color: "var(--text)", fontWeight: "600" },
  { tag: tags.strong, color: "var(--text)", fontWeight: "600" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: tags.comment, color: "var(--text-subtle)" },
  { tag: tags.processingInstruction, color: "var(--text-subtle)" },
]);

const dataHighlightStyle = HighlightStyle.define([
  { tag: tags.propertyName, color: "var(--accent-ink)" },
  { tag: [tags.string, tags.number, tags.bool, tags.null], color: "var(--text)" },
  { tag: tags.comment, color: "var(--text-subtle)" },
  { tag: [tags.separator, tags.punctuation], color: "var(--text-subtle)" },
]);

const highlightByLanguage: Partial<Record<CodeEditorLanguage, Extension>> = {
  markdown: syntaxHighlighting(markdownHighlightStyle),
  json: syntaxHighlighting(dataHighlightStyle),
  yaml: syntaxHighlighting(dataHighlightStyle),
};

/** Stable syntax-highlight extension for the given language (chrome is SCSS). */
export function getCodeEditorHighlightExtension(language: CodeEditorLanguage): Extension {
  return highlightByLanguage[language] ?? [];
}
