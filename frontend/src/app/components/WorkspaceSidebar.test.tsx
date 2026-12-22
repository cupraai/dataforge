import type { ComponentProps } from "react";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { NotificationsProvider } from "@/shared/notifications/NotificationsProvider";
import { EMPTY_PATH, HOME_PATH, VACATION_PATH } from "@/test/fixtures";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithQueryClient } from "@/test/queryClient";
import { WorkspaceSidebar } from "./WorkspaceSidebar";

function renderSidebar(
  options: Parameters<typeof installMockBackend>[0] = {},
  props: Partial<ComponentProps<typeof WorkspaceSidebar>> = {},
) {
  const backend = installMockBackend(options);
  const onNavigate = vi.fn<(path?: string) => void>();
  const onHide = vi.fn<() => void>();
  renderWithQueryClient(
    <NotificationsProvider>
      <WorkspaceSidebar
        open
        overlay={false}
        onHide={onHide}
        currentFolder={HOME_PATH}
        onNavigate={onNavigate}
        onCreateFolder={vi.fn<() => void>()}
        onOpenSettings={vi.fn<() => void>()}
        onOpenStarred={vi.fn<() => void>()}
        onOpenVideoEditor={vi.fn<() => void>()}
        videoEditorDisabled={false}
        createDisabled={false}
        {...props}
      />
    </NotificationsProvider>,
  );
  return {
    backend,
    onHide,
    onNavigate,
    sidebar: screen.queryByRole("complementary", { name: "Folder navigation" }),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("WorkspaceSidebar", () => {
  it("renders nothing when closed", () => {
    const { sidebar } = renderSidebar({}, { open: false });
    expect(sidebar).toBeNull();
  });

  it("renders the brand, hide button, favorites, recent folders, and footer actions", () => {
    renderSidebar({}, { currentFolderStats: { total: 12, captioned: 9 } });
    expect(screen.getByRole("button", { name: "Hide sidebar" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Starred" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Video editor" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New folder" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Settings" })).toBeInTheDocument();
  });

  it("shows a spinner in place of the ring for a folder with an active job", () => {
    renderSidebar(
      { folderFavorites: [HOME_PATH] },
      { activeJobFolders: [HOME_PATH], currentFolderStats: { total: 4, captioned: 2 } },
    );
    const home = screen.getByRole("button", { name: "Photos" });
    expect(home.querySelector(".ring-spinner")).not.toBeNull();
  });

  it("shows a folder entry's full path on hover", async () => {
    const user = userEvent.setup();
    localStorage.setItem("gallery-recent-folders", JSON.stringify([VACATION_PATH]));
    renderSidebar();

    await user.hover(screen.getByRole("button", { name: "Vacation" }));

    expect(await screen.findByRole("tooltip")).toHaveTextContent(VACATION_PATH);
  });

  it("perks the anvil buddy up when hovered, bonks it when pressed, and plays each to its end", async () => {
    const user = userEvent.setup();
    renderSidebar();
    const brand = screen.getByText("DataForge").closest("strong")!;
    const anvilBuddy = brand.querySelector("svg") as SVGSVGElement;

    await user.hover(anvilBuddy);
    expect(anvilBuddy).toHaveClass("anvil-buddy--perk");

    await user.pointer({ keys: "[MouseLeft]", target: anvilBuddy });
    await user.unhover(anvilBuddy);
    expect(anvilBuddy).toHaveClass("anvil-buddy--bonk");
    expect(anvilBuddy).not.toHaveClass("anvil-buddy--perk");

    // A part's animation ending bubbles up, but only the root's marks the end of the play.
    fireEvent.animationEnd(anvilBuddy.querySelector(".anvil-buddy__figure") as SVGGElement, {
      animationName: "anvil-buddy-bonk",
    });
    expect(anvilBuddy).toHaveClass("anvil-buddy--bonk");

    fireEvent.animationEnd(anvilBuddy, { animationName: "anvil-buddy-done-bonk" });
    expect(anvilBuddy).not.toHaveClass("anvil-buddy--bonk");

    await user.hover(anvilBuddy);
    expect(anvilBuddy).toHaveClass("anvil-buddy--perk");
    fireEvent.animationEnd(anvilBuddy, { animationName: "anvil-buddy-done-perk" });
    expect(anvilBuddy).not.toHaveClass("anvil-buddy--perk");

    await user.pointer({ keys: "[MouseLeft]", target: anvilBuddy });
    expect(anvilBuddy).toHaveClass("anvil-buddy--bonk");
  });

  it("closes overlay mode on Escape and backdrop click", async () => {
    const user = userEvent.setup();
    const { onHide, sidebar } = renderSidebar({}, { overlay: true });
    expect(sidebar).toHaveClass("workspace-sidebar--overlay");

    await user.keyboard("{Escape}");
    expect(onHide).toHaveBeenCalledTimes(1);

    const backdrop = document.querySelector<HTMLElement>(".workspace-sidebar__backdrop");
    expect(backdrop).toBeInstanceOf(HTMLElement);
    await user.click(backdrop!);
    expect(onHide).toHaveBeenCalledTimes(2);
  });

  describe("reordering favorites", () => {
    const favoriteNames = () =>
      within(screen.getByRole("region", { name: "Favorite folders" }))
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label"))
        .filter((name) => !name?.startsWith("Unfavorite"));

    async function dragFavorite(from: string, to: string) {
      const dataTransfer = {
        setData: vi.fn<(format: string, data: string) => void>(),
        effectAllowed: "",
        dropEffect: "",
      };
      const source = await screen.findByRole("button", { name: from });
      const target = screen.getByRole("button", { name: to });
      fireEvent.dragStart(source, { dataTransfer });
      fireEvent.dragOver(target, { dataTransfer });
      fireEvent.drop(target, { dataTransfer });
      fireEvent.dragEnd(source, { dataTransfer });
    }

    it.each([
      ["up", "Empty", "Home", ["Empty", "Home", "Vacation"]],
      ["down", "Home", "Empty", ["Vacation", "Empty", "Home"]],
    ])("moves a favorite %s onto the one it is dropped on", async (_, from, to, order) => {
      const { backend } = renderSidebar({
        folderFavorites: [HOME_PATH, VACATION_PATH, EMPTY_PATH],
      });

      await dragFavorite(from, to);

      await waitFor(() => expect(favoriteNames()).toEqual(order));
      const byName: Record<string, string> = {
        Home: HOME_PATH,
        Vacation: VACATION_PATH,
        Empty: EMPTY_PATH,
      };
      await waitFor(() =>
        expect(backend.fetchMock).toHaveBeenCalledWith(
          "/api/folders/favorites",
          expect.objectContaining({
            method: "PUT",
            body: JSON.stringify({ paths: order.map((name) => byName[name]) }),
          }),
        ),
      );
    });

    it("ignores a drop that leaves the order unchanged", async () => {
      const { backend } = renderSidebar({ folderFavorites: [HOME_PATH, VACATION_PATH] });

      await dragFavorite("Home", "Home");

      expect(favoriteNames()).toEqual(["Home", "Vacation"]);
      expect(backend.fetchMock).not.toHaveBeenCalledWith(
        "/api/folders/favorites",
        expect.objectContaining({ method: "PUT" }),
      );
    });
  });

  it("removes a recent folder from the list and from storage", async () => {
    const user = userEvent.setup();
    localStorage.setItem("gallery-recent-folders", JSON.stringify([VACATION_PATH, EMPTY_PATH]));
    renderSidebar();
    const recent = screen.getByRole("region", { name: "Recent folders" });

    await user.click(
      within(recent).getByRole("button", { name: "Remove Vacation from recent folders" }),
    );

    expect(within(recent).queryByRole("button", { name: "Vacation" })).not.toBeInTheDocument();
    expect(within(recent).getByRole("button", { name: "Empty" })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("gallery-recent-folders") ?? "[]")).toEqual([
      EMPTY_PATH,
    ]);
  });

  it("favorites a recent folder from its row", async () => {
    const user = userEvent.setup();
    localStorage.setItem("gallery-recent-folders", JSON.stringify([VACATION_PATH]));
    renderSidebar();

    await user.click(screen.getByRole("button", { name: "Favorite Vacation" }));

    const favorites = screen.getByRole("region", { name: "Favorite folders" });
    expect(within(favorites).getByRole("button", { name: "Vacation" })).toBeInTheDocument();
    const recent = screen.getByRole("region", { name: "Recent folders" });
    expect(within(recent).queryByRole("button", { name: "Vacation" })).not.toBeInTheDocument();
  });

  it("moves an unfavorited folder to the recent list", async () => {
    const user = userEvent.setup();
    renderSidebar({ folderFavorites: [HOME_PATH, VACATION_PATH] });

    await user.click(await screen.findByRole("button", { name: "Unfavorite Vacation" }));

    const favorites = screen.getByRole("region", { name: "Favorite folders" });
    expect(within(favorites).queryByRole("button", { name: "Vacation" })).not.toBeInTheDocument();
    const recent = screen.getByRole("region", { name: "Recent folders" });
    expect(within(recent).getByRole("button", { name: "Vacation" })).toBeInTheDocument();
  });
});

describe("WorkspaceSidebar Starred", () => {
  it("opens the Starred gallery and stays marked current while it is open", async () => {
    const user = userEvent.setup();
    const onOpenStarred = vi.fn<() => void>();
    renderSidebar({}, { onOpenStarred, starredActive: true });

    const starred = screen.getByRole("button", { name: "Starred" });
    expect(starred).toHaveAttribute("aria-current", "page");
    await user.click(starred);

    expect(onOpenStarred).toHaveBeenCalledOnce();
  });
});
