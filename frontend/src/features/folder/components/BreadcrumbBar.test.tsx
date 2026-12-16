import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { ComponentProps } from "react";
import type { FolderRoot } from "@/shared/types";
import * as foldersApi from "@/features/folder/api/folders";
import { folderKeys } from "@/features/folder/lib/folderQuery";
import { homeFolder, vacationFolder } from "@/test/fixtures";
import { installMockBackend } from "@/test/mockBackend";
import { BreadcrumbBar } from "./BreadcrumbBar";
import { renderWithQueryClient } from "@/test/queryClient";

type BarProps = ComponentProps<typeof BreadcrumbBar>;

function renderBar(props: Partial<BarProps> = {}) {
  return renderWithQueryClient(
    <BreadcrumbBar
      breadcrumbs={homeFolder.breadcrumbs}
      currentFolder={homeFolder.path}
      hasSubfolders
      onNavigate={vi.fn<(path: string) => void>()}
      {...props}
    />,
  );
}

function stubRoots(...drives: FolderRoot[]) {
  vi.spyOn(foldersApi, "fetchFolderRoots").mockResolvedValue({
    home: homeFolder.path,
    roots: [{ name: "Home", path: homeFolder.path, kind: "home" }, ...drives],
  });
}

function middleClick(element: Element) {
  fireEvent.mouseDown(element, { button: 1 });
  fireEvent(element, new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }));
}

