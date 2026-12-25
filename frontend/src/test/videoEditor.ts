import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect } from "vite-plus/test";

/** Every clip on the timeline whose name begins like this, e.g. ``clip.mp4, 00:00:00 to``. */
export const clipsNamed = (start: string) =>
  screen.queryAllByRole("button", {
    name: new RegExp(`^${start.replaceAll(".", "\\.")}`),
  });

/** Chooses a clip from the keyboard; ``add`` keeps what is chosen already. */
export function chooseClip(clip: HTMLElement, { add = false } = {}) {
  fireEvent.keyDown(clip, { key: "Enter", shiftKey: add });
}

/** Moves the playhead, retrying until the engine knows how long the project is. */
export async function seekTo(frame: number, timecode: string) {
  const playhead = await screen.findByRole<HTMLInputElement>("slider", { name: "Playhead" });
  await waitFor(() => {
    fireEvent.change(playhead, { target: { value: String(frame) } });
    expect(playhead).toHaveAttribute("aria-valuetext", timecode);
  });
  return playhead;
}

/** Presses one of the editor's keys, as from the page itself. */
export const pressKey = (key: string, held: KeyboardEventInit = {}) =>
  fireEvent.keyDown(document.body, { key, ...held });

export const statusBar = () => screen.getByRole("contentinfo", { name: "Status" });
