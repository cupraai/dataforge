import { render } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import { IdeogramBoxOverlay } from "./IdeogramBoxOverlay";

const BOXES = [
  { index: 0, top: 0, left: 0, bottom: 500, right: 500 },
  { index: 2, top: 500, left: 500, bottom: 1000, right: 1000 },
];

function boxes(container: HTMLElement) {
  return [...container.querySelectorAll(".ideogram-boxes__box")];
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
});
