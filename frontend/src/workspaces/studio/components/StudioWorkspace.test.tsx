import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import type { StudioRenderRequest } from "@/shared/types";
import { installMockBackend } from "@/test/mockBackend";
import {
  openStudio,
  orderOf,
  promptsIn,
  STUDIO_FILES,
  STUDIO_PATH,
  STUDIO_REFERENCES,
} from "@/test/openStudio";
import { renderWithProviders } from "@/test/renderWithProviders";
import { scrub } from "@/test/scrub";
import { makePart, makePreset, makePrompt, makeReference, makeTake } from "@/test/studio";
import { StudioWorkspace } from "./StudioWorkspace";

const row = (number: number) =>
  screen.getByRole("article", { name: new RegExp(`^Prompt ${number},`) });
const text = (number: number) => screen.getByRole("combobox", { name: `Prompt ${number}` });
const prompts = () => screen.queryAllByRole("combobox", { name: /^Prompt \d+$/ });
const status = () => screen.getByRole("contentinfo", { name: "Status" });

describe("a project without a prompt", () => {
  it("starts with the one written on its empty page, and what it names", async () => {
    const { user, saved } = await openStudio();

    const first = await screen.findByRole("combobox", { name: "First prompt" });
    expect(screen.getByRole("button", { name: "Add prompt" })).toBeDisabled();
    await user.click(first);
    await user.paste("Dusk. ");
    await user.keyboard("@to");
    expect(screen.getByRole("option", { name: "Tomas" })).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{Enter}");
    expect(first).toHaveValue("Dusk. @Tomas ");
    await user.click(screen.getByRole("button", { name: "Add prompt" }));

    expect(text(1)).toHaveFocus();
    const [prompt] = promptsIn(await saved());
    expect(prompt).toMatchObject({
      text: "Dusk. @Tomas ",
      workflow_id: "w1",
      references: { "Image 1": "tomas" },
    });
  });

  it("takes a list written elsewhere, one prompt per paragraph", async () => {
    const { user, saved } = await openStudio();

    await user.click(await screen.findByRole("button", { name: "Paste a story" }));
    const dialog = screen.getByRole("dialog", { name: "Paste a story" });
    await user.click(within(dialog).getByRole("textbox", { name: "Story or prompts" }));
    await user.paste("@Mara at the quay.\n\nRain, @Storm wind rising.");
    await user.click(within(dialog).getByRole("button", { name: "Add 2 prompts" }));

    expect(prompts().map((field) => (field as HTMLTextAreaElement).value)).toEqual([
      "@Mara at the quay.",
      "Rain, @Storm wind rising.",
    ]);
    expect(within(row(2)).getByRole("button", { name: "Audio 1: Storm wind" })).toBeInTheDocument();
    expect(status()).toHaveTextContent("2 prompts added at the end.");
    expect(promptsIn(await saved())).toHaveLength(2);
  });

  it("builds a storyboard from pasted Markdown with chapters, scenes, and reference tags", async () => {
    const { user, saved } = await openStudio();

    await user.click(await screen.findByRole("button", { name: "Paste a story" }));
    const dialog = screen.getByRole("dialog", { name: "Paste a story" });
    await user.click(within(dialog).getByRole("textbox", { name: "Story or prompts" }));
    await user.paste(
      [
        "## INTRO",
        "",
        "### Title — Harbor Watch",
        "",
        "```text",
        "<Subject 1> is Tomas from <Picture 1>.",
        "",
        "Wide shot over the quay.",
        "```",
        "",
        "## CHAPTER 1 — DAWN",
        "",
        "### 1. First Bell",
        "",
        "```text",
        "<Subject 1> is Tomas from <Picture 1>.",
        "<Subject 2> is Mara from <Picture 2>.",
        "```",
      ].join("\n"),
    );

    const preview = within(dialog).getByRole("region", { name: "Storyboard preview" });
    expect(preview).toHaveTextContent("INTRO");
    expect(preview).toHaveTextContent("Title — Harbor Watch");
    expect(preview).toHaveTextContent("CHAPTER 1 — DAWN");
    expect(preview).toHaveTextContent("First Bell");

    // Scrollable body stays separate from the pinned footer so Close/Add never scroll away.
    const body = dialog.querySelector(".studio-paste-dialog__body");
    const actions = dialog.querySelector(".dialog__actions");
    expect(body).not.toBeNull();
    expect(body).toContainElement(preview);
    expect(actions).not.toBeNull();
    expect(body).not.toContainElement(actions as HTMLElement);
    expect(within(dialog).getByRole("textbox", { name: "Story or prompts" })).toHaveAttribute(
      "rows",
      "6",
    );

    // Shelf order has Mara first and Tomas second, but line context maps Tomas=1 and Mara=2.
    expect(within(dialog).getByRole("combobox", { name: "Reference for <Picture 1>" })).toHaveValue(
      "tomas",
    );
    expect(within(dialog).getByRole("combobox", { name: "Reference for <Picture 2>" })).toHaveValue(
      "mara",
    );

    await user.click(within(dialog).getByRole("button", { name: "Add 2 prompts, 2 parts" }));

    expect(status()).toHaveTextContent("2 prompts and 2 parts added at the end.");
    const story = await saved();
    expect(
      story.items.map((item) =>
        item.type === "part" ? `part:${item.name}` : `prompt:${item.title}`,
      ),
    ).toEqual([
      "part:INTRO",
      "prompt:Title — Harbor Watch",
      "part:CHAPTER 1 — DAWN",
      "prompt:First Bell",
    ]);
    const [intro, firstBell] = promptsIn(story);
    expect(intro.text).toBe("<Subject 1> is Tomas from @Tomas.\n\nWide shot over the quay.");
    expect(intro.references).toEqual({ "Image 1": "tomas" });
    expect(firstBell.references).toEqual({ "Image 1": "tomas", "Image 2": "mara" });
  });

  it("undoes an imported Markdown storyboard in a single step", async () => {
    const { user, saved } = await openStudio();

    await user.click(await screen.findByRole("button", { name: "Paste a story" }));
    const dialog = screen.getByRole("dialog", { name: "Paste a story" });
    await user.click(within(dialog).getByRole("textbox", { name: "Story or prompts" }));
    await user.paste("## ACT 1\n\n### 1. Opening\n\n```text\nMist on the water.\n```");
    await user.click(within(dialog).getByRole("button", { name: "Add 1 prompt, 1 part" }));

    expect(prompts()).toHaveLength(1);
    await user.click(within(status()).getByRole("button", { name: "Undo" }));
    expect(await screen.findByRole("combobox", { name: "First prompt" })).toBeInTheDocument();
    expect((await saved()).items).toEqual([]);
  });

  it("loads a Markdown file and lets the user keep a reference tag literal", async () => {
    const { user, saved } = await openStudio();

    await user.click(await screen.findByRole("button", { name: "Paste a story" }));
    const dialog = screen.getByRole("dialog", { name: "Paste a story" });
    const fileInput = dialog.querySelector('input[type="file"]') as HTMLInputElement;
    const markdown = new File(
      ["## ACT 1\n\n### 1. Foggy Pier\n\n```text\nMara from <Picture 1>.\n```\n"],
      "harbor.md",
      { type: "text/markdown" },
    );
    await user.upload(fileInput, markdown);

    expect(within(dialog).getByText("harbor.md")).toBeInTheDocument();
    await user.selectOptions(
      within(dialog).getByRole("combobox", { name: "Reference for <Picture 1>" }),
      "",
    );
    await user.click(within(dialog).getByRole("button", { name: "Add 1 prompt, 1 part" }));

    const [prompt] = promptsIn(await saved());
    expect(prompt.title).toBe("Foggy Pier");
    expect(prompt.text).toBe("Mara from <Picture 1>.");
    expect(prompt.references).toEqual({});
  });

  it("refuses non-text files picked in the Paste a story dialog", async () => {
    const { user } = await openStudio();

    await user.click(await screen.findByRole("button", { name: "Paste a story" }));
    const dialog = screen.getByRole("dialog", { name: "Paste a story" });
    const fileInput = dialog.querySelector('input[type="file"]') as HTMLInputElement;
    const png = new File([new Uint8Array([137, 80, 78, 71])], "frame.png", { type: "image/png" });
    fireEvent.change(fileInput, { target: { files: [png] } });

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Choose a Markdown (.md) or text (.txt) file.",
    );
    expect(within(dialog).getByRole("button", { name: "Add" })).toBeDisabled();
  });
});

