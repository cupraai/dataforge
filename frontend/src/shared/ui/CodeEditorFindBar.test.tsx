import { openSearchPanel } from "@codemirror/search";
import { EditorView } from "@codemirror/view";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { CodeMirrorEditor } from "./CodeMirrorEditor";

vi.unmock("@uiw/react-codemirror");
vi.unmock("@codemirror/state");
vi.unmock("@codemirror/view");
vi.unmock("@codemirror/search");

function Editor({ text, editable }: { text: string; editable: boolean }) {
  const [value, setValue] = useState(text);
  return (
    <CodeMirrorEditor
      language="plaintext"
      aria-label="Caption"
      value={value}
      editable={editable}
      onChange={setValue}
    />
  );
}

async function openFindBar(text: string, editable = true) {
  const { container } = render(<Editor text={text} editable={editable} />);
  const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-content")!)!;
  act(() => {
    openSearchPanel(view);
  });
  const bar = await screen.findByRole("search", { name: "Find in this text" });
  return { view, bar, field: within(bar).getByRole("textbox", { name: "Find" }) };
}

const status = (bar: HTMLElement) => within(bar).getByRole("status").textContent;

describe("CodeEditorFindBar", () => {
  it("counts the matches and steps through them, around the end", async () => {
    const user = userEvent.setup();
    const { view, bar, field } = await openFindBar("A lake, a Lake and a lakeside.");
    expect(field).toHaveFocus();

    await user.type(field, "lake");
    await waitFor(() => expect(status(bar)).toBe("1 of 3"));
    expect(view.state.selection.main).toMatchObject({ from: 2, to: 6 });

    await user.keyboard("{Enter}");
    await waitFor(() => expect(status(bar)).toBe("2 of 3"));
    await user.keyboard("{Shift>}{Enter}{Enter}{/Shift}");
    await waitFor(() => expect(status(bar)).toBe("3 of 3"));
  });

  it("narrows by case, whole words and patterns", async () => {
    const user = userEvent.setup();
    const { bar, field } = await openFindBar("A lake, a Lake and a lakeside.");
    await user.type(field, "lake");

    await user.click(within(bar).getByRole("button", { name: "Match case" }));
    await waitFor(() => expect(status(bar)).toBe("1 of 2"));
    await user.click(within(bar).getByRole("button", { name: "Whole word" }));
    await waitFor(() => expect(status(bar)).toBe("1 of 1"));

    await user.click(within(bar).getByRole("button", { name: "Regular expression" }));
    await user.clear(field);
    await user.type(field, "(");
    await waitFor(() => expect(status(bar)).toBe("Not a pattern"));
    await user.clear(field);
    await user.type(field, "x+");
    await waitFor(() => expect(status(bar)).toBe("None"));
  });

  it("replaces one match or all of them", async () => {
    const user = userEvent.setup();
    const { view, bar, field } = await openFindBar("lake lake lake");
    await user.type(field, "lake");
    await user.type(within(bar).getByRole("textbox", { name: "Replace with" }), "sea");

    await user.click(within(bar).getByRole("button", { name: "Replace" }));
    await waitFor(() => expect(view.state.doc.toString()).toBe("sea lake lake"));

    await user.click(within(bar).getByRole("button", { name: "All" }));
    expect(view.state.doc.toString()).toBe("sea sea sea");
    await waitFor(() => expect(status(bar)).toBe("2 replaced"));
  });

  it("closes alone on Escape and leaves the match selected", async () => {
    const user = userEvent.setup();
    const { view, field } = await openFindBar("A calm lake.");
    const onEscape = vi.fn<() => void>();
    window.addEventListener("keydown", onEscape);
    await user.type(field, "calm");
    onEscape.mockClear();

    await user.keyboard("{Escape}");

    await waitFor(() => expect(screen.queryByRole("search")).not.toBeInTheDocument());
    expect(view.state.selection.main).toMatchObject({ from: 2, to: 6 });
    expect(onEscape).not.toHaveBeenCalled();
    window.removeEventListener("keydown", onEscape);
  });

  it("has nothing to replace with in a text that cannot be edited", async () => {
    const { bar } = await openFindBar("A calm lake.", false);

    expect(within(bar).queryByRole("textbox", { name: "Replace with" })).not.toBeInTheDocument();
  });
});
