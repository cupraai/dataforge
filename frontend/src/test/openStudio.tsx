import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, vi } from "vite-plus/test";
import type { ComfyPresetSummary, StudioProject, StudioTakesResponse } from "@/shared/types";
import { HOME_PATH } from "@/test/fixtures";
import { makeItem } from "@/test/galleryItemDialog";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithProviders } from "@/test/renderWithProviders";
import { makePreset, makeReference, makeStory } from "@/test/studio";
import { StudioWorkspace } from "@/workspaces/studio/components/StudioWorkspace";

export const STUDIO_PATH = `${HOME_PATH}\\story.studio-project.json`;

export const STUDIO_REFERENCES = [
  makeReference("mara", "Mara"),
  makeReference("tomas", "Tomas"),
  makeReference("harbor", "Harbor"),
  makeReference("wind", "Storm wind", { kind: "audio", file: "wind.wav" }),
];

export const STUDIO_FILES = ["mara.png", "tomas.png", "harbor.png", "wind.wav", "lantern.png"].map(
  (name) => makeItem(name),
);

/** Opens a story in Studio. A test that edits it has to end with ``saved()``. */
export async function openStudio(
  story: Partial<StudioProject> = {},
  presets: ComfyPresetSummary[] = [makePreset()],
  found: Partial<StudioTakesResponse> = {},
) {
  const project = makeStory({ references: STUDIO_REFERENCES, ...story });
  const backend = installMockBackend({
    studioProjects: [{ path: STUDIO_PATH, folder: HOME_PATH, project }],
    studioTakes: { [STUDIO_PATH]: found },
    comfyPresets: presets,
  });
  const onExit = vi.fn<() => void>();
  const onOpenVideoProject = vi.fn<(path: string) => void>();
  const onShowFolder = vi.fn<(path: string) => void>();
  renderWithProviders(
    <StudioWorkspace
      path={STUDIO_PATH}
      items={STUDIO_FILES}
      onExit={onExit}
      onOpenVideoProject={onOpenVideoProject}
      onShowFolder={onShowFolder}
    />,
  );
  // What its workflow takes is known once the presets are read.
  await screen.findByText(/^Takes .*\.$|not in the presets folder/);
  const user = userEvent.setup();
  /** Leaves, which saves everything first, and reads what is in the file then. */
  const saved = async () => {
    await user.click(screen.getByRole("button", { name: "Back to gallery" }));
    await waitFor(() => expect(onExit).toHaveBeenCalled());
    return backend.savedStory(STUDIO_PATH)!;
  };
  return { user, saved, backend, onExit, onOpenVideoProject, onShowFolder };
}

export const promptsIn = (story: StudioProject) =>
  story.items.filter((item) => item.type === "prompt");

export const orderOf = (story: StudioProject) => story.items.map((item) => item.id).join(" ");
