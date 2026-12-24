import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import { RangeChart, type ChartRange } from "./RangeChart";

const BINS = [0, 50, 100, 200, 400] as const;
const VALUES = [10, 20, 75, 150, 180, 450];

describe("RangeChart", () => {
  it("puts each axis label under the edge of the bin it names", () => {
    const { container } = render(
      <RangeChart
        values={[]}
        bins={[0, 40, 80, 120, 160, 200, 240, 280, 320, 360, 400]}
        value={null}
        unit=" chars"
        label="Caption length"
      />,
    );
    const stops = [...container.querySelectorAll<HTMLElement>(".range-chart__axis > span")];
    expect(stops.map((stop) => [stop.textContent, stop.style.left])).toEqual([
      ["0", "0%"],
      ["120", "30%"],
      ["280", "70%"],
      ["400 chars", "100%"],
    ]);
  });

  it("selects a single bin or brushed range and clears when re-selecting the same range", () => {
    const onChange = vi.fn<(range: ChartRange | null) => void>();
    const { rerender } = render(
      <RangeChart
        values={VALUES}
        bins={BINS}
        value={null}
        unit=" chars"
        label="Caption length"
        onChange={onChange}
      />,
    );

    const group = screen.getByRole("group", { name: "Caption length" });
    vi.spyOn(group, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 0, width: 200, height: 64 }),
    );

    // Drag across bins 1 and 2 ([50, 200]).
    fireEvent.pointerDown(group, { button: 0, clientX: 60, pointerId: 1 });
    fireEvent.pointerMove(group, { clientX: 120, pointerId: 1 });
    fireEvent.pointerUp(group, { pointerId: 1 });
    expect(onChange).toHaveBeenCalledWith([50, 200]);

    // Re-selecting the same active range clears it.
    rerender(
      <RangeChart
        values={VALUES}
        bins={BINS}
        value={[50, 200]}
        unit=" chars"
        label="Caption length"
        onChange={onChange}
      />,
    );
    const buttons = screen.getAllByRole("button");
    expect(buttons[1]).toHaveAttribute("aria-pressed", "true");
    expect(buttons[2]).toHaveAttribute("aria-pressed", "true");
    expect(buttons[0]).toHaveAttribute("aria-pressed", "false");

    fireEvent.pointerDown(group, { button: 0, clientX: 60, pointerId: 2 });
    fireEvent.pointerMove(group, { clientX: 120, pointerId: 2 });
    fireEvent.pointerUp(group, { pointerId: 2 });
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("supports keyboard activation on individual bins and renders non-interactively without onChange", () => {
    const onChange = vi.fn<(range: ChartRange | null) => void>();
    const { rerender } = render(
      <RangeChart
        values={VALUES}
        bins={BINS}
        value={null}
        label="Caption length"
        onChange={onChange}
      />,
    );

    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(4);
    fireEvent.click(buttons[3], { detail: 0 });
    expect(onChange).toHaveBeenCalledWith([200, null]);

    rerender(<RangeChart values={VALUES} bins={BINS} value={null} label="Caption length" />);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });
});
