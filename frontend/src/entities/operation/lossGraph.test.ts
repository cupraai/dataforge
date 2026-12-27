import { describe, expect, it } from "vite-plus/test";
import {
  LOSS_GRAPH_HEIGHT,
  LOSS_GRAPH_WIDTH,
  lossGraphGeometry,
  lossRange,
  nearestPointIndex,
  smoothLoss,
} from "./lossGraph";

describe("smoothLoss", () => {
  it("starts at the first loss and follows a steady one exactly", () => {
    expect(smoothLoss([0.4, 0.4, 0.4]).map((loss) => loss.toFixed(6))).toEqual([
      "0.400000",
      "0.400000",
      "0.400000",
    ]);
  });

  it("damps a single spike", () => {
    const [, spiked] = smoothLoss([0.1, 1.1]);

    expect(spiked).toBeGreaterThan(0.1);
    expect(spiked).toBeLessThan(1.1);
  });
});

describe("lossRange", () => {
  it("leaves a lone spike out of the range", () => {
    const losses = [...Array.from({ length: 99 }, () => 0.1), 5];

    const [, high] = lossRange(losses);

    expect(high).toBeLessThan(1);
  });

  it("opens a flat loss into a band", () => {
    const [low, high] = lossRange([0.2, 0.2]);

    expect(low).toBeLessThan(0.2);
    expect(high).toBeGreaterThan(0.2);
  });
});

describe("lossGraphGeometry", () => {
  it("needs two points to draw a line", () => {
    expect(lossGraphGeometry([])).toBeNull();
    expect(lossGraphGeometry([{ step: 1, loss: 0.1 }])).toBeNull();
  });

  it("spans the box, the falling loss from top left to bottom right", () => {
    const geometry = lossGraphGeometry([
      { step: 1, loss: 0.3 },
      { step: 2, loss: 0.2 },
      { step: 3, loss: 0.1 },
    ])!;

    expect(geometry.xs).toEqual([0, LOSS_GRAPH_WIDTH / 2, LOSS_GRAPH_WIDTH]);
    expect(geometry.rawYs[0]).toBeLessThan(geometry.rawYs[2]);
    expect(Math.min(...geometry.rawYs)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...geometry.rawYs)).toBeLessThanOrEqual(LOSS_GRAPH_HEIGHT);
    expect(geometry.areaPath.endsWith("Z")).toBe(true);
  });

  it("finds the first point with the lowest loss", () => {
    const geometry = lossGraphGeometry([
      { step: 1, loss: 0.3 },
      { step: 2, loss: 0.1 },
      { step: 3, loss: 0.2 },
      { step: 4, loss: 0.1 },
    ])!;

    expect(geometry.lowestIndex).toBe(1);
  });
});

describe("nearestPointIndex", () => {
  it("finds the closest drawn point", () => {
    const xs = [0, 100, 200, 300];

    expect(nearestPointIndex(xs, -10)).toBe(0);
    expect(nearestPointIndex(xs, 140)).toBe(1);
    expect(nearestPointIndex(xs, 160)).toBe(2);
    expect(nearestPointIndex(xs, 400)).toBe(3);
  });
});
