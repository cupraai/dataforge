import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createPortal } from "react-dom";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { openableCardProps } from "./cardClick";

function Card({ open }: { open: () => void }) {
  return (
    /* oxlint-disable-next-line
       jsx-a11y/no-noninteractive-element-interactions,
       jsx-a11y/no-noninteractive-tabindex */
    <article aria-label="Card" {...openableCardProps(open)}>
      <p>Body text</p>
      <button type="button">Nested</button>
      <div role="region" aria-label="Log" tabIndex={0}>
        Log line
      </div>
      {createPortal(<p>Portaled text</p>, document.body)}
    </article>
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("openableCardProps", () => {
  it("opens on the card's own surface but leaves nested controls and portals alone", async () => {
    const user = userEvent.setup();
    const open = vi.fn<() => void>();
    render(<Card open={open} />);

    await user.click(screen.getByRole("button", { name: "Nested" }));
    await user.click(screen.getByRole("region", { name: "Log" }));
    await user.click(screen.getByText("Portaled text"));
    expect(open).not.toHaveBeenCalled();

    await user.click(screen.getByText("Body text"));
    expect(open).toHaveBeenCalledOnce();
  });

  it("opens on Enter or Space while the card itself has focus", async () => {
    const user = userEvent.setup();
    const open = vi.fn<() => void>();
    render(<Card open={open} />);

    screen.getByRole("button", { name: "Nested" }).focus();
    await user.keyboard("{Enter}");
    expect(open).not.toHaveBeenCalled();

    screen.getByRole("article", { name: "Card" }).focus();
    await user.keyboard("{Enter}");
    await user.keyboard(" ");
    expect(open).toHaveBeenCalledTimes(2);
  });

  it("does not open when the click ends a text selection", () => {
    const open = vi.fn<() => void>();
    render(<Card open={open} />);
    vi.spyOn(window, "getSelection").mockReturnValue({ isCollapsed: false } as Selection);

    fireEvent.click(screen.getByText("Body text"));

    expect(open).not.toHaveBeenCalled();
  });
});
