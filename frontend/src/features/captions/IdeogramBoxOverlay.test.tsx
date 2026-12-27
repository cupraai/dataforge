import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import type { IdeogramBoxBounds } from "@/entities/caption/ideogramCaption";
import { IdeogramBoxOverlay } from "./IdeogramBoxOverlay";

const BOXES = [
  { index: 0, top: 0, left: 0, bottom: 500, right: 500, desc: "red jacket" },
  { index: 2, top: 500, left: 500, bottom: 1000, right: 1000, desc: "ceramic mug" },
];

function boxes(container: HTMLElement) {
  return [...container.querySelectorAll(".ideogram-boxes__box")];
}

function renderInteractive(activeIndex: number | null = null) {
  const onSelect = vi.fn<(index: number | null) => void>();
  const onBoxChange = vi.fn<(index: number, next: IdeogramBoxBounds) => void>();
  const view = render(
    <div>
      <img src="test.png" alt="sample" />
      <IdeogramBoxOverlay
        boxes={BOXES}
        activeIndex={activeIndex}
        onSelect={onSelect}
        onBoxChange={onBoxChange}
      />
    </div>,
  );
  const img = view.container.querySelector("img")!;
  Object.defineProperty(img, "naturalWidth", { value: 1000, configurable: true });
  Object.defineProperty(img, "naturalHeight", { value: 1000, configurable: true });
  Object.defineProperty(img, "offsetWidth", { value: 500, configurable: true });
  Object.defineProperty(img, "offsetHeight", { value: 500, configurable: true });
  fireEvent.load(img);
  return { ...view, onSelect, onBoxChange };
}

describe("IdeogramBoxOverlay", () => {
  it("brings the edited element's box forward and steps the others back", () => {
    const { container } = render(<IdeogramBoxOverlay boxes={BOXES} activeIndex={2} />);

    expect(container.firstElementChild).toHaveClass("ideogram-boxes--focused");
    expect(
      boxes(container).map((box) => box.classList.contains("ideogram-boxes__box--active")),
    ).toEqual([false, true]);
  });

  it("shows every box alike outside an element, or in one without a box", () => {
    for (const activeIndex of [null, 1]) {
      const { container, unmount } = render(
        <IdeogramBoxOverlay boxes={BOXES} activeIndex={activeIndex} />,
      );

      expect(container.firstElementChild).not.toHaveClass("ideogram-boxes--focused");
      expect(container.querySelector(".ideogram-boxes__box--active")).toBeNull();
      unmount();
    }
  });

  it("selects and deselects a box when clicking its numbered tag", async () => {
    const user = userEvent.setup();
    const { onSelect, rerender } = renderInteractive(null);

    await user.click(screen.getByRole("button", { name: "Element 3: ceramic mug" }));
    expect(onSelect).toHaveBeenCalledWith(2);

    rerender(
      <div>
        <img src="test.png" alt="sample" />
        <IdeogramBoxOverlay
          boxes={BOXES}
          activeIndex={2}
          onSelect={onSelect}
          onBoxChange={vi.fn<(index: number, next: IdeogramBoxBounds) => void>()}
        />
      </div>,
    );
    await user.click(screen.getByRole("button", { name: "Element 3: ceramic mug" }));
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });

  it("renders eight resize handles on the selected box and nudges bounds via keyboard", () => {
    const { onBoxChange } = renderInteractive(0);

    const surface = screen.getByRole("button", { name: "Move Box 1" });
    fireEvent.keyDown(surface, { key: "ArrowRight" });
    expect(onBoxChange).toHaveBeenLastCalledWith(0, {
      top: 0,
      left: 10,
      bottom: 500,
      right: 510,
    });

    const seHandle = screen.getByRole("button", { name: "Box 1 bottom-right corner" });
    fireEvent.keyDown(seHandle, { key: "ArrowDown", shiftKey: true });
    expect(onBoxChange).toHaveBeenLastCalledWith(0, {
      top: 0,
      left: 0,
      bottom: 550,
      right: 500,
    });
  });
});