describe("a first prompt that was not added", () => {
  it("is kept when the project is left", async () => {
    const { user, saved } = await openStudio();

    await user.click(await screen.findByRole("combobox", { name: "First prompt" }));
    await user.paste("A lighthouse at dawn.");

    expect(promptsIn(await saved()).map((prompt) => prompt.text)).toEqual([
      "A lighthouse at dawn.",
    ]);
  });

  it("comes before a list that is pasted", async () => {
    const { user, saved } = await openStudio();

    await user.click(await screen.findByRole("combobox", { name: "First prompt" }));
    await user.paste("One");
    await user.click(screen.getByRole("button", { name: "Paste a story" }));
    const dialog = screen.getByRole("dialog", { name: "Paste a story" });
    await user.click(within(dialog).getByRole("textbox", { name: "Story or prompts" }));
    await user.paste("Two\n\nThree");
    await user.click(within(dialog).getByRole("button", { name: "Add 2 prompts" }));

    expect(promptsIn(await saved()).map((prompt) => prompt.text)).toEqual(["One", "Two", "Three"]);
  });
});

describe("a prompt's references", () => {
  const items = [makePrompt("p1", { references: { "Image 1": "mara", "Image 2": "tomas" } })];

  it("keep their slot when one is taken out, until its gap is closed", async () => {
    const { user, saved } = await openStudio({ items });

    await user.click(within(row(1)).getByRole("button", { name: "Unplug Mara" }));
    expect(within(row(1)).getByRole("button", { name: "Image 1, empty" })).toBeInTheDocument();
    expect(within(row(1)).getByRole("button", { name: "Image 2: Tomas" })).toBeInTheDocument();

    await user.click(within(row(1)).getByRole("button", { name: "Close the gap at Image 1" }));
    expect(promptsIn(await saved())[0].references).toEqual({ "Image 1": "tomas" });
  });

  it("are picked one after the other for the slots that are free", async () => {
    const { user, saved } = await openStudio({ items: [makePrompt("p1")] });

    await user.click(within(row(1)).getByRole("button", { name: "Add images" }));
    const picker = screen.getByRole("dialog", { name: "Image" });
    await user.click(within(picker).getByRole("button", { name: "Image 2: empty" }));
    await user.click(within(picker).getByRole("button", { name: "Harbor" }));
    await user.click(within(picker).getByRole("button", { name: "Mara" }));

    expect(promptsIn(await saved())[0].references).toEqual({
      "Image 2": "harbor",
      "Image 3": "mara",
    });
  });

  it("are plugged in when the text names them in full, and stay out once unplugged", async () => {
    const { user, saved } = await openStudio({ items: [makePrompt("p1")] });

    await user.click(text(1));
    await user.keyboard("@Mara walks");
    const chip = () => within(row(1)).queryByRole("button", { name: "Image 1: Mara" });
    expect(chip()).toBeInTheDocument();

    await user.click(within(row(1)).getByRole("button", { name: "Unplug Mara" }));
    await user.click(text(1));
    await user.keyboard(" on");
    expect(chip()).not.toBeInTheDocument();
    expect(promptsIn(await saved())[0].text).toBe("@Mara walks on");
  });

  it("come from the shelf by dragging, or say why they cannot", async () => {
    const stills = makePreset({ references: [{ name: "Image 1", kind: "image" }] });
    const { saved } = await openStudio({ items: [makePrompt("p1")] }, [stills]);
    const drag = (name: RegExp) => {
      const dataTransfer = { setData: vi.fn<() => void>(), effectAllowed: "" };
      vi.useFakeTimers();
      fireEvent.dragStart(screen.getByRole("button", { name }), { dataTransfer });
      act(() => {
        vi.runAllTimers();
      });
      vi.useRealTimers();
      fireEvent.drop(row(1), { dataTransfer });
    };

    drag(/^Harbor, image/);
    expect(within(row(1)).getByRole("button", { name: "Image 1: Harbor" })).toBeInTheDocument();
    drag(/^Mara, image/);
    expect(status()).toHaveTextContent("story_refs takes only one.");
    drag(/^Storm wind, audio/);
    expect(status()).toHaveTextContent("story_refs takes no audio files.");
    expect(promptsIn(await saved())[0].references).toEqual({ "Image 1": "harbor" });
  });
});

