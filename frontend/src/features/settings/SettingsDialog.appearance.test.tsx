import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithProviders } from "@/test/renderWithProviders";
import type { PageId } from "@/entities/preferences/settingsSections";
import { SettingsDialog } from "./SettingsDialog";

let requests: ReturnType<typeof installMockBackend>["requestsTo"];

beforeEach(() => {
  ({ requestsTo: requests } = installMockBackend());
});

function openAppearance(page: PageId = "appearance") {
  const user = userEvent.setup();
  renderWithProviders(
    <SettingsDialog onClose={vi.fn<() => void>()} initialPage={{ section: "appearance", page }} />,
  );
  return user;
}

const saves = () =>
  requests("/api/preferences/ui", "PUT").map(
    ([, init]) => JSON.parse(init?.body as string) as Record<string, unknown>,
  );

describe("SettingsDialog: appearance", () => {
  it("switches the color scheme at once, as a preference and not a server setting", async () => {
    const user = openAppearance();
    expect(screen.getAllByRole("radio").map((radio) => (radio as HTMLInputElement).value)).toEqual([
      "light",
      "dark",
      "system",
    ]);

    await user.click(screen.getByRole("radio", { name: "Light" }));

    expect(document.documentElement.dataset.theme).toBe("light");
    expect(localStorage.getItem("ui-theme")).toBe("light");
    await waitFor(() => expect(saves()).toEqual([{ theme: "light" }]));
    expect(requests("/api/settings", "PUT")).toHaveLength(0);
  });

  it("saves the card options as they are changed", async () => {
    const user = openAppearance("gallery");

    fireEvent.change(screen.getByRole("slider", { name: "Caption lines" }), {
      target: { value: "6" },
    });
    await user.click(screen.getByRole("switch", { name: "Show megapixels" }));
    await user.click(screen.getByRole("switch", { name: "Show a caption preview" }));

    await waitFor(() => expect(saves()).toHaveLength(3));
    expect(saves()[2]).toEqual({
      gallery_cards: {
        caption_lines: 6,
        megapixels: false,
        aspect_ratio: false,
        list_caption_preview: false,
        badges: "compact",
        card_actions: ["star", "edit", "copy_caption", "move_file", "delete"],
      },
    });
  });

  it("hides the captions at zero lines and says so", async () => {
    openAppearance("gallery");
    const lines = screen.getByRole("slider", { name: "Caption lines" });
    expect(lines).toHaveAttribute("aria-valuetext", "3 lines");

    fireEvent.change(lines, { target: { value: "0" } });

    await waitFor(() => expect(lines).toHaveAttribute("aria-valuetext", "Hidden"));
  });

  it("keeps the card actions in catalog order", async () => {
    const user = openAppearance("gallery");
    const group = within(screen.getByRole("region", { name: "Card actions" }));
    expect(group.getByRole("checkbox", { name: "Star" })).toBeChecked();
    expect(group.getByRole("checkbox", { name: "Rename file" })).not.toBeChecked();

    await user.click(group.getByRole("checkbox", { name: "Delete" }));
    await user.click(group.getByRole("checkbox", { name: "Rename file" }));

    await waitFor(() => expect(saves()).toHaveLength(2));
    expect(saves()[1]).toMatchObject({
      gallery_cards: {
        card_actions: ["star", "edit", "copy_caption", "move_file", "rename_file"],
      },
    });
  });

  it("saves which folders are listed and what their previews show", async () => {
    const user = openAppearance("gallery");
    const folders = within(screen.getByRole("region", { name: "Folders" }));
    expect(folders.getByRole("radio", { name: "Newest created" })).toBeChecked();

    await user.click(folders.getByRole("switch", { name: "Show hidden folders" }));
    await user.click(folders.getByRole("radio", { name: "Starred" }));

    await waitFor(() =>
      expect(saves()).toEqual([{ hide_hidden_folders: true }, { folder_cover: "starred" }]),
    );
  });

  it("turns the snowfall behind the gallery off", async () => {
    localStorage.setItem("gallery-snowfall", "true");
    const user = openAppearance("gallery");

    await user.click(screen.getByRole("switch", { name: "Show snowfall" }));

    await waitFor(() => expect(saves()).toEqual([{ gallery_snowfall: false }]));
    expect(localStorage.getItem("gallery-snowfall")).toBe("false");
  });

  it("saves the editor preferences, with the language only while spelling is checked", async () => {
    const user = openAppearance("editor");
    expect(screen.getByRole("switch", { name: "Show line numbers" })).not.toBeChecked();

    await user.selectOptions(screen.getByLabelText("Spelling language"), "German");
    await user.click(screen.getByRole("switch", { name: "Check spelling" }));

    expect(screen.getByLabelText("Spelling language")).toBeDisabled();
    await waitFor(() => expect(saves()).toHaveLength(2));
    expect(saves()[1]).toMatchObject({
      editor: { caption_spellcheck: false, caption_spellcheck_language: "de" },
    });
  });
});
