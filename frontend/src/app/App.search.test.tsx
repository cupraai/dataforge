import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vite-plus/test";
import { HOME_PATH, homeFolder, mediaItem } from "@/test/fixtures";
import { installMockBackend } from "@/test/mockBackend";
import { renderApp } from "@/test/renderApp";

describe("App: search and filters", () => {
  it("filters gallery items with the search box", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "View sunset.png" })).toBeInTheDocument();
    });

    await user.type(
      screen.getByRole("searchbox", { name: "Search files and folders by name or caption" }),
      "sunset",
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "View sunset.png" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "View beach.jpg" })).not.toBeInTheDocument();
    });
  });

  it("filters subfolders with the search box", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Vacation/ })).toBeInTheDocument();
    });

    await user.type(
      screen.getByRole("searchbox", { name: "Search files and folders by name or caption" }),
      "vac",
    );

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: /^Empty/ })).not.toBeInTheDocument();
    });

    expect(screen.getByRole("button", { name: /Vacation/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "View sunset.png" })).not.toBeInTheDocument();

    expect(screen.getByLabelText("1 of 2")).toHaveClass("folder-section__count");
    expect(screen.getByLabelText("0 of 3")).toHaveClass("gallery-section__count");
  });

  it("keeps the folder section header when a search matches no folder", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Vacation/ })).toBeInTheDocument();
    });

    await user.type(
      screen.getByRole("searchbox", { name: "Search files and folders by name or caption" }),
      "sunset",
    );

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: /Vacation/ })).not.toBeInTheDocument();
    });

    expect(screen.getByRole("region", { name: "Subfolders" })).toBeInTheDocument();
    expect(screen.getByLabelText("0 of 2")).toHaveClass("folder-section__count");
    expect(screen.getByRole("button", { name: "View sunset.png" })).toBeInTheDocument();
    expect(screen.getByLabelText("1 of 3")).toHaveClass("gallery-section__count");
  });

  it("searches captions only and leaves subfolders unfiltered when name matching is off", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Vacation/ })).toBeInTheDocument();
    });

    await user.keyboard("{Control>}f{/Control}");
    await user.click(screen.getByRole("button", { name: "Match file and folder names" }));

    await user.type(screen.getByRole("searchbox", { name: "Search captions" }), "golden");

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "View sunset.png" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "View beach.jpg" })).not.toBeInTheDocument();
    });

    expect(screen.getByRole("button", { name: /Vacation/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Empty/ })).toBeInTheDocument();
    expect(document.querySelector(".folder-section__count")).toHaveTextContent("2");
    expect(screen.getByLabelText("1 of 3")).toHaveClass("gallery-section__count");
  });

  it("remembers each folder's filters", async () => {
    const user = userEvent.setup();
    const pendingHome = {
      ...homeFolder,
      items: homeFolder.items.map((item) =>
        item.name === "sunset.png" ? { ...item, has_candidate: true } : item,
      ),
    };
    installMockBackend({
      folderByPath: {
        undefined: pendingHome,
        [HOME_PATH]: pendingHome,
      },
    });
    renderApp();

    await user.click(await screen.findByRole("button", { name: "Filter media" }));
    await user.click(await screen.findByRole("menuitemradio", { name: /Images \(\d+\)/ }));
    await user.click(
      await screen.findByRole("menuitemradio", { name: /ComfyUI candidates \(\d+\)/ }),
    );
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "View beach.jpg" })).not.toBeInTheDocument();
    });

    // Neither filter follows into a folder that has none of its own.
    await user.click(screen.getByRole("button", { name: /Vacation/ }));

    expect(await screen.findByRole("button", { name: "View lake.png" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Remove media type filter:/ }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Remove file filter:/ })).not.toBeInTheDocument();

    act(() => window.history.back());

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "View sunset.png" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "View beach.jpg" })).not.toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: /^Remove media type filter:/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Remove file filter:/ })).toBeInTheDocument();
  });

  it("shows caption filter empty state when subfolders are present", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Vacation/ })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Filter media" }));
    await user.click(await screen.findByRole("menuitemradio", { name: /With issues/i }));

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "No files with issues" })).toBeInTheDocument();
    });
  });

  it("scopes the selection count to what the search leaves visible", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();

    await user.click(await screen.findByRole("button", { name: "Select" }));
    await user.click(screen.getByRole("button", { name: "Select sunset.png" }));
    await user.click(screen.getByRole("button", { name: "Select waves.mp4" }));
    expect(screen.getByLabelText("2 of 3")).toHaveClass("gallery-section__count");

    const searchbox = screen.getByRole("searchbox", {
      name: "Search files and folders by name or caption",
    });
    await user.type(searchbox, "sunset");

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: /waves\.mp4/ })).not.toBeInTheDocument();
    });

    expect(screen.getByRole("button", { name: "Deselect sunset.png" })).toBeInTheDocument();
    expect(screen.getByLabelText("1 of 1")).toHaveClass("gallery-section__count");

    await user.clear(searchbox);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Deselect waves.mp4" })).toBeInTheDocument();
    });
    expect(screen.getByLabelText("2 of 3")).toHaveClass("gallery-section__count");
  });

  it("drops the selection when another folder is opened", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();

    await user.click(await screen.findByRole("button", { name: "Select" }));
    await user.click(screen.getByRole("button", { name: "Select sunset.png" }));

    await user.click(screen.getByRole("button", { name: /Vacation/ }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Select" })).toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: "Exit selection mode" })).not.toBeInTheDocument();
  });

  it("shows empty-folder state when a folder has subfolders but no media files", async () => {
    window.sessionStorage.setItem(
      "gallery-session-query",
      JSON.stringify({
        filter: "all",
        mediaTypeFilter: "all",
        searchQuery: "sunset",
        searchRegex: false,
      }),
    );
    const foldersOnlyHome = {
      ...homeFolder,
      items: [],
      item_count: 0,
    };
    installMockBackend({
      folderByPath: {
        undefined: foldersOnlyHome,
        [HOME_PATH]: foldersOnlyHome,
      },
    });
    renderApp();

    await waitFor(() => {
      expect(screen.getByText("Empty folder")).toBeInTheDocument();
    });

    expect(screen.queryByRole("button", { name: /Vacation/ })).not.toBeInTheDocument();
    expect(screen.queryByText("No matches")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Media" })).toBeInTheDocument();
    expect(document.querySelector(".gallery-section__count")).toHaveTextContent("0");
    expect(
      screen.getByText(
        "This folder has no supported image, video, or audio files. Drop compatible files here to import them.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tools" })).toBeInTheDocument();
  });

  it("shows exactly a statistics bucket's files when the bucket is picked", async () => {
    const user = userEvent.setup();
    const clipsHome = {
      ...homeFolder,
      items: [
        ...homeFolder.items.filter((item) => item.name !== "waves.mp4"),
        mediaItem("short.mp4", HOME_PATH, { duration: 1.5 }),
        mediaItem("edge.mp4", HOME_PATH, { duration: 2 }),
        mediaItem("mid.mp4", HOME_PATH, { duration: 3.9 }),
        mediaItem("long.mp4", HOME_PATH, { duration: 4 }),
      ],
    };
    installMockBackend({ folderByPath: { undefined: clipsHome, [HOME_PATH]: clipsHome } });
    renderApp();

    await user.click(await screen.findByRole("button", { name: "Open dataset statistics" }));
    const chart = await screen.findByRole("figure", {
      name: "Distribution by video duration in seconds",
    });
    await user.click(within(chart).getByRole("button", { name: "2 – 4 s" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: /statistics/i })).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "View short.mp4" })).not.toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "View edge.mp4" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "View mid.mp4" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "View long.mp4" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "View sunset.png" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Remove duration range:/ })).toHaveTextContent(
      "2 – 4 s",
    );
  });

  it("searches captions for a word picked from the statistics drawer", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();

    await user.click(await screen.findByRole("button", { name: "Open dataset statistics" }));

    const cloud = await screen.findByRole("figure", {
      name: "Caption words sized by how often they appear",
    });
    await user.click(within(cloud).getByRole("button", { name: "golden" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: /statistics/i })).not.toBeInTheDocument();
    });

    const search = screen.getByRole("searchbox");
    expect(search).toHaveValue("golden");
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "View beach.jpg" })).not.toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "View sunset.png" })).toBeInTheDocument();
  });
});