describe("the shelf", () => {
  it("renames a reference where the prompts say it, and refuses a name that is taken", async () => {
    const { user, saved } = await openStudio({
      items: [makePrompt("p1", { text: "@Mara and @Tomas." })],
    });

    await user.click(screen.getByRole("button", { name: /^Mara, image/ }));
    const name = screen.getByRole("textbox", { name: "Name" });
    await user.clear(name);
    await user.type(name, "tomas");
    expect(screen.getByRole("alert")).toHaveTextContent("Another reference has this name.");
    await user.clear(name);
    await user.type(name, "Ada{Enter}");

    expect(text(1)).toHaveValue("@Ada and @Tomas.");
    const story = await saved();
    expect(story.references.map((reference) => reference.name)).toContain("Ada");
  });

  it("puts a reference into every prompt, behind the ones a prompt has itself", async () => {
    const { user, saved } = await openStudio({
      items: [makePrompt("p1", { references: { "Image 1": "mara" } }), makePrompt("p2")],
    });

    await user.click(screen.getByRole("button", { name: /^Harbor, image/ }));
    await user.click(screen.getByRole("checkbox", { name: "Use in every prompt" }));

    const shared = (number: number) =>
      within(row(number)).getByRole("img", { name: /every prompt/ });
    expect(shared(1)).toHaveAccessibleName("Image 2: Harbor, in every prompt");
    expect(shared(2)).toHaveAccessibleName("Image 1: Harbor, in every prompt");
    expect(promptsIn(await saved())[1].references).toEqual({});
  });

  it("adds files of the folder that are not in the project yet", async () => {
    const { user, saved } = await openStudio();

    await user.click(screen.getByRole("button", { name: "Add references" }));
    const picker = screen.getByRole("dialog", { name: "Add references" });
    await user.keyboard("lan{Enter}");
    expect(within(picker).getByText("No files match.")).toBeInTheDocument();
    await user.keyboard("{Escape}");

    const story = await saved();
    expect(story.references.at(-1)).toMatchObject({
      name: "Lantern",
      kind: "image",
      file: "lantern.png",
    });
  });

  it("marks a file that is gone and takes another in its place", async () => {
    const gone = makeReference("gone", "Gate", { file: "gate.png" });
    const { user, saved } = await openStudio({ references: [...STUDIO_REFERENCES, gone] });

    await user.click(screen.getByRole("button", { name: /^Gate, file missing/ }));
    expect(screen.getByText(/gate.png is not in the folder any more/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Replace..." }));
    await user.keyboard("{Enter}");

    expect(status()).toHaveTextContent("Gate shows lantern.png now.");
    expect((await saved()).references.at(-1)).toMatchObject({ name: "Gate", file: "lantern.png" });
  });
});

describe("parts", () => {
  const items = [makePrompt("p1"), makePrompt("p2"), makePart("night", "Night"), makePrompt("p3")];

  it("start between two prompts and take the ones below, or are taken back with Escape", async () => {
    const { user, saved } = await openStudio({ items });
    const start = () => within(row(1)).getByRole("button", { name: "Start a part here" });

    await user.click(start());
    const names = () => screen.getAllByRole("textbox", { name: "Part name" });
    expect(names()[0]).toHaveFocus();
    expect(status()).toHaveTextContent("1 prompt below it belongs to the new part.");
    await user.keyboard("{Escape}");
    expect(names()).toHaveLength(1);

    await user.click(start());
    await user.keyboard("Arrival{Enter}");
    const story = await saved();
    expect(story.items.map((item) => (item.type === "part" ? item.name : item.id))).toEqual([
      "p1",
      "Arrival",
      "p2",
      "Night",
      "p3",
    ]);
  });

  it("go with their prompts or without them, and come back with Undo", async () => {
    const { user, saved } = await openStudio({ items });
    const choose = async (name: RegExp) => {
      await user.click(screen.getByRole("button", { name: "More for Night" }));
      await user.click(screen.getByRole("menuitem", { name }));
    };

    await choose(/^Delete part and 1 prompt/);
    expect(prompts()).toHaveLength(2);
    await user.click(within(status()).getByRole("button", { name: "Undo" }));
    expect(prompts()).toHaveLength(3);

    await choose(/^Remove the heading/);
    expect(status()).toHaveTextContent("1 prompt of Night is without a part now.");
    expect(orderOf(await saved())).toBe("p1 p2 p3");
  });

  it("fold away, and open again for a prompt that is gone to", async () => {
    const { user } = await openStudio({
      items: items.map((item) =>
        item.id === "p3" ? makePrompt("p3", { references: { "Image 1": "mara" } }) : item,
      ),
    });

    await user.click(screen.getByRole("button", { name: "Fold Night" }));
    expect(prompts()).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: /^Mara, image/ }));
    await user.click(screen.getByRole("button", { name: "Go to prompt 3" }));
    expect(prompts()).toHaveLength(3);
  });
});

