import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { openStudio, orderOf, promptsIn, STUDIO_PATH } from "@/test/openStudio";
import { makePart, makePrompt, makeTake } from "@/test/studio";

const quay = makePrompt("quay", {
  title: "The quay",
  text: "@Mara waits.",
  references: { "Image 1": "mara" },
});
const storm = makePrompt("storm", { title: "The storm", text: "A storm." });
const items = [makePart("a", "Arrival"), quay, storm, makePart("b", "Night"), makePrompt("last")];
const recipe = {
  text: "@mara waits.",
  references: { "Image 1": { id: "mara", name: "Mara", file: "mara.png" } },
};
const written = { text: "@Mara waits.", names: { mara: "Mara" }, references: quay.references };
const takes = [1, 2, 3].map((number) => makeTake(quay, number, { recipe, prompt: written }));

const tab = (name: RegExp | string) => screen.getByRole("tab", { name });
const button = (name: RegExp | string) => screen.getByRole("button", { name });
const status = () => screen.getByRole("contentinfo", { name: "Status" });

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
});

/** Goes to Focus, on the first prompt; its takes are there then. */
async function openFocus(story = {}) {
  const studio = await openStudio({ items, ...story }, undefined, { takes });
  await studio.user.click(tab("Focus"));
  const bar = await screen.findByRole("group", { name: "Takes of prompt 1" });
  const take = (number: number) =>
    within(bar).getByRole("button", { name: new RegExp(`^Take ${number}`) });
  await waitFor(() => expect(take(3)).toHaveAttribute("aria-pressed", "true"));
  return { ...studio, take };
}

describe("Focus", () => {
  it("keeps a take's seed and makes the take a reference", async () => {
    const { user, saved, take } = await openFocus();

    await user.click(take(2));
    await user.click(button("Keep this seed"));
    expect(button("Keep this seed")).toHaveAttribute("aria-pressed", "true");
    await user.click(button("Use as a reference"));
    expect(status()).toHaveTextContent("The quay 2 joined the image references.");
    expect(button("Use as a reference")).toBeDisabled();

    const story = await saved();
    expect(promptsIn(story)[0]).toMatchObject({
      inputs: { Seed: 102 },
      chosen_take: { take_id: "quay-take2", newest: 3 },
    });
    expect(story.references.at(-1)).toMatchObject({ name: "The quay 2", kind: "image" });
  });

  it("shows two takes side by side, to pick the better one", async () => {
    const { user, saved, take } = await openFocus();

    await user.click(button("Compare two takes"));
    expect(screen.getByText("Take 2", { selector: "figcaption" })).toBeInTheDocument();
    // The one on show stays while others are held against it.
    await user.click(take(1));
    expect(screen.getByText("Take 3, on show")).toBeInTheDocument();
    await user.click(button("Use this take"));
    expect(screen.getByText("Take 1, on show")).toBeInTheDocument();
    expect(screen.getByText("Take 3", { selector: "figcaption" })).toBeInTheDocument();
    await user.click(button("Compare two takes"));
    expect(screen.queryByText("Take 1, on show")).not.toBeInTheDocument();

    expect(promptsIn(await saved())[0].chosen_take?.take_id).toBe("quay-take1");
  });

  it("brings a take's prompt back after it was rewritten", async () => {
    const { user, saved } = await openFocus();
    const back = button("Go back to this take's prompt");
    expect(back).toBeDisabled();

    await user.click(screen.getByRole("combobox", { name: "Prompt 1" }));
    await user.keyboard(" Rain.");
    expect(screen.getByText("Prompt changed")).toBeInTheDocument();
    await user.click(back);

    expect(screen.getByRole("combobox", { name: "Prompt 1" })).toHaveValue("@Mara waits.");
    expect(screen.getByText("Take 3 is up to date")).toBeInTheDocument();
    expect(promptsIn(await saved())[0].text).toBe("@Mara waits.");
  });

  it("deletes a take once that is confirmed", async () => {
    const { user, backend } = await openFocus();

    await user.click(button("Delete this take..."));
    const dialog = screen.getByRole("alertdialog", { name: /^Delete 1 file/ });
    backend.setStudioTakes(STUDIO_PATH, { takes: takes.slice(0, 2) });
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(screen.queryByText("Take 3")).not.toBeInTheDocument());
    const { path } = takes[2].item.file;
    const url = `/api/media?${new URLSearchParams({ path })}`;
    expect(backend.requestsTo(url, "DELETE")).toHaveLength(1);
  });

  it("tells the text that is sent, and the one a take got", async () => {
    const { user } = await openFocus();

    await user.click(button("What ComfyUI gets"));
    expect(await screen.findByText("<Picture 1> waits.")).toBeInTheDocument();
    expect(screen.getByText("Take 3 got")).toBeInTheDocument();
  });

  it("goes to the next prompt with the caret, and back to the list with Escape", async () => {
    const { user } = await openFocus();

    await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
    expect(screen.getByText("2 of 3")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Prompt 2" })).not.toHaveFocus();
    await user.click(screen.getByRole("combobox", { name: "Prompt 2" }));
    await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
    expect(screen.getByRole("combobox", { name: "Prompt 3" })).toHaveFocus();

    // The first Escape only leaves the text.
    await user.keyboard("{Escape}");
    expect(tab("Focus")).toHaveAttribute("aria-selected", "true");
    await user.click(button("Write its text"));
    expect(screen.getByRole("combobox", { name: "Prompt 3" })).toHaveFocus();
    await user.keyboard("{Escape}{Escape}");
    expect(tab(/^Prompts/)).toHaveAttribute("aria-selected", "true");
  });

  it("asks for a prompt where there are only parts", async () => {
    const { user, saved } = await openStudio({ items: [makePart("a", "Arrival")] });

    await user.click(tab("Focus"));
    expect(screen.getByRole("heading", { name: "No prompts yet" })).toBeInTheDocument();
    await user.click(button("Add prompt"));
    expect(screen.getByRole("combobox", { name: "Prompt 1" })).toHaveFocus();
    expect(tab(/^Prompts/)).toHaveAttribute("aria-selected", "true");
    expect(promptsIn(await saved())).toHaveLength(1);
  });
});

