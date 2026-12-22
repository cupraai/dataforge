import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { tags, type Tag } from "@lezer/highlight";
import { yamlScalarHighlight } from "./codeEditorYamlScalars";

export type CodeEditorLanguage = "markdown" | "yaml" | "json" | "plaintext";

// Palette lives in the theme tokens, so the editor follows light and dark.
const mkpBright = "var(--code-bright)";
const mkpYellow = "var(--code-yellow)";
const mkpOrange = "var(--code-orange)";
const mkpPink = "var(--code-pink)";
const mkpGreen = "var(--code-green)";
const mkpCyan = "var(--code-cyan)";
const mkpPurple = "var(--code-purple)";
const mkpMuted = "var(--code-muted)";

const markdownHighlightStyle = HighlightStyle.define([
  { tag: tags.heading, color: mkpYellow, fontWeight: "bold" },
  { tag: tags.strong, color: mkpBright, fontWeight: "bold" },
  { tag: tags.emphasis, color: mkpGreen, fontStyle: "italic" },
  { tag: tags.strikethrough, color: mkpMuted, textDecoration: "line-through" },
  { tag: tags.monospace, color: mkpPink },
  { tag: tags.url, color: mkpCyan, textDecoration: "underline" },
  { tag: tags.link, color: mkpCyan },
  { tag: tags.quote, color: mkpBright },
  { tag: tags.contentSeparator, color: mkpPurple },
  { tag: tags.processingInstruction, color: mkpPurple },
  { tag: tags.keyword, color: mkpPurple },
  { tag: tags.comment, color: mkpMuted },
  { tag: tags.punctuation, color: mkpOrange },
]);

// Data (YAML templates, JSON captions) is mostly read: keys cool, values warm, the rest recedes.
const dataHighlightStyle = HighlightStyle.define([
  { tag: tags.propertyName, color: mkpCyan },
  { tag: tags.string, color: mkpGreen },
  { tag: tags.number, color: mkpOrange },
  { tag: tags.bool, color: mkpPurple },
  { tag: tags.null, color: mkpPink },
  { tag: tags.keyword, color: mkpPurple },
  { tag: tags.atom, color: mkpPurple },
  { tag: tags.meta, color: mkpMuted },
  { tag: tags.separator, color: mkpMuted },
  { tag: tags.punctuation, color: mkpMuted },
  { tag: tags.comment, color: mkpMuted },
  { tag: tags.invalid, color: mkpPink },
]);

function yamlClass(tag: Tag): string {
  return dataHighlightStyle.style([tag]) ?? "";
}

const highlightByLanguage: Partial<Record<CodeEditorLanguage, Extension>> = {
  markdown: syntaxHighlighting(markdownHighlightStyle),
  json: syntaxHighlighting(dataHighlightStyle),
  yaml: [
    syntaxHighlighting(dataHighlightStyle),
    yamlScalarHighlight({
      bool: yamlClass(tags.bool),
      int: yamlClass(tags.number),
      float: yamlClass(tags.number),
      null: yamlClass(tags.null),
      string: yamlClass(tags.string),
    }),
  ],
};

const quietMarkdownHighlightStyle = HighlightStyle.define([
  { tag: tags.heading, color: "var(--text)", fontWeight: "600" },
  { tag: tags.strong, color: "var(--text)", fontWeight: "600" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.comment, color: "var(--text-subtle)" },
  { tag: tags.processingInstruction, color: "var(--text-subtle)" },
]);

const quietYamlHighlightStyle = HighlightStyle.define([
  { tag: tags.propertyName, color: "var(--accent-ink)", fontWeight: "500" },
  { tag: tags.string, color: "var(--text)" },
  { tag: tags.number, color: "var(--text)" },
  { tag: tags.bool, color: "var(--text)" },
  { tag: tags.null, color: "var(--text)" },
  { tag: tags.comment, color: "var(--text-subtle)" },
  { tag: tags.punctuation, color: "var(--text-subtle)" },
]);

const quietHighlightByLanguage: Partial<Record<CodeEditorLanguage, Extension>> = {
  markdown: syntaxHighlighting(quietMarkdownHighlightStyle),
  yaml: syntaxHighlighting(quietYamlHighlightStyle),
};

/** Stable syntax-highlight extension for the given language (chrome is SCSS). */
export function getCodeEditorHighlightExtension(
  language: CodeEditorLanguage,
  quiet = false,
): Extension {
  if (quiet) return quietHighlightByLanguage[language] ?? [];
  return highlightByLanguage[language] ?? [];
}
