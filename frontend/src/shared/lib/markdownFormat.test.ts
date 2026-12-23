import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  clearMarkdown,
  markdownFormatsAt,
  toggleMarkdown,
  type MarkdownFormat,
} from "./markdownFormat";

vi.unmock("@codemirror/state");
vi.unmock("@codemirror/view");
vi.unmock("@codemirror/lang-markdown");

const views: EditorView[] = [];

/** `text` holds the selection between two `|`, or the cursor at one. */
function open(text: string): EditorView {
  const [before, inside, after] = text.split("|");
  const cursor = after === undefined;
  const view = new EditorView({
    state: EditorState.create({
      doc: before + inside + (after ?? ""),
      selection: { anchor: before.length, head: before.length + (cursor ? 0 : inside.length) },
      extensions: [markdown({ base: markdownLanguage })],
    }),
    parent: document.body,
  });
  views.push(view);
  return view;
}

/** The text with its selection marked the same way. */
function shown(view: EditorView): string {
  const { from, to, empty } = view.state.selection.main;
  const text = view.state.doc.toString();
  return empty
    ? `${text.slice(0, from)}|${text.slice(from)}`
    : `${text.slice(0, from)}|${text.slice(from, to)}|${text.slice(to)}`;
}

function toggled(text: string, format: MarkdownFormat): string {
  const view = open(text);
  toggleMarkdown(view, format);
  return shown(view);
}

afterEach(() => {
  views.splice(0).forEach((view) => view.destroy());
});

describe("toggleMarkdown", () => {
  it.each([
    ["bold", "**"],
    ["italic", "*"],
    ["strikethrough", "~~"],
    ["code", "`"],
  ] as const)("puts %s around the selection and takes it off again", (format, mark) => {
    const view = open("a |quiet| lake");

    toggleMarkdown(view, format);
    expect(shown(view)).toBe(`a ${mark}|quiet|${mark} lake`);
    toggleMarkdown(view, format);
    expect(shown(view)).toBe("a |quiet| lake");
  });

  it("formats the word at the cursor, and leaves out the spaces of a selection", () => {
    expect(toggled("a qu|iet lake", "bold")).toBe("a **qu|iet** lake");
    expect(toggled("a | quiet | lake", "bold")).toBe("a | **quiet** | lake");
    expect(toggled("a |", "bold")).toBe("a **|**");
  });

  it("keeps heading and list marks in front of the formatted text", () => {
    expect(toggled("|# Subject", "bold")).toBe("# **|Subject**");
    const view = open("|# Subject\n\n- sky\n- lake|");

    toggleMarkdown(view, "bold");
    expect(view.state.doc.toString()).toBe("# **Subject**\n\n- **sky**\n- **lake**");
    toggleMarkdown(view, "bold");
    expect(view.state.doc.toString()).toBe("# Subject\n\n- sky\n- lake");
  });

  it("turns lines into a heading, another level, and back", () => {
    expect(toggled("Sub|ject", "heading1")).toBe("# Sub|ject");
    expect(toggled("# Sub|ject", "heading2")).toBe("## Sub|ject");
    expect(toggled("## Sub|ject", "heading2")).toBe("Sub|ject");
  });

  it("numbers the written lines of a selection and swaps one list for the other", () => {
    const view = open("|sky\n\nlake|\nshore");

    toggleMarkdown(view, "numbers");
    expect(view.state.doc.toString()).toBe("1. sky\n\n2. lake\nshore");
    toggleMarkdown(view, "bullets");
    expect(view.state.doc.toString()).toBe("- sky\n\n- lake\nshore");
    toggleMarkdown(view, "bullets");
    expect(view.state.doc.toString()).toBe("sky\n\nlake\nshore");
  });

  it("leaves out the line a selection only ends in front of", () => {
    expect(toggled("|sky\n|lake", "bullets")).toBe("- |sky\n|lake");
  });

  it("quotes lines around what they already are", () => {
    expect(toggled("|- sky\nlake|", "quote").replaceAll("|", "")).toBe("> - sky\n> lake");
    expect(toggled("|> - sky\n> lake|", "quote").replaceAll("|", "")).toBe("- sky\nlake");
  });

  it("links the selection, with the address ready to be typed over", () => {
    expect(toggled("see |the guide|", "link")).toBe("see [the guide](|https://|)");
  });

  it("takes a link off again, whole or partly selected, and leaves pictures alone", () => {
    expect(toggled("see [the| guide|](https://example.com) here", "link")).toBe(
      "see the| guide| here",
    );
    expect(toggled("|![a](https://example.com/a.png) [b](https://example.com)|", "link")).toBe(
      "|![a](https://example.com/a.png) b|",
    );
  });
});

describe("clearMarkdown", () => {
  it("leaves the plain text of the selected lines", () => {
    const view = open("|# **Bold** title\n- a [link](https://example.com) and `code`|\n- kept");

    clearMarkdown(view);

    expect(view.state.doc.toString()).toBe("Bold title\na link and code\n- kept");
  });

  it("clears the whole line at the cursor", () => {
    const view = open("## A ~~very~~ *quiet* la|ke");

    clearMarkdown(view);

    expect(view.state.doc.toString()).toBe("A very quiet lake");
  });
});

describe("markdownFormatsAt", () => {
  it.each([
    ["## A **bo|ld** word", ["heading2", "bold"]],
    ["> 1. `co|de`", ["quote", "numbers", "code"]],
    ["- [li|nk](https://example.com)", ["bullets", "link"]],
    ["**bold** and pl|ain", []],
    ["|# **Subject**|", ["heading1", "bold"]],
    ["|**bold** and plain|", []],
    ["|plain\n- listed|", []],
    ["|- listed\n\n- too|", ["bullets"]],
    ["|see [a](https://example.com) now|", ["link"]],
  ])("knows what the cursor stands in: %s", (text, formats) => {
    expect([...markdownFormatsAt(open(text).state)].sort()).toEqual([...formats].sort());
  });
});