describe("BreadcrumbBar", () => {
  beforeEach(() => {
    installMockBackend();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("disables path actions when the current folder is missing", () => {
    renderBar({ folderNotFound: true });

    expect(screen.getByRole("button", { name: "Copy path" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Open in file manager" })).toBeDisabled();
  });

  it("copies the current folder path", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);

    renderBar();

    await user.click(screen.getByRole("button", { name: "Copy path" }));

    expect(writeText).toHaveBeenCalledWith(homeFolder.path);

    const copied = screen.getByRole("button", { name: "Copied!" });
    expect(copied).toHaveClass("icon-button--copied");
    expect(copied.querySelector(".lucide-check")).not.toBeNull();
    expect(screen.getByRole("tooltip")).toHaveTextContent("Copied!");
  });

  it("says so when the path cannot be copied", async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));

    renderBar();

    await user.click(screen.getByRole("button", { name: "Copy path" }));

    const failed = screen.getByRole("button", { name: "Failed!" });
    expect(failed).toHaveClass("icon-button--error");
    expect(screen.getByRole("tooltip")).toHaveTextContent("Failed!");
  });

  it("opens the current folder in the file manager", async () => {
    const user = userEvent.setup();
    const { fetchMock } = installMockBackend();

    renderBar();

    await user.click(screen.getByRole("button", { name: "Open in file manager" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/api/folders/open?"),
        expect.objectContaining({ method: "POST" }),
      );
    });
  });

  it("opens a crumb's folder in a new tab on a middle click", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const onNavigate = vi.fn<(path: string) => void>();

    renderBar({ onNavigate });

    middleClick(screen.getByRole("button", { name: "C:" }));
    middleClick(screen.getByText("Photos"));

    expect(open.mock.calls).toEqual([
      [`/?path=${encodeURIComponent("C:\\")}`, "_blank", "noopener"],
      [`/?path=${encodeURIComponent(homeFolder.path)}`, "_blank", "noopener"],
    ]);
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("opens a subfolder from the crumb menu in a new tab on a middle click", async () => {
    const user = userEvent.setup();
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const onNavigate = vi.fn<(path: string) => void>();

    renderBar({ onNavigate });

    await user.click(screen.getByRole("button", { name: "Subfolders of Photos" }));
    middleClick(await screen.findByRole("menuitem", { name: "Vacation" }));

    expect(open).toHaveBeenCalledExactlyOnceWith(
      `/?path=${encodeURIComponent(vacationFolder.path)}`,
      "_blank",
      "noopener",
    );
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("lists the current folder's subfolders from the trailing chevron", async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn<(path: string) => void>();
    installMockBackend();

    renderBar({ onNavigate });

    await user.click(screen.getByRole("button", { name: "Subfolders of Photos" }));

    await user.click(await screen.findByRole("menuitem", { name: "Vacation" }));

    expect(onNavigate).toHaveBeenCalledWith(vacationFolder.path);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  // The crumb menu opens from its trigger's left edge.
  it("drops the subfolder menu from the left edge of its chevron", async () => {
    const user = userEvent.setup();
    installMockBackend();
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(1000);
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(800);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      const box = this.classList.contains("breadcrumbs__menu-panel")
        ? { top: 0, left: 0, width: 200, height: 100 }
        : { top: 50, left: 300, width: 20, height: 20 };
      return {
        ...box,
        right: box.left + box.width,
        bottom: box.top + box.height,
        x: box.left,
        y: box.top,
        toJSON: () => ({}),
      };
    });

    renderBar();

    await user.click(screen.getByRole("button", { name: "Subfolders of Photos" }));

    const panel = await screen.findByRole("menu");
    expect(panel.parentElement).toBe(document.body);
    expect(panel.style.left).toBe("300px");
    expect(panel.style.top).toBe("76px");
  });

  it("marks the subfolder the path is currently inside", async () => {
    const user = userEvent.setup();
    installMockBackend();

    renderBar({
      breadcrumbs: vacationFolder.breadcrumbs,
      currentFolder: vacationFolder.path,
      hasSubfolders: false,
    });

    await user.click(screen.getByRole("button", { name: "Subfolders of Photos" }));

    expect(await screen.findByRole("menuitem", { name: "Vacation" })).toHaveAttribute(
      "aria-current",
      "true",
    );
  });

  it("leaves the trailing chevron off a folder with no subfolders", () => {
    installMockBackend();

    renderBar({
      breadcrumbs: vacationFolder.breadcrumbs,
      currentFolder: vacationFolder.path,
      hasSubfolders: false,
    });

    expect(
      screen.queryByRole("button", { name: "Subfolders of Vacation" }),
    ).not.toBeInTheDocument();
    // Earlier crumbs keep theirs — they always have the next crumb to list.
    expect(screen.getByRole("button", { name: "Subfolders of Photos" })).toBeInTheDocument();
  });

  it("says so when a folder turns out to have no subfolders after all", async () => {
    const user = userEvent.setup();
    installMockBackend();

    renderBar();

    // The mock knows the drive root exists but has no children under it.
    await user.click(screen.getByRole("button", { name: "Subfolders of C:" }));

    expect(await screen.findByText("No subfolders")).toBeInTheDocument();
  });

  it("shows the failure inside the menu when the children cannot be listed", async () => {
    const user = userEvent.setup();
    installMockBackend();

    // The mock backend only knows the fixture folders, so this one 404s.
    const ghostPath = `${homeFolder.path}\\Ghost`;

    renderBar({
      breadcrumbs: [...homeFolder.breadcrumbs, { name: "Ghost", path: ghostPath }],
      currentFolder: ghostPath,
    });

    await user.click(screen.getByRole("button", { name: "Subfolders of Ghost" }));

    expect(await screen.findByText("Folder not found")).toBeInTheDocument();
  });

  it("switches to another drive from the drive menu", async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn<(path: string) => void>();
    installMockBackend();
    stubRoots(
      { name: "C:\\", path: "C:\\", kind: "fixed" },
      { name: "E:\\", path: "E:\\", kind: "removable", label: "USB STICK" },
    );

    renderBar({ onNavigate });

    await user.click(await screen.findByRole("button", { name: "Switch drive" }));

    expect(await screen.findByRole("menuitem", { name: "C:" })).toHaveAttribute(
      "aria-current",
      "true",
    );
    // Home is a folder, not a drive.
    expect(screen.getAllByRole("menuitem")).toHaveLength(2);

    const usb = screen.getByRole("menuitem", { name: "E: USB STICK" });
    expect(usb.querySelector(".lucide-usb")).not.toBeNull();
    await user.click(usb);

    expect(onNavigate).toHaveBeenCalledWith("E:\\");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("keeps the drive menu while the open folder's drive is unplugged", async () => {
    const user = userEvent.setup();
    installMockBackend();
    stubRoots({ name: "C:\\", path: "C:\\", kind: "fixed" });

    renderBar({
      breadcrumbs: [
        { name: "E:", path: "E:\\" },
        { name: "Photos", path: "E:\\Photos" },
      ],
      currentFolder: "E:\\Photos",
      folderNotFound: true,
    });

    await user.click(await screen.findByRole("button", { name: "Switch drive" }));

    const menuItem = await screen.findByRole("menuitem", { name: "C:" });
    expect(menuItem).not.toHaveAttribute("aria-current");
  });

  it("offers no drive menu on a machine with one drive", async () => {
    installMockBackend();

    const { client } = renderBar();

    // The mock backend lists Home and C: only.
    await waitFor(() => expect(client.getQueryData(folderKeys.roots)).toBeDefined());
    await act(async () => {});
    expect(screen.queryByRole("button", { name: "Switch drive" })).not.toBeInTheDocument();
  });

  it("offers no drive menu for a network share path", () => {
    renderBar({
      breadcrumbs: [
        { name: "\\\\server\\share", path: "\\\\server\\share" },
        { name: "photos", path: "\\\\server\\share\\photos" },
      ],
      currentFolder: "\\\\server\\share\\photos",
    });

    expect(screen.queryByRole("button", { name: "Switch drive" })).not.toBeInTheDocument();
  });

  it("offers no drive menu on Linux or macOS with nothing mounted", async () => {
    const roots = vi.spyOn(foldersApi, "fetchFolderRoots").mockResolvedValue({
      home: "/home/me",
      roots: [
        { name: "Home", path: "/home/me", kind: "home" },
        { name: "/", path: "/", kind: "root" },
      ],
    });

    renderBar({
      breadcrumbs: [
        { name: "home", path: "/home" },
        { name: "photos", path: "/home/photos" },
      ],
      currentFolder: "/home/photos",
    });

    await waitFor(() => expect(roots).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByRole("button", { name: "Switch drive" })).not.toBeInTheDocument();
  });

  it("switches between the system and mounted volumes on Linux and macOS", async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn<(path: string) => void>();
    vi.spyOn(foldersApi, "fetchFolderRoots").mockResolvedValue({
      home: "/home/me",
      roots: [
        { name: "Home", path: "/home/me", kind: "home" },
        { name: "/", path: "/", kind: "root" },
        { name: "Camera", path: "/media/me/Camera", kind: "removable" },
        { name: "share", path: "/mnt/share", kind: "network" },
      ],
    });

    renderBar({
      breadcrumbs: [
        { name: "Camera", path: "/media/me/Camera" },
        { name: "DCIM", path: "/media/me/Camera/DCIM" },
      ],
      currentFolder: "/media/me/Camera/DCIM",
      onNavigate,
    });

    await user.click(await screen.findByRole("button", { name: "Switch drive" }));

    const camera = await screen.findByRole("menuitem", { name: "Camera" });
    expect(camera).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("menuitem", { name: "/" })).not.toHaveAttribute("aria-current");
    await user.hover(camera);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("/media/me/Camera");

    await user.click(screen.getByRole("menuitem", { name: "share" }));
    expect(onNavigate).toHaveBeenCalledWith("/mnt/share");
  });
});
