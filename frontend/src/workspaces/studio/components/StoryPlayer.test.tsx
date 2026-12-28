import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { makeItem } from "@/test/galleryItemDialog";
import { makePrompt, makeTake } from "@/test/studio";
import { StoryPlayer } from "./StoryPlayer";

const shots = ["quay", "storm", "lamp"].map((id, index) => ({
  promptId: id,
  label: `${index + 1}. ${id}`,
  take: makeTake(makePrompt(id), 1, { item: makeItem(id === "storm" ? "storm.mp4" : `${id}.png`) }),
}));
const now = () => screen.getByRole("button", { current: true }).getAttribute("aria-label");
const key = (name: string) => fireEvent.keyDown(screen.getByRole("dialog"), { key: name });
const wait = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};

describe("the player", () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "setTimeout"],
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  });
  afterEach(() => vi.useRealTimers());

  it("shows a picture for a while, a clip for as long as it is, and stops at the end", () => {
    render(<StoryPlayer shots={shots} onClose={vi.fn<() => void>()} />);

    expect(now()).toBe("1. quay");
    wait(3200);
    expect(now()).toBe("2. storm");
    // Only the clip itself says when it is over.
    wait(20_000);
    expect(now()).toBe("2. storm");
    fireEvent.ended(screen.getByLabelText("2. storm", { selector: "video" }));
    expect(now()).toBe("3. lamp");
    wait(3200);
    expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    expect(now()).toBe("1. quay");
  });

  it("follows the keys, and waits while it is paused", () => {
    render(<StoryPlayer shots={shots} onClose={vi.fn<() => void>()} />);

    key(" ");
    wait(10_000);
    expect(now()).toBe("1. quay");
    key("End");
    expect(now()).toBe("3. lamp");
    key("ArrowLeft");
    expect(now()).toBe("2. storm");
    fireEvent.click(screen.getByRole("button", { name: "1. quay" }));
    key(" ");
    wait(3200);
    expect(now()).toBe("2. storm");
  });

  it("passes over a clip that cannot be played", () => {
    render(<StoryPlayer shots={shots} onClose={vi.fn<() => void>()} />);
    key("ArrowRight");
    fireEvent.error(screen.getByLabelText("2. storm", { selector: "video" }));
    expect(now()).toBe("3. lamp");
  });
});
