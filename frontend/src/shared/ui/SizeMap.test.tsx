import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { SizeMap, type SizeMapBucket } from "./SizeMap";

describe("SizeMap", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("groups equal dimensions, highlights below-threshold buckets, and picks on click or Enter", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 0, width: 400, height: 260 }),
    );
    const onPick = vi.fn<(bucket: SizeMapBucket) => void>();

    render(
      <SizeMap
        items={[
          { width: 1920, height: 1080 },
          { width: 1920, height: 1080 },
          { width: 640, height: 480 },
        ]}
        onPick={onPick}
      />,
    );

    const largeDot = screen.getByRole("button", { name: "1920 × 1080, 2 files" });
    const smallDot = screen.getByRole("button", { name: "640 × 480, 1 file" });

    expect(largeDot).not.toHaveClass("size-map__dot--low");
    expect(smallDot).toHaveClass("size-map__dot--low");

    fireEvent.mouseEnter(largeDot);
    expect(screen.getByRole("tooltip")).toHaveTextContent("1920 × 1080: 2 files");

    fireEvent.click(largeDot);
    expect(onPick).toHaveBeenCalledWith({ width: 1920, height: 1080, count: 2 });

    fireEvent.keyDown(smallDot, { key: "Enter" });
    expect(onPick).toHaveBeenLastCalledWith({ width: 640, height: 480, count: 1 });
  });

  it("stretches only the axis an outlier lies on, with grid stops that reach it", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 0, width: 400, height: 260 }),
    );
    const usual = { width: 1920, height: 1080 };
    const draw = (outliers: { width: number; height: number }[]) => {
      const { container, unmount } = render(
        <SizeMap items={[usual, ...outliers]} onPick={() => undefined} />,
      );
      const dot = screen.getByRole("button", { name: "1920 × 1080, 1 file" });
      const drawn = {
        x: Number(dot.getAttribute("cx")),
        y: Number(dot.getAttribute("cy")),
        stops: [...container.querySelectorAll("text")].map((text) => text.textContent),
      };
      unmount();
      return drawn;
    };

    const plain = draw([]);
    const wide = draw([{ width: 12_000, height: 800 }]);
    const tall = draw([{ width: 800, height: 12_000 }]);

    expect(wide.x).toBeLessThan(plain.x);
    expect(wide.y).toBe(plain.y);
    expect(wide.stops).toContain("10240");

    expect(tall.y).toBeGreaterThan(plain.y);
    expect(tall.x).toBe(plain.x);
    expect(tall.stops).toContain("10240");
  });
});
