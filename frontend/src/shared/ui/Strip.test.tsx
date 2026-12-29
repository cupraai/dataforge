import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import { Strip, type StripTick } from "./Strip";

interface SampleItem {
  name: string;
  length: number;
  issue?: boolean;
}

const ITEMS: SampleItem[] = Array.from({ length: 10 }, (_, index) => ({
  name: `img_${index}.jpg`,
  length: index * 40,
  issue: index === 3,
}));

const mapTick = (item: SampleItem): StripTick => ({
  height: item.length / 400,
  tone: item.issue ? "attn" : item.length > 0 ? "ok" : "none",
  name: item.name,
  detail: item.issue ? "Caption issue" : `${item.length} characters`,
});

describe("Strip", () => {
  it("renders a flat non-interactive baseline when empty while preserving its height", () => {
    const { container } = render(
      <Strip
        items={[]}
        tick={mapTick}
        height={26}
        onSeek={vi.fn<(index: number) => void>()}
        label="Folder overview"
      />,
    );

    const strip = screen.getByRole("img", { name: "Folder overview" });
    expect(strip).toHaveClass("strip--empty");
    expect(strip.style.height).toBe("26px");
    expect(container.querySelector(".strip__window")).toBeNull();
  });

  it("seeks on pointer click/drag and keyboard arrows, Home, and End", () => {
    const onSeek = vi.fn<(index: number) => void>();
    render(
      <Strip
        items={ITEMS}
        tick={mapTick}
        windowRange={[2, 5]}
        activeIndex={2}
        onSeek={onSeek}
        label="Folder overview"
      />,
    );

    const slider = screen.getByRole("slider", { name: "Folder overview" });
    vi.spyOn(slider, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 0, width: 200, height: 26 }),
    );

    fireEvent.pointerDown(slider, { button: 0, clientX: 110, pointerId: 1 });
    expect(onSeek).toHaveBeenLastCalledWith(5);

    fireEvent.pointerMove(slider, { clientX: 190, pointerId: 1 });
    expect(onSeek).toHaveBeenLastCalledWith(9);
    fireEvent.pointerUp(slider, { pointerId: 1 });

    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(onSeek).toHaveBeenLastCalledWith(3);

    fireEvent.keyDown(slider, { key: "Home" });
    expect(onSeek).toHaveBeenLastCalledWith(0);

    fireEvent.keyDown(slider, { key: "End" });
    expect(onSeek).toHaveBeenLastCalledWith(9);
  });

  it("shows and hides the hover preview card for the pointed tick", () => {
    const { container } = render(<Strip items={ITEMS} tick={mapTick} label="Folder overview" />);

    const strip = screen.getByRole("img", { name: "Folder overview" });
    vi.spyOn(strip, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 0, width: 200, height: 26 }),
    );

    fireEvent.pointerMove(strip, { clientX: 70 });
    expect(container.querySelector(".strip__tip-name")).toHaveTextContent("img_3.jpg");
    expect(container.querySelector(".strip__tip-detail")).toHaveTextContent("Caption issue");

    fireEvent.pointerLeave(strip);
    expect(container.querySelector(".strip__tip")).toBeNull();
  });

  it("paints partial fill inside a solid uncompleted tick", () => {
    const fillRect = vi.fn<CanvasRenderingContext2D["fillRect"]>();
    const context = {
      setTransform: vi.fn<() => void>(),
      clearRect: vi.fn<() => void>(),
      beginPath: vi.fn<() => void>(),
      rect: vi.fn<() => void>(),
      fill: vi.fn<() => void>(),
      save: vi.fn<() => void>(),
      clip: vi.fn<() => void>(),
      restore: vi.fn<() => void>(),
      fillRect,
      fillStyle: "",
    } as unknown as CanvasRenderingContext2D;
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context);
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue(DOMRect.fromRect({ x: 0, y: 0, width: 200, height: 6 }));

    try {
      render(
        <Strip
          items={[0, 1]}
          tick={(index) =>
            index === 0
              ? { height: 1, tone: "run" }
              : { height: 1, tone: "dim", fill: 0.5, fillTone: "run" }
          }
          height={6}
          solid
          showTooltip={false}
          label="Job progress"
        />,
      );

      expect(fillRect).toHaveBeenCalledTimes(1);
      const [, , fillWidth, fillHeight] = fillRect.mock.calls[0];
      expect(fillHeight).toBe(6);
      // Half of one 98px-wide segment in a 200px bar (slot 100px minus 2px gap).
      expect(fillWidth).toBeCloseTo(49, 0);
    } finally {
      getContext.mockRestore();
      rectSpy.mockRestore();
    }
  });
});
