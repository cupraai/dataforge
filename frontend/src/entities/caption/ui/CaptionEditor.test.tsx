import { startCompletion } from "@codemirror/autocomplete";
import { EditorView } from "@codemirror/view";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  DEFAULT_EDITOR_OPTIONS,
  EditorOptionsContext,
  type EditorOptions,
} from "@/entities/preferences/editorPreferences";
import { CaptionEditor } from "./CaptionEditor";
import { CodeMirrorEditor } from "@/entities/caption/editor/CodeMirrorEditor";
import { DialogShell } from "@/shared/ui/DialogShell";

// The real editor renders the attributes and gutters these tests read.
vi.unmock("@uiw/react-codemirror");
vi.unmock("@codemirror/state");
vi.unmock("@codemirror/view");
vi.unmock("@codemirror/lang-markdown");
vi.unmock("@codemirror/search");

function renderWithOptions(element: React.ReactElement, options: Partial<EditorOptions> = {}) {
  return render(
    <EditorOptionsContext value={{ ...DEFAULT_EDITOR_OPTIONS, ...options }}>
      {element}
    </EditorOptionsContext>,
  );
}

function content(container: HTMLElement): HTMLElement {
  const element = container.querySelector<HTMLElement>(".cm-content");
  if (!element) throw new Error("editor content not rendered");
  return element;
}

describe("CaptionEditor", () => {
  it("Escape dismisses completions before cancelling the enclosing dialog", async () => {
    const onClose = vi.fn<() => void>();
    renderWithOptions(
      <DialogShell block="test-dialog" label="Edit caption" onClose={onClose}>
        <CaptionEditor
          aria-label="Caption"
          value="har"
          completions={[{ label: "harbour", count: 1, kind: "word" }]}
          onChange={() => {}}
        />
      </DialogShell>,
    );
    const input = screen.getByRole("textbox", { name: "Caption" });
    const view = EditorView.findFromDOM(input)!;
    // jsdom has no text-range layout; completion behavior needs no cursor geometry.
    vi.spyOn(view, "coordsAtPos").mockReturnValue({ left: 0, right: 0, top: 0, bottom: 0 });
    act(() => {
      view.dispatch({ selection: { anchor: 3 } });
      startCompletion(view);
    });
    await screen.findByRole("listbox");

    const escape = new KeyboardEvent("keydown", {
      key: "Escape",
      code: "Escape",
      bubbles: true,
      cancelable: true,
    });
    fireEvent(input, escape);
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
    expect(escape.defaultPrevented).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("checks spelling in the chosen language, with wrapped lines and no numbers by default", () => {
    const { container } = renderWithOptions(
      <CaptionEditor value="A red fox" onChange={vi.fn<(value: string) => void>()} />,
      { captionSpellcheckLanguage: "de" },
    );

    expect(content(container)).toHaveAttribute("spellcheck", "true");
    expect(content(container)).toHaveAttribute("lang", "de");
    expect(content(container)).toHaveClass("cm-lineWrapping");
    expect(container.querySelector(".cm-gutters")).toBeNull();
  });

  it("numbers the lines when asked", () => {
    const { container } = renderWithOptions(
      <CaptionEditor value="A red fox" onChange={vi.fn<(value: string) => void>()} />,
      { lineNumbers: true },
    );

    expect(container.querySelector(".cm-lineNumbers")).toBeInTheDocument();
  });

  it("lets callers disable line numbers and JSON folding regardless of global options", () => {
    const { container } = renderWithOptions(
      <CodeMirrorEditor
        language="json"
        value={'{\n  "a": 1\n}'}
        lineNumbers={false}
        folding={false}
        onChange={vi.fn<(value: string) => void>()}
      />,
      { lineNumbers: true },
    );

    expect(container.querySelector(".cm-gutters")).toBeNull();
    expect(container.querySelector(".cm-lineNumbers")).toBeNull();
    expect(container.querySelector(".cm-foldGutter")).toBeNull();
  });

  it("turns spelling and wrapping off when asked", () => {
    const { container } = renderWithOptions(
      <CaptionEditor value="A red fox" onChange={vi.fn<(value: string) => void>()} />,
      { captionSpellcheck: false, lineWrap: false },
    );

    expect(content(container)).toHaveAttribute("spellcheck", "false");
    expect(content(container)).not.toHaveClass("cm-lineWrapping");
  });

  it("leaves other editors' spelling alone", () => {
    const { container } = renderWithOptions(
      <CodeMirrorEditor
        language="markdown"
        value="# Notes"
        onChange={vi.fn<(value: string) => void>()}
      />,
      { captionSpellcheck: false, captionSpellcheckLanguage: "de", lineNumbers: false },
    );

    expect(content(container)).toHaveAttribute("spellcheck", "true");
    expect(content(container)).toHaveAttribute("lang", "en");
    expect(container.querySelector(".cm-lineNumbers")).toBeNull();
  });

  it("applies the id prop to a single element without duplicating it onto .cm-editor", () => {
    const { container } = renderWithOptions(
      <CodeMirrorEditor
        id="gallery-item-caption"
        language="plaintext"
        aria-label="Caption for sunset.png"
        value="A red fox"
        onChange={vi.fn<(value: string) => void>()}
      />,
    );

    const matches = container.querySelectorAll('[id="gallery-item-caption"]');
    expect(matches).toHaveLength(1);
    expect(matches[0]).toHaveClass("code-editor__codemirror");
    expect(container.querySelector(".cm-editor")).not.toHaveAttribute("id");

    // Callers like ComfyPromptField locate the editable surface via document.getElementById(id).
    const host = document.getElementById("gallery-item-caption");
    const editable = host?.querySelector<HTMLElement>("[contenteditable='true']");
    expect(editable).toBe(content(container));
    editable?.focus();
    expect(editable).toHaveFocus();
  });
});
