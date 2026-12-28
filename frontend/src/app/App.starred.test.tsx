import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { HOME_PATH, homeFolder, mediaItem, VACATION_PATH, vacationFolder } from "@/test/fixtures";
import { installMockBackend } from "@/test/mockBackend";
import { renderApp } from "@/test/renderApp";
import { STARRED_VIEW_KEY } from "@/shared/constants";
import type { FolderResponse } from "@/shared/types";

const EARLIER = "2026-01-02T03:04:05+00:00";
const LATER = "2026-01-03T03:04:05+00:00";

const starredVacation: FolderResponse = {
  ...vacationFolder,
  items: [mediaItem("lake.png", VACATION_PATH, { file: { starred_at: EARLIER } })],
};

function installStarredBackend() {
  return installMockBackend({ folderByPath: { [VACATION_PATH]: starredVacation } });
}

async function waitForHomeFolder() {
  expect(await screen.findByRole("button", { name: "View beach.jpg" })).toBeInTheDocument();
}

function inspector(name: string) {
  return screen.findByRole("complementary", { name: `Viewing ${name}` });
}

afterEach(() => {
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

describe("App: starred files", () => {
  it("stars a file with S and gathers it with stars from other folders", async () => {
    const user = userEvent.setup();
    installStarredBackend();
    renderApp();
    await waitForHomeFolder();

    await user.click(screen.getByRole("button", { name: "View beach.jpg" }));
    const viewer = await inspector("beach.jpg");
    await user.keyboard("s");
    expect(within(viewer).getByRole("button", { name: "Unstar beach.jpg" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(within(viewer).getAllByRole("button", { name: "Close" })[0]);

    await user.click(screen.getByRole("button", { name: "Starred" }));

    expect(await screen.findByRole("button", { name: "View lake.png" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "View beach.jpg" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "View sunset.png" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Starred" })).toHaveAttribute("aria-current", "page");
    expect(screen.queryByRole("navigation", { name: "Folder path" })).not.toBeInTheDocument();
    expect(window.location.pathname).toBe("/starred");
    expect(document.title).toBe("Starred — DataForge");
  });

  it("offers no jobs in Quick actions, which need a folder", async () => {
    const user = userEvent.setup();
    installStarredBackend();
    window.history.replaceState(null, "", "/starred");
    renderApp();
    await screen.findByRole("button", { name: "View lake.png" });

    await user.keyboard("{Control>}p{/Control}");

    const palette = await screen.findByRole("dialog", { name: "Quick actions" });
    expect(within(palette).getAllByRole("option")[0]).toHaveTextContent("Home");
    expect(within(palette).queryByRole("option", { name: /Auto-caption/ })).not.toBeInTheDocument();
  });

  it("opens a starred file in its own folder", async () => {
    const user = userEvent.setup();
    installStarredBackend();
    window.history.replaceState(null, "", "/starred");
    renderApp();

    await user.click(await screen.findByRole("button", { name: "View lake.png" }));
    const viewer = await inspector("lake.png");
    await user.click(within(viewer).getByRole("button", { name: "Show lake.png in its folder" }));

    const breadcrumbs = await screen.findByRole("navigation", { name: "Folder path" });
    await waitFor(() => expect(within(breadcrumbs).getByText("Vacation")).toBeInTheDocument());
    expect(await inspector("lake.png")).toBeInTheDocument();
  });

  it("opens the parent folder's Review workspace when reviewing a finding from Starred", async () => {
    const user = userEvent.setup();
    const issueVacation: FolderResponse = {
      ...vacationFolder,
      items: [
        mediaItem("other.png", VACATION_PATH, {
          caption: { description: "Other photo", has_caption_file: true },
          review: { has_issue_file: true, issue_fixes: ["Minor wording issue"] },
        }),
        mediaItem("lake.png", VACATION_PATH, {
          file: { starred_at: EARLIER },
          caption: { description: "Blue lake at dawn", has_caption_file: true },
          review: { has_issue_file: true, issue_fixes: ["Missing camera angle"] },
        }),
      ],
    };
    installMockBackend({ folderByPath: { [VACATION_PATH]: issueVacation } });
    window.history.replaceState(null, "", "/starred");
    renderApp();

    await user.click(await screen.findByRole("button", { name: "View lake.png" }));
    const viewer = await inspector("lake.png");
    await user.click(
      within(viewer).getByRole("button", { name: "Review caption issue for lake.png" }),
    );

    await waitFor(() => expect(window.location.pathname).toBe("/review"));
    expect(new URLSearchParams(window.location.search).get("queue")).toBe("issues");
    expect(await screen.findByText("Missing camera angle")).toBeInTheDocument();
  });

  it("unstarring in the Starred gallery removes the card until Undo", async () => {
    const user = userEvent.setup();
    installStarredBackend();
    window.history.replaceState(null, "", "/starred");
    renderApp();

    await user.click(await screen.findByRole("button", { name: "View lake.png" }));
    const viewer = await inspector("lake.png");
    await user.click(within(viewer).getByRole("button", { name: "Unstar lake.png" }));

    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "View lake.png" })).not.toBeInTheDocument(),
    );
    expect(await screen.findByText("No starred files yet")).toBeInTheDocument();

    await user.click(await screen.findByRole("button", { name: "Undo" }));

    expect(await screen.findByRole("button", { name: "View lake.png" })).toBeInTheDocument();
  });

  it("leaves folder sections and folder actions out of the Starred gallery", async () => {
    installMockBackend({
      folderByPath: {
        undefined: { ...homeFolder, items: homeFolder.items.map((item) => ({ ...item })) },
        [HOME_PATH]: {
          ...homeFolder,
          items: homeFolder.items.map((item) =>
            item.file.name === "sunset.png"
              ? { ...item, file: { ...item.file, starred_at: EARLIER } }
              : item,
          ),
        },
      },
    });
    window.history.replaceState(null, "", "/starred");
    renderApp();

    expect(await screen.findByRole("button", { name: "View sunset.png" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Subfolders" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/^\d+ folders$/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tools" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Copy path" })).not.toBeInTheDocument();
  });

  it("sorts the Starred gallery by newest star first without marking Sort media", async () => {
    const starredHome: FolderResponse = {
      ...homeFolder,
      items: [
        mediaItem("beach.jpg", HOME_PATH, {
          file: { starred_at: EARLIER, modified_at: "2026-06-20T12:00:00+00:00" },
        }),
        mediaItem("sunset.png", HOME_PATH, {
          file: { starred_at: LATER, modified_at: "2026-06-10T12:00:00+00:00" },
        }),
      ],
      item_count: 2,
    };
    const { requestsTo } = installMockBackend({
      folderByPath: { undefined: starredHome, [HOME_PATH]: starredHome },
    });
    window.history.replaceState(null, "", "/starred");
    renderApp();

    expect(await screen.findByRole("button", { name: "View sunset.png" })).toBeInTheDocument();
    await waitFor(() =>
      expect(
        requestsTo(`/api/preferences/gallery-display?path=${encodeURIComponent(STARRED_VIEW_KEY)}`),
      ).toHaveLength(1),
    );

    const cards = screen.getAllByRole("button", { name: /^View / });
    expect(cards.map((card) => card.getAttribute("aria-label"))).toEqual([
      "View sunset.png",
      "View beach.jpg",
    ]);
    expect(screen.getByRole("button", { name: "Sort media" })).not.toHaveClass(
      "toolbar__sort-menu-trigger--sorted",
    );
  });

  it("stars a card from its action bar, filters to Starred files, and clears the chip", async () => {
    // The bar takes pointer events only while hovered.
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    installMockBackend();
    renderApp();
    await waitForHomeFolder();

    // Hover reveals the bar, and jsdom has no :hover; the bar's labels are there all the same.
    const actions = screen.getByLabelText("Actions for beach.jpg");
    await user.click(within(actions).getByLabelText("Star"));

    const unstar = await within(actions).findByLabelText("Unstar");
    expect(unstar).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("button", { name: "View beach.jpg" }).querySelector(".card__badge--starred"),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Filter media" }));
    await user.click(await screen.findByRole("button", { name: /^Starred files/ }));

    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "View sunset.png" })).not.toBeInTheDocument(),
    );
    expect(screen.queryByRole("button", { name: "View waves.mp4" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "View beach.jpg" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^Remove file filter:/ }));

    expect(await screen.findByRole("button", { name: "View sunset.png" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "View beach.jpg" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "View waves.mp4" })).toBeInTheDocument();
  });
});
