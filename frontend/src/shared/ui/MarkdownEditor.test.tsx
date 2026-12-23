import { EditorView } from "@codemirror/view";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import { MarkdownEditor } from "./MarkdownEditor";

vi.unmock("@uiw/react-codemirror");
vi.unmock("@codemirror/state");
vi.unmock("@codemirror/view");
vi.unmock("@codemirror/lang-markdown");
vi.unmock("@codemirror/search");

function renderEditor(value: string, editable = true) {
  const onChange = vi.fn<(value: string) => void>();
  const { container } = render(
    <MarkdownEditor value={value} aria-label="Prompt" editable={editable} onChange={onChange} />,
  );
  const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-content")!)!;
  return { view, onChange, bar: screen.getByRole("toolbar", { name: "Formatting" }) };
}

const button = (name: string) => screen.getByRole("button", { name });

describe("MarkdownEditor", () => {
  it("formats the text and shows what the cursor stands in", async () => {
    const { view, onChange } = renderEditor("A quiet lake");
    act(() => {
      view.focus();
      view.dispatch({ selection: { anchor: 2, head: 7 } });
    });
    expect(button("Bold")).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(button("Bold"));

    expect(onChange).toHaveBeenLastCalledWith("A **quiet** lake");
    await waitFor(() => expect(button("Bold")).toHaveAttribute("aria-pressed", "true"));
    fireEvent.click(button("Bold"));
    expect(onChange).toHaveBeenLastCalledWith("A quiet lake");
  });

  it("marks nothing before the cursor is in the text", () => {
    renderEditor("# Caption instructions");
    expect(button("Heading 1")).toHaveAttribute("aria-pressed", "false");
  });

  it("keeps the selection when a button is pressed", () => {
    renderEditor("word");
    // A prevented mousedown leaves the focus in the text.
    expect(fireEvent.mouseDown(button("Bold"))).toBe(false);
  });

  it("is one stop for Tab, with the arrows moving inside", async () => {
    const user = userEvent.setup();
    const { bar } = renderEditor("word");
    const buttons = within(bar).getAllByRole("button");

    await user.tab();
    expect(buttons[0]).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(buttons[1]).toHaveFocus();
    await user.keyboard("{End}");
    expect(button("Remove formatting")).toHaveFocus();
    await user.tab();
    expect(bar).not.toContainElement(document.activeElement as HTMLElement);
  });

  it("stands still while the text cannot be edited", () => {
    const { bar } = renderEditor("word", false);
    for (const entry of within(bar).getAllByRole("button")) expect(entry).toBeDisabled();
  });
});
