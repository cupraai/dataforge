import { render } from "@testing-library/react";
import type { LucideIcon, LucideIconNode } from "lucide-react";
import { describe, expect, it } from "vite-plus/test";
import * as icons from "@/shared/icons";
import { fitIconNodes, iconDataOf } from "@/shared/lib/iconFit";
import { Icon } from "@/shared/ui/Icon";

const middleOfPixel = (value: number) => Math.abs((value % 1) - 0.5) < 0.001;
const attribute = (node: LucideIconNode, name: string) =>
  Number((node[1] as Record<string, unknown>)[name]);

describe("fitIconNodes", () => {
  it("puts straight lines on the middle of a pixel", () => {
    // Lucide's list-filter: lines at 6, 12 and 18 of 24 units, so 4, 8 and 12 px at 16 px.
    const [line] = fitIconNodes([["path", { d: "M2 5h20M6 12h12M9 19h6" }]], 16)!;
    const rows = [...String((line[1] as { d: string }).d).matchAll(/M[\d.]+ ([\d.]+)/g)].map(
      ([, y]) => Number(y),
    );
    expect(rows).toHaveLength(3);
    expect(rows.every(middleOfPixel)).toBe(true);
    // Same distance above and below the middle one.
    expect(rows[1] - rows[0]).toBe(rows[2] - rows[1]);
  });

  it("puts the outermost points of a circle on pixels and keeps it round", () => {
    const [circle] = fitIconNodes([["circle", { cx: 12, cy: 12, r: 10 }]], 16)!;
    expect(attribute(circle, "rx")).toBe(attribute(circle, "ry"));
    expect(middleOfPixel(attribute(circle, "cx") - attribute(circle, "rx"))).toBe(true);
    expect(middleOfPixel(attribute(circle, "cy") + attribute(circle, "ry"))).toBe(true);
  });

  it("reads arc flags that stand without a separator", () => {
    const [arc] = fitIconNodes([["path", { d: "M4 12a8 8 0 0116 0" }]], 24)!;
    expect((arc[1] as { d: string }).d).toMatch(/^M\S+ \S+A\S+ \S+ 0 0 1 \S+ \S+$/);
  });

  it("leaves drawings made of filled shapes alone", () => {
    expect(fitIconNodes([["path", { d: "M0 0h24v24z", stroke: "none" }]], 16)).toBeNull();
  });
});

describe("Icon", () => {
  const all: [string, LucideIcon][] = Object.entries(icons);

  it("finds and fits the drawing of every icon in the registry", () => {
    const broken = all.filter(([, icon]) => {
      const drawing = iconDataOf(icon)?.node ?? [];
      return (
        drawing.length === 0 ||
        [12, 14, 16, 20, 24].some((pixels) =>
          /NaN|null,/.test(JSON.stringify(fitIconNodes(drawing, pixels)) ?? ""),
        )
      );
    });
    expect(broken.map(([name]) => name)).toEqual([]);
  });

  it("draws for the pixels it covers and keeps the icon's class", () => {
    const { container } = render(<Icon icon={icons.iconSearch} />);
    const svg = container.querySelector("svg")!;
    expect(svg).toHaveClass("lucide-search");
    expect(svg).toHaveAttribute("viewBox", "0 0 16 16");
    expect(svg).toHaveAttribute("aria-hidden", "true");
  });

  it("keeps the anvil buddy on its own grid, which its styles animate", () => {
    const { container } = render(<Icon icon={icons.iconAnvilBuddy} />);
    expect(container.querySelector("svg")).toHaveAttribute("viewBox", "0 0 24 24");
  });
});