describe("moving and undoing", () => {
  const items = [
    makePrompt("p1", { text: "One" }),
    makePrompt("p2", { text: "Two" }),
    makePart("night", "Night"),
    makePrompt("p3", { text: "Three" }),
    makePart("day", "Day"),
  ];

  it("moves a prompt by its menu", async () => {
    const { user, saved } = await openStudio({ items });
    const choose = async (number: number, role: string, name: string) => {
      await user.click(screen.getByRole("button", { name: `More for prompt ${number}` }));
      await user.click(screen.getByRole(role, { name }));
    };

    await choose(1, "menuitem", "Move down");
    await choose(3, "menuitemradio", "Day");
    expect(status()).toHaveTextContent("Untitled moved to the end of Day.");
    expect(orderOf(await saved())).toBe("p2 p1 night day p3");
  });

  it("undoes a stretch of typing as one step, from inside the text too", async () => {
    const { user, saved } = await openStudio({ items });

    await user.click(text(1));
    await user.keyboard(" more");
    expect(text(1)).toHaveValue("One more");
    await user.keyboard("{Control>}z{/Control}");
    expect(text(1)).toHaveValue("One");
    await user.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
    expect(text(1)).toHaveValue("One more");
    expect(promptsIn(await saved())[0].text).toBe("One more");
  });

  it("goes from prompt to prompt with Alt and the arrows", async () => {
    const { user } = await openStudio({ items });

    await user.click(text(2));
    await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
    expect(text(3)).toHaveFocus();
    await user.keyboard("{Alt>}{ArrowUp}{ArrowUp}{/Alt}");
    expect(text(1)).toHaveFocus();
  });
});

