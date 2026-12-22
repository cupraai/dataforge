import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import { BarList, type BarListRow } from "./BarList";

const ROWS: BarListRow[] = [
  { id: "jpg", label: "JPG", count: 80 },
  { id: "png", label: "PNG", count: 20 },
];

describe("BarList", () => {
  it("renders interactive rows with pressed state when onPick is provided", async () => {
    const user = userEvent.setup();
    const onPick = vi.fn<(row: BarListRow) => void>();

    render(<BarList rows={ROWS} picked="jpg" onPick={onPick} label="Formats" />);

    const jpg = screen.getByRole("button", { name: /JPG/ });
    const png = screen.getByRole("button", { name: /PNG/ });
    expect(jpg).toHaveAttribute("aria-pressed", "true");
    expect(png).toHaveAttribute("aria-pressed", "false");

    await user.click(png);
    expect(onPick).toHaveBeenCalledWith(ROWS[1]);
  });

  it("renders plain informational rows without buttons when onPick is omitted", () => {
    render(<BarList rows={ROWS} label="Aspect ratio" />);

    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.getByText("JPG")).toBeInTheDocument();
    expect(screen.getByText("80")).toBeInTheDocument();
  });
});
