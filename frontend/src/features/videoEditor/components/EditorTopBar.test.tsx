import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { makeProject } from "@/test/videoProject";
import type { VideoProjectState } from "@/features/videoEditor/hooks/useVideoProject";
import type { MonitorMode } from "@/features/videoEditor/lib/sourceMonitor";
import type { Project } from "@/features/videoEditor/lib/timeline";
import { EditorTopBar, type ProjectActions } from "./EditorTopBar";

const none = () => vi.fn<() => void>();

function renderBar(
  overrides: Partial<ComponentProps<typeof EditorTopBar>> = {},
  saving: Partial<VideoProjectState> = {},
) {
  const state = {
    project: makeProject({ name: "Trip" }),
    folder: "/media/vacation",
    path: "/media/vacation/trip.video-project.json",
    saveState: "saved",
    saveError: null,
    commit: vi.fn<(next: Project) => void>(),
    flush: vi.fn<VideoProjectState["flush"]>(),
    saveAsCopy: vi.fn<VideoProjectState["saveAsCopy"]>(),
    ...saving,
  } as unknown as VideoProjectState;
  const project: ProjectActions = {
    onOpenProject: none(),
    onSettings: none(),
    onDuplicate: none(),
    onVersions: none(),
    onShortcuts: none(),
    onDelete: none(),
  };
  const props = {
    mode: "timeline" as const,
    onMode: vi.fn<(mode: MonitorMode) => void>(),
    sourceName: null,
    problems: 0,
    onFiles: none(),
    browserOpen: true,
    inspectorOpen: true,
    onToggleBrowser: none(),
    onToggleInspector: none(),
    project,
    onExport: none(),
    canExport: true,
    onBack: none(),
    ...overrides,
  };
  render(<EditorTopBar state={state} {...props} />);
  return { ...props, state, user: userEvent.setup() };
}

describe("EditorTopBar", () => {
  it("leads back to the folder it came from", async () => {
    const { user, onBack } = renderBar();
    await user.click(screen.getByRole("button", { name: "vacation" }));
    await user.click(screen.getByRole("button", { name: "Back to gallery" }));
    expect(onBack).toHaveBeenCalledTimes(2);
  });

  it("renames the project in one step, and not at all on Escape or without a name", async () => {
    const { user, state } = renderBar();
    const name = screen.getByRole("textbox", { name: "Project name" });

    await user.clear(name);
    await user.type(name, "Summer{Escape}");
    expect(name).toHaveValue("Trip");
    await user.clear(name);
    await user.tab();
    expect(name).toHaveValue("Trip");
    expect(state.commit).not.toHaveBeenCalled();

    await user.clear(name);
    await user.type(name, " Summer {Enter}");
    expect(state.commit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ name: "Summer" }),
    );
  });

  it("switches the monitor to the picked file once there is one", async () => {
    const { user } = renderBar();
    expect(screen.getByRole("radio", { name: "Source" })).toBeDisabled();

    const { onMode } = renderBar({ sourceName: "beach.mp4" });
    await user.click(screen.getByRole("radio", { name: "beach.mp4" }));
    expect(onMode).toHaveBeenCalledWith("source");
  });

  it("says how many files need a decision and leads to them", async () => {
    const { user, onFiles } = renderBar({ problems: 1 });
    await user.click(screen.getByRole("button", { name: "1 file to settle" }));
    expect(onFiles).toHaveBeenCalled();
  });

  it("offers a way out when a save failed or was overtaken", async () => {
    const failed = renderBar({}, { saveState: "error", saveError: "Disk full" });
    await failed.user.hover(screen.getByText("Not saved"));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Disk full");
    await failed.user.click(screen.getByRole("button", { name: "Try again" }));
    expect(failed.state.flush).toHaveBeenCalled();

    const overtaken = renderBar({}, { saveState: "conflict" });
    await overtaken.user.click(screen.getByRole("button", { name: "Save as a new draft" }));
    expect(overtaken.state.saveAsCopy).toHaveBeenCalled();
  });

  it("keeps what needs a saved project off until there is one", async () => {
    const { user, project } = renderBar({}, { path: null, saveState: "new" });
    expect(screen.getByText("Not saved yet")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Project" }));
    expect(screen.getByRole("menuitem", { name: /^Versions/ })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: /^Delete project/ })).toBeDisabled();
    await user.click(screen.getByRole("menuitem", { name: /^Open a project/ }));
    expect(project.onOpenProject).toHaveBeenCalled();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});
