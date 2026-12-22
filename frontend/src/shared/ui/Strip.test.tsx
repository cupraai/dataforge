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
});
