import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import type { VideoProjectExportState } from "@/shared/types";
import { makeProject } from "@/test/videoProject";
import type { VideoProjectState } from "@/features/videoEditor/hooks/useVideoProject";
import { EditorTopBar } from "./EditorTopBar";

function renderBar(latestExport: VideoProjectExportState) {
  const state = {
    project: makeProject(),
    path: null,
    saveState: "saved",
    saveError: null,
  } as unknown as VideoProjectState;
  render(
    <EditorTopBar
      state={state}
      latestExport={latestExport}
      onCancelExport={vi.fn<() => void>()}
      onDismissExport={vi.fn<() => void>()}
      onOpenExport={vi.fn<() => void>()}
      browserOpen
      inspectorOpen
      onToggleBrowser={vi.fn<() => void>()}
      onToggleInspector={vi.fn<() => void>()}
      menuOpen={false}
      onMenuOpenChange={vi.fn<(open: boolean) => void>()}
      onOpenProject={vi.fn<() => void>()}
      onSettings={vi.fn<() => void>()}
      onDuplicate={vi.fn<() => void>()}
      onVersions={vi.fn<() => void>()}
      onDelete={vi.fn<() => void>()}
      onExport={vi.fn<() => void>()}
      canExport
      onBack={vi.fn<() => void>()}
    />,
  );
}

const finished: VideoProjectExportState = {
  id: "e",
  folder: "/media",
  status: "completed",
  progress: 1,
  output_path: "/media/trip-edited.mp4",
  output_name: "trip-edited.mp4",
  project_name: "Trip",
  started_at: "",
};

describe("EditorTopBar export status", () => {
  it("reports what the finished file measures", () => {
    renderBar({ ...finished, loudness_lufs: -14.04, true_peak_db: -1.2 });

    expect(screen.getByText("-14.0 LUFS · peak -1.2 dBTP")).toBeInTheDocument();
  });

  it("warns when the exported sound reaches full scale", async () => {
    const user = userEvent.setup();
    renderBar({ ...finished, loudness_lufs: -6, true_peak_db: 2.3 });

    await user.hover(screen.getByText(/peak 2\.3 dBTP · clipped/));
    expect(await screen.findByRole("tooltip")).toHaveTextContent(/will distort/);
  });

  it("shows the whole message when the window is too narrow for it", async () => {
    const user = userEvent.setup();
    renderBar(finished);

    const message = screen.getByText("Exported trip-edited.mp4");
    Object.defineProperty(message, "scrollWidth", { configurable: true, value: 180 });
    Object.defineProperty(message, "clientWidth", { configurable: true, value: 60 });
    await user.hover(message);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Exported trip-edited.mp4");
  });

  it("says nothing about a level it could not measure", () => {
    renderBar(finished);

    expect(screen.queryByText(/LUFS|dBTP/)).not.toBeInTheDocument();
  });
});