describe("Story", () => {
  const picture = (number: number) =>
    screen.getByRole("figure", { name: new RegExp(`^Prompt ${number},`) });

  it("shows the takes by part, and opens one with a double click", async () => {
    const { user } = await openStudio({ items }, undefined, { takes });

    await user.click(tab("Story"));
    expect(within(picture(2)).getByRole("button", { name: "Render prompt 2" })).toBeInTheDocument();
    expect(within(picture(3)).getByText("Waits for its text")).toBeInTheDocument();
    const open = within(picture(1)).getByRole("button", { name: "Open take 3 of prompt 1" });
    await user.click(open);
    expect(tab("Story")).toHaveAttribute("aria-selected", "true");
    await user.dblClick(open);
    expect(tab("Focus")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("1 of 3")).toBeInTheDocument();
  });

  it("moves a picture where it is dropped, also onto a part's heading", async () => {
    const { user, saved } = await openStudio({ items }, undefined, { takes });
    await user.click(tab("Story"));

    const drop = (from: HTMLElement, to: HTMLElement) => {
      const dataTransfer = { setData: vi.fn<() => void>(), setDragImage: vi.fn<() => void>() };
      vi.useFakeTimers();
      fireEvent.dragStart(from, { dataTransfer });
      act(() => {
        vi.runAllTimers();
      });
      vi.useRealTimers();
      fireEvent.drop(to, { dataTransfer });
    };
    drop(picture(2), picture(1));
    expect(picture(1)).toHaveAccessibleName("Prompt 1, The storm");
    drop(picture(1), screen.getByLabelText("Part Night"));

    expect(orderOf(await saved())).toBe("a quay b storm last");
  });

  it("plays its takes over the whole window", async () => {
    const { user } = await openStudio({ items }, undefined, { takes });
    await user.click(tab("Story"));

    await user.click(button("Play the story"));
    const player = screen.getByRole("dialog", { name: "Story" });
    expect(within(player).getByRole("img", { name: "1. The quay" })).toBeInTheDocument();
    await user.click(within(player).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "Story" })).not.toBeInTheDocument();
  });

  it("has nothing to play before the first take", async () => {
    const { user } = await openStudio({ items });
    await user.click(tab("Story"));
    expect(button("Play the story")).toBeDisabled();
  });
});
