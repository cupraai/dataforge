import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import { HOME_PATH, homeFolder, mediaItem } from "@/test/fixtures";
import { installMockBackend } from "@/test/mockBackend";
import { renderApp } from "@/test/renderApp";

describe("App: search and filters", () => {
  it("filters gallery items by file name and caption while leaving subfolders unfiltered", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "View sunset.png" })).toBeInTheDocument();
    });

    const search = screen.getByRole("searchbox", { name: "Search captions and file names" });
    expect(
      screen.queryByRole("button", { name: "Match file and folder names" }),
    ).not.toBeInTheDocument();

    await user.type(search, "sunset");

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "View sunset.png" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "View beach.jpg" })).not.toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: /Vacation/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Empty/ })).toBeInTheDocument();
    expect(screen.getByRole("contentinfo", { name: "Status" })).toHaveTextContent("1 of 3 files");

    await user.clear(search);
    await user.type(search, "golden");

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "View sunset.png" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "View beach.jpg" })).not.toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: /Vacation/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Empty/ })).toBeInTheDocument();

    await user.clear(search);
    await user.type(search, "vac");

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "View sunset.png" })).not.toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: /Vacation/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Empty/ })).toBeInTheDocument();
    expect(screen.getByRole("contentinfo", { name: "Status" })).toHaveTextContent("0 of 3 files");
  });

  it("remembers each folder's filters", async () => {
    const user = userEvent.setup();
    const pendingHome = {
      ...homeFolder,
      items: homeFolder.items.map((item) =>
        item.file.name === "sunset.png" ? { ...item, candidate: { has_candidate: true } } : item,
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
    await user.click(await screen.findByRole("button", { name: /Images \(\d+\)/ }));
    await user.click(await screen.findByRole("button", { name: /ComfyUI candidates \(\d+\)/ }));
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
    await user.click(await screen.findByRole("button", { name: /With issues/i }));

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "No files with issues" })).toBeInTheDocument();
    });
  });

  it("scopes the selection count to what the search leaves visible", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();

    await user.click(await screen.findByRole("checkbox", { name: "Select sunset.png" }));
    await user.click(screen.getByRole("checkbox", { name: "Select waves.mp4" }));
    expect(screen.getByRole("toolbar", { name: "Selection" })).toHaveTextContent("2selected");

    const searchbox = screen.getByRole("searchbox", {
      name: "Search captions and file names",
    });
    await user.type(searchbox, "sunset");

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: /waves\.mp4/ })).not.toBeInTheDocument();
    });

    expect(screen.getByRole("button", { name: "Deselect sunset.png" })).toBeInTheDocument();
    const bar = screen.getByRole("toolbar", { name: "Selection" });
    expect(bar).toHaveTextContent("1selected");
    expect(bar).toHaveTextContent("1 hidden by filters");

    await user.clear(searchbox);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Deselect waves.mp4" })).toBeInTheDocument();
    });
    expect(screen.getByRole("toolbar", { name: "Selection" })).toHaveTextContent("2selected");
  });

  it("drops the selection when another folder is opened", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();

    await user.click(await screen.findByRole("checkbox", { name: "Select sunset.png" }));
    expect(screen.getByRole("toolbar", { name: "Selection" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Vacation/ }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "View lake.png" })).toBeInTheDocument();
    });
    expect(screen.queryByRole("toolbar", { name: "Selection" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clear selection" })).not.toBeInTheDocument();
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
      expect(screen.getByText("This folder is empty")).toBeInTheDocument();
    });

    expect(screen.getByRole("button", { name: /Vacation/ })).toBeInTheDocument();
    expect(screen.queryByText("No files match")).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Media" })).toBeInTheDocument();
    expect(
      screen.getByText(
        "This folder has no supported image, video, or audio files. Drop compatible files here to import them.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run job" })).toBeInTheDocument();
  });

  it("shows exactly a statistics bucket's files when the bucket is picked", async () => {
    const user = userEvent.setup();
    const clipsHome = {
      ...homeFolder,
      items: [
        ...homeFolder.items.filter((item) => item.file.name !== "waves.mp4"),
        mediaItem("short.mp4", HOME_PATH, { file: { duration: 1.5 } }),
        mediaItem("edge.mp4", HOME_PATH, { file: { duration: 2 } }),
        mediaItem("mid.mp4", HOME_PATH, { file: { duration: 3.9 } }),
        mediaItem("long.mp4", HOME_PATH, { file: { duration: 4 } }),
      ],
    };
    installMockBackend({ folderByPath: { undefined: clipsHome, [HOME_PATH]: clipsHome } });
    renderApp();

    await user.click(await screen.findByRole("tab", { name: "Statistics" }));
    const chart = await screen.findByRole("group", { name: "Duration" });
    const bar = within(chart).getByRole("button", { name: /^2–4 s:/ });
    bar.focus();
    await user.keyboard("{Enter}");

    await waitFor(() => {
      expect(window.location.pathname).toBe("/");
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

  it("shows only the files of the exact size picked in the size map", async () => {
    // The map draws its dots only once it has a width.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ width: 800, height: 600 }),
    );
    const user = userEvent.setup();
    const sizes = {
      ...homeFolder,
      items: [
        mediaItem("square.png", HOME_PATH, { file: { width: 1024, height: 1024 } }),
        mediaItem("wide.png", HOME_PATH, { file: { width: 1280, height: 832 } }),
        mediaItem("tall.png", HOME_PATH, { file: { width: 832, height: 1280 } }),
      ],
    };
    installMockBackend({ folderByPath: { undefined: sizes, [HOME_PATH]: sizes } });
    renderApp();

    await user.click(await screen.findByRole("tab", { name: "Statistics" }));
    const dot = await screen.findByRole("button", { name: "1280 × 832, 1 file" });
    dot.focus();
    await user.keyboard("{Enter}");

    // All three are about 1.05 MP; only one has this shape.
    await waitFor(() => expect(window.location.pathname).toBe("/"));
    expect(await screen.findByRole("button", { name: "View wide.png" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "View square.png" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "View tall.png" })).not.toBeInTheDocument();

    const chip = screen.getByRole("button", { name: "Remove size filter: 1280 × 832" });
    expect(chip).toHaveTextContent("1280 × 832");
    await user.click(chip);
    expect(await screen.findByRole("button", { name: "View square.png" })).toBeInTheDocument();
  });

  it("searches captions for a word picked from the Statistics tab", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();

    await user.click(await screen.findByRole("tab", { name: "Statistics" }));
    const stats = await screen.findByRole("region", { name: "Dataset statistics" });
    await user.click(within(stats).getByRole("button", { name: /^golden/ }));

    await waitFor(() => {
      expect(window.location.pathname).toBe("/");
    });

    const search = screen.getByRole("searchbox");
    expect(search).toHaveValue("golden");
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "View beach.jpg" })).not.toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "View sunset.png" })).toBeInTheDocument();
  });

  it("searches file names again once the word from Statistics is replaced", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();

    await user.click(await screen.findByRole("tab", { name: "Statistics" }));
    const stats = await screen.findByRole("region", { name: "Dataset statistics" });
    await user.click(within(stats).getByRole("button", { name: /^golden/ }));
    await waitFor(() => expect(window.location.pathname).toBe("/"));

    const search = screen.getByRole("searchbox");
    await user.clear(search);
    await user.type(search, "beach");

    expect(await screen.findByRole("button", { name: "View beach.jpg" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "View sunset.png" })).not.toBeInTheDocument();
  });

  it("drops the filters and search in use when a statistic is picked", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();

    await user.type(await screen.findByRole("searchbox"), "sunset");
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "View beach.jpg" })).not.toBeInTheDocument();
    });

    await user.click(screen.getByRole("tab", { name: "Statistics" }));
    const stats = await screen.findByRole("region", { name: "Dataset statistics" });
    await user.click(within(stats).getByRole("button", { name: /^JPG/ }));
    expect(await screen.findByRole("button", { name: "View beach.jpg" })).toBeInTheDocument();
    expect(screen.getByRole("searchbox")).toHaveValue("");

    // The next pick replaces this one instead of narrowing it to nothing.
    await user.click(screen.getByRole("tab", { name: "Statistics" }));
    await user.click(
      within(await screen.findByRole("region", { name: "Dataset statistics" })).getByRole(
        "button",
        { name: /^PNG/ },
      ),
    );
    expect(await screen.findByRole("button", { name: "View sunset.png" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "View beach.jpg" })).not.toBeInTheDocument();
  });

  it("opens a file from the Statistics strip that the current search hides", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();

    await user.type(await screen.findByRole("searchbox"), "beach");
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "View sunset.png" })).not.toBeInTheDocument();
    });
    await user.click(screen.getByRole("tab", { name: "Statistics" }));
    const strip = await screen.findByRole("slider", {
      name: "Caption length and state of every file",
    });
    strip.focus();
    await user.keyboard("{End}");

    const inspector = await screen.findByRole("complementary", { name: /^Viewing / });
    expect(inspector).not.toHaveAccessibleName("Viewing beach.jpg");
    expect(screen.getByRole("searchbox")).toHaveValue("");
  });
});
