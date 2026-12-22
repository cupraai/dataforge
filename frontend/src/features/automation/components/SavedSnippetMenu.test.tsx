import { useRef, useState } from "react";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithQueryClient } from "@/test/queryClient";
import { appendSnippet } from "@/features/automation/lib/appendSnippet";
import { SavedSnippetMenu } from "./SavedSnippetMenu";

let requestsTo: ReturnType<typeof installMockBackend>["requestsTo"];

function SnippetHost({ initialText = "" }: { initialText?: string }) {
  const [text, setText] = useState(initialText);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  return (
    <div>
      <label htmlFor="snippet-instruction">Instruction</label>
      <SavedSnippetMenu
        book="instructions"
        text={text}
        onInsert={(snippet) => {
          setText((current) => appendSnippet(current, snippet));
          inputRef.current?.focus();
        }}
      />
      <textarea
        ref={inputRef}
        id="snippet-instruction"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
    </div>
  );
}

function renderHost(instruction = "") {
  renderWithQueryClient(<SnippetHost initialText={instruction} />);
}

function instructionField() {
  return screen.getByLabelText<HTMLTextAreaElement>("Instruction");
}

async function openPanel(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Saved" }));
  return screen.findByRole("dialog", { name: "Saved instructions" });
}

describe("appendSnippet", () => {
  it("fills an empty field and appends after a blank line otherwise", () => {
    expect(appendSnippet("  \n", "Use present tense.")).toBe("Use present tense.");
    expect(appendSnippet("Name colors.\n", "Use present tense.")).toBe(
      "Name colors.\n\nUse present tense.",
    );
  });
});

const EMPTY = "Save an instruction to reuse it here, in any folder.";

async function saveAs(user: ReturnType<typeof userEvent.setup>, panel: HTMLElement, name: string) {
  await user.click(within(panel).getByRole("button", { name: "Save current instruction..." }));
  await user.type(within(panel).getByLabelText("Name for the instruction"), `${name}{Enter}`);
}

describe("SavedSnippetMenu", () => {
  beforeEach(() => {
    ({ requestsTo } = installMockBackend());
  });

  it("saves the typed instruction under a name, then inserts it after other text", async () => {
    const user = userEvent.setup();
    renderHost("  Use present tense.  ");

    let panel = await openPanel(user);
    expect(await within(panel).findByText(EMPTY)).toBeInTheDocument();
    await saveAs(user, panel, "Tense");

    expect(await within(panel).findByRole("button", { name: /^Tense/ })).toBeInTheDocument();
    expect(requestsTo("/api/preferences/snippets/instructions", "PUT")).toHaveLength(1);
    // Saved, the row goes back to its menu item.
    expect(within(panel).queryByLabelText("Name for the instruction")).not.toBeInTheDocument();

    await user.clear(instructionField());
    await user.type(instructionField(), "Name colors.");
    panel = await openPanel(user);
    await user.click(within(panel).getByRole("button", { name: /^Tense/ }));

    expect(instructionField()).toHaveValue("Name colors.\n\nUse present tense.");
    expect(instructionField()).toHaveFocus();
    expect(screen.queryByRole("dialog", { name: "Saved instructions" })).not.toBeInTheDocument();
  });

  it("offers Replace for a name that is already saved, ignoring case", async () => {
    const user = userEvent.setup();
    renderHost("first");
    const panel = await openPanel(user);
    await saveAs(user, panel, "Tense");
    await within(panel).findByRole("button", { name: /^Tense/ });

    await user.click(within(panel).getByRole("button", { name: "Save current instruction..." }));
    await user.type(within(panel).getByLabelText("Name for the instruction"), "tense");

    await user.click(within(panel).getByRole("button", { name: "Replace" }));
    await waitFor(() => expect(within(panel).getAllByRole("listitem")).toHaveLength(1));
    expect(within(panel).getByRole("button", { name: /^tense/ })).toBeInTheDocument();
  });

  it("deletes a saved instruction", async () => {
    const user = userEvent.setup();
    renderHost("Use present tense.");
    const panel = await openPanel(user);
    await saveAs(user, panel, "Tense");

    await user.click(await within(panel).findByRole("button", { name: 'Delete "Tense"' }));

    expect(await within(panel).findByText(EMPTY)).toBeInTheDocument();
    expect(requestsTo("/api/preferences/snippets/instructions?name=Tense", "DELETE")).toHaveLength(
      1,
    );
  });

  it("cannot save without an instruction to save", async () => {
    const user = userEvent.setup();
    renderHost("");
    const panel = await openPanel(user);

    expect(
      within(panel).getByRole("button", { name: "Save current instruction..." }),
    ).toBeDisabled();
  });

  it("Escape leaves naming first, then closes the panel", async () => {
    const user = userEvent.setup();
    renderHost("x");
    const panel = await openPanel(user);
    await user.click(within(panel).getByRole("button", { name: "Save current instruction..." }));

    await user.keyboard("{Escape}");
    expect(within(panel).queryByLabelText("Name for the instruction")).not.toBeInTheDocument();
    await user.keyboard("{Escape}");

    expect(screen.queryByRole("dialog", { name: "Saved instructions" })).not.toBeInTheDocument();
  });
});