describe("the render settings", () => {
  const settings = () => within(screen.getByRole("complementary", { name: "Render settings" }));

  it("share a value, which a prompt can have its own of once it has the field", async () => {
    const { user, saved } = await openStudio({ items: [makePrompt("p1"), makePrompt("p2")] });

    const steps = await settings().findByRole("textbox", { name: "Steps" });
    expect(steps).toHaveAttribute("placeholder", "20");
    await user.type(steps, "30{Enter}");
    await user.click(settings().getByRole("checkbox", { name: "Set Steps on each prompt" }));
    const own = within(row(2)).getByRole("textbox", { name: "Steps" });
    expect(own).toHaveAttribute("placeholder", "30");
    await user.type(own, "12{Enter}");
    await user.type(settings().getByRole("textbox", { name: "Added to every prompt" }), "Gouache.");

    const story = await saved();
    expect(story.shared_text).toBe("Gouache.");
    expect(story.workflows[0]).toMatchObject({
      inputs: { Steps: 30 },
      per_prompt: ["Seed", "Steps"],
    });
    expect(promptsIn(story).map(({ inputs }) => inputs)).toEqual([{}, { Steps: 12 }]);
  });

  it("are dragged from the preset's own value, each drag one step to undo", async () => {
    const { user, saved } = await openStudio({ items: [makePrompt("p1")] });
    const steps = await settings().findByRole("textbox", { name: "Steps" });
    const takes = settings().getByRole("textbox", { name: "Takes per render" });

    scrub(steps, 8, 20);
    expect(steps).toHaveValue("25");
    scrub(takes, 4, 8);
    expect(takes).toHaveValue("3");

    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(takes).toHaveValue("1");
    expect(steps).toHaveValue("25");
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(steps).toHaveValue("");

    // A seed is a random number, which dragging would only spoil.
    const seed = within(row(1)).getByRole("textbox", { name: "Seed" });
    scrub(seed, 40);
    expect(seed).toHaveValue("");
    expect((await saved()).workflows[0].inputs).toEqual({});
  });

  it("say when the preset is gone, and keep what the prompts have", async () => {
    const { user, saved } = await openStudio(
      { items: [makePrompt("p1", { references: { "Image 2": "mara" } })] },
      [makePreset({ name: "other_refs" })],
    );

    expect(await settings().findByText(/not in the presets folder any more/)).toBeInTheDocument();
    expect(within(row(1)).getByRole("button", { name: "Image 2: Mara" })).toBeInTheDocument();
    await user.click(settings().getByRole("button", { name: "Use another preset" }));
    await user.click(screen.getByRole("menuitem", { name: "other_refs" }));
    expect(settings().queryByText(/not in the presets folder/)).not.toBeInTheDocument();

    const story = await saved();
    expect(story.workflows[0].preset).toBe("other_refs");
    expect(promptsIn(story)[0].references).toEqual({ "Image 2": "mara" });
  });
});

