import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import type { CardBadgeMode, GalleryDisplayMode } from "@/shared/types";
import { GalleryDisplayMenu } from "./GalleryDisplayMenu";

describe("GalleryDisplayMenu", () => {
  it("marks the active view, badges, and picture size and reports new choices", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: GalleryDisplayMode) => void>();
    const onBadgesChange = vi.fn<(value: CardBadgeMode) => void>();
    const onPictureSizeChange = vi.fn<(value: number) => void>();

    render(
      <GalleryDisplayMenu
        value="large"
        onChange={onChange}
        badges="full"
        onBadgesChange={onBadgesChange}
        pictureSize={268}
        onPictureSizeChange={onPictureSizeChange}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Display" }));

    expect(screen.getByRole("menuitemradio", { name: /^Cards with captions/ })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(screen.getByRole("menuitemradio", { name: /^List/ })).toHaveAttribute(
      "aria-checked",
      "false",
    );

    await user.click(screen.getByRole("menuitemradio", { name: /^List/ }));
    expect(onChange).toHaveBeenCalledWith("list");

    await user.click(screen.getByRole("menuitemradio", { name: /^Hidden/ }));
    expect(onBadgesChange).toHaveBeenCalledWith("hidden");

    fireEvent.change(screen.getByRole("slider", { name: "Picture size" }), {
      target: { value: "340" },
    });
    expect(onPictureSizeChange).toHaveBeenCalledWith(340);
  });

  it("switches modes with Ctrl+1, Ctrl+2 and Ctrl+3", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: GalleryDisplayMode) => void>();

    const { rerender } = render(<GalleryDisplayMenu value="large" onChange={onChange} />);

    await user.keyboard("{Control>}1{/Control}");
    expect(onChange).not.toHaveBeenCalled();

    await user.keyboard("{Control>}2{/Control}");
    rerender(<GalleryDisplayMenu value="small" onChange={onChange} />);
    await user.keyboard("{Control>}3{/Control}");
    rerender(<GalleryDisplayMenu value="list" onChange={onChange} />);
    await user.keyboard("{Control>}1{/Control}");

    expect(onChange.mock.calls).toEqual([["small"], ["list"], ["large"]]);
  });

  it("leaves Ctrl+Shift+digits to card badges", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: GalleryDisplayMode) => void>();
    const onBadgesChange = vi.fn<(value: CardBadgeMode) => void>();

    render(
      <GalleryDisplayMenu
        value="large"
        onChange={onChange}
        badges="full"
        onBadgesChange={onBadgesChange}
      />,
    );

    await user.keyboard("{Control>}{Shift>}2{/Shift}{/Control}");
    await user.keyboard("{Control>}{Shift>}[Digit3]{/Shift}{/Control}");

    expect(onChange).not.toHaveBeenCalled();
    expect(onBadgesChange.mock.calls).toEqual([["compact"], ["hidden"]]);
  });

  it("names each mode's shortcut on its menu item", async () => {
    const user = userEvent.setup();

    render(
      <GalleryDisplayMenu value="large" onChange={vi.fn<(value: GalleryDisplayMode) => void>()} />,
    );

    await user.click(screen.getByRole("button", { name: "Display" }));

    expect(screen.getByRole("menuitemradio", { name: /^Pictures only/ })).toHaveAttribute(
      "aria-keyshortcuts",
      "Control+2 Meta+2",
    );
  });

  it("closes on Escape", async () => {
    const user = userEvent.setup();

    render(
      <GalleryDisplayMenu value="small" onChange={vi.fn<(value: GalleryDisplayMode) => void>()} />,
    );

    await user.click(screen.getByRole("button", { name: "Display" }));
    expect(screen.getByRole("dialog", { name: "Display" })).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Display" })).toBeNull();
  });

  it("closes on a click outside the popover", async () => {
    const user = userEvent.setup();

    render(
      <div>
        <GalleryDisplayMenu value="small" onChange={vi.fn<(value: GalleryDisplayMode) => void>()} />
        <button type="button">Elsewhere</button>
      </div>,
    );

    await user.click(screen.getByRole("button", { name: "Display" }));
    await user.click(screen.getByRole("button", { name: "Elsewhere" }));

    expect(screen.queryByRole("dialog", { name: "Display" })).toBeNull();
  });
});