describe("the project", () => {
  it("is deleted with its changes, after asking", async () => {
    const { user, backend, onExit } = await openStudio({ items: [makePrompt("p1")] });

    await user.click(screen.getByRole("button", { name: "Project" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete project..." }));
    const dialog = screen.getByRole("alertdialog", { name: "Delete this Studio project?" });
    await user.click(within(dialog).getByRole("button", { name: "Delete project" }));

    await waitFor(() => expect(onExit).toHaveBeenCalled());
    expect(backend.savedStory(STUDIO_PATH)).toBeUndefined();
  });

  it("says why it cannot be opened", async () => {
    installMockBackend();
    const onExit = vi.fn<() => void>();
    renderWithProviders(
      <StudioWorkspace
        path={STUDIO_PATH}
        items={STUDIO_FILES}
        onExit={onExit}
        onOpenVideoProject={vi.fn<(path: string) => void>()}
        onShowFolder={vi.fn<(path: string) => void>()}
      />,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Studio could not open the project: Project not found",
    );
    await userEvent.click(screen.getByRole("button", { name: "Back to gallery" }));
    expect(onExit).toHaveBeenCalled();
  });
});

describe("rendering", () => {
  const renderUrl = "/api/studio-projects/renders";
  const done = makePrompt("done", { title: "The quay", text: "A quay." });
  const items = [
    done,
    makePrompt("new", { text: "A storm." }),
    makePrompt("failed", { text: "A lamp." }),
    makePrompt("empty"),
  ];
  const takes = [makeTake(done, 1), makeTake(done, 2)];
  const failures = [
    { prompt_id: "failed", message: "Out of memory", failed_at: "2026-01-02T10:00:00Z" },
  ];
  const sentIn = (backend: ReturnType<typeof installMockBackend>) =>
    backend
      .requestsTo(renderUrl, "POST")
      .map(([, init]) => (JSON.parse(init?.body as string) as StudioRenderRequest).prompt_ids);

  it("sends what is new, changed or failed, and shows its place in line", async () => {
    const { user, saved, backend } = await openStudio({ items }, undefined, { takes, failures });

    expect(within(row(3)).getByText("Out of memory")).toBeInTheDocument();
    expect(within(row(4)).getByText("Waits for its text")).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Render 2" }));

    expect(await within(row(2)).findByText("Next in line")).toBeInTheDocument();
    expect(within(row(3)).getByText("Number 2 in line")).toBeInTheDocument();
    expect(sentIn(backend)).toEqual([["new", "failed"]]);
    expect(within(status()).getByText("2 in line, about 2 min left")).toBeInTheDocument();

    await user.click(within(status()).getByRole("button", { name: "Stop" }));
    expect(await within(row(2)).findByText("Not rendered yet")).toBeInTheDocument();
    await saved();
  });

  it("saves what was just typed before it renders the prompt", async () => {
    const { user, saved, backend } = await openStudio({ items }, undefined, { takes });

    await user.click(text(1));
    await user.keyboard(" Fog.");
    expect(within(row(1)).getByText("Prompt changed")).toBeInTheDocument();
    await user.keyboard("{Control>}{Enter}{/Control}");

    await waitFor(() => expect(sentIn(backend)).toEqual([["done"]]));
    expect(promptsIn(backend.savedStory(STUDIO_PATH)!)[0].text).toBe("A quay. Fog.");
    await saved();
  });

  it("lets another take stand for its prompt, which undo leaves alone", async () => {
    const { user, saved } = await openStudio({ items }, undefined, { takes });

    const take = (number: number) => within(row(1)).getByRole("button", { name: `Take ${number}` });
    await waitFor(() => expect(take(2)).toHaveAttribute("aria-pressed", "true"));
    await user.click(take(1));
    expect(take(1)).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();

    await user.click(within(row(1)).getByRole("button", { name: "Open take 1 of prompt 1" }));
    expect(screen.getByRole("tab", { name: "Focus" })).toHaveAttribute("aria-selected", "true");
    const bar = screen.getByRole("group", { name: "Takes of prompt 1" });
    expect(within(bar).getByRole("button", { name: /^Take 1/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    expect(promptsIn(await saved())[0].chosen_take).toEqual({ take_id: "done-take1", newest: 2 });
  });

  it("shows only what is left to render, and all of it again for a new prompt", async () => {
    const { user, saved } = await openStudio(
      { items: [makePart("a", "Arrival"), items[0], makePart("b", "Night"), items[1]] },
      undefined,
      { takes },
    );

    await within(row(1)).findByRole("button", { name: "Take 2" });
    await user.click(screen.getByRole("radio", { name: /^To render/ }));
    expect(prompts()).toEqual([text(2)]);
    expect(screen.queryByRole("textbox", { name: "Part name" })).toHaveValue("Night");
    await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
    expect(text(2)).toHaveFocus();
    await user.click(screen.getByRole("radio", { name: /^Rendered/ }));
    expect(prompts()).toEqual([text(1)]);
    expect(screen.getByRole("banner", { name: "Part Arrival" })).toBeInTheDocument();

    await user.click(within(row(1)).getByRole("button", { name: "Add a prompt here" }));
    expect(prompts()).toHaveLength(3);
    await saved();
  });

  it("sends a part's prompts, or every one from the menu", async () => {
    const { user, saved, backend } = await openStudio(
      { items: [makePart("a", "Arrival"), items[0], makePart("b", "Night"), items[1], items[2]] },
      undefined,
      { takes },
    );

    await user.click(await screen.findByRole("button", { name: "Render 2 prompts of Night" }));
    await waitFor(() => expect(sentIn(backend)).toEqual([["new", "failed"]]));
    await within(row(2)).findByText("Next in line");
    await user.click(screen.getByRole("button", { name: "More to render" }));
    await user.click(screen.getByRole("menuitem", { name: /^All prompts \(1\)/ }));

    await waitFor(() => expect(sentIn(backend)).toEqual([["new", "failed"], ["done"]]));
    await saved();
  });

  it("omits part render when presets are missing and counts only renderable prompts", async () => {
    const workflows = [
      {
        id: "w1",
        preset: "story_refs",
        inputs: {},
        per_prompt: ["Seed"],
        mentions: "tag" as const,
      },
      {
        id: "w2",
        preset: "missing_preset",
        inputs: {},
        per_prompt: ["Seed"],
        mentions: "tag" as const,
      },
    ];
    const partItems = [
      makePart("a", "Gone"),
      makePrompt("gone1", { workflow_id: "w2", text: "Fog." }),
      makePrompt("gone2", { workflow_id: "w2", text: "Mist." }),
      makePart("b", "Mixed"),
      makePrompt("ok", { workflow_id: "w1", text: "Dawn." }),
      makePrompt("gone3", { workflow_id: "w2", text: "Dusk." }),
    ];
    const { user, saved, backend } = await openStudio({ workflows, items: partItems });

    await screen.findByRole("button", { name: "Render 1" });
    const gone = screen.getByRole("banner", { name: "Part Gone" });
    const mixed = screen.getByRole("banner", { name: "Part Mixed" });
    expect(gone).toHaveTextContent("2 prompts");
    expect(within(gone).queryByRole("button", { name: /^Render / })).not.toBeInTheDocument();
    expect(mixed).toHaveTextContent("2 prompts");
    expect(
      within(mixed).getByRole("button", { name: "Render 1 prompt of Mixed" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Story" }));
    const storyGone = screen.getByRole("banner", { name: "Part Gone" });
    const storyMixed = screen.getByRole("banner", { name: "Part Mixed" });
    expect(within(storyGone).queryByRole("button", { name: /^Render / })).not.toBeInTheDocument();
    await user.click(within(storyMixed).getByRole("button", { name: "Render 1 prompt of Mixed" }));

    await waitFor(() => expect(sentIn(backend)).toEqual([["ok"]]));
    await saved();
  });

  it("keeps how names are sent, and what is written", async () => {
    const { user, saved } = await openStudio({ items }, undefined, { takes });

    await user.click(screen.getByRole("radio", { name: "Description" }));
    await user.click(screen.getByRole("checkbox", { name: "Save the prompt as caption" }));
    const names = screen.getByRole("textbox", { name: "File names" });
    await user.clear(names);
    await user.type(names, "shot_{{number}");
    expect(screen.getByText("Next: story/shot_01_take3.png")).toBeInTheDocument();

    const story = await saved();
    expect(story.workflows[0].mentions).toBe("description");
    expect(story.output).toEqual({ takes: 1, file_name: "shot_{number}", caption: true });
  });
});
