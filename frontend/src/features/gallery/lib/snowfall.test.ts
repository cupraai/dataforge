import { describe, expect, it, vi } from "vite-plus/test";
import { advanceSnowfield, drawSnowfield, driftLimit, fitSnowfield } from "./snowfall";

/** A repeatable stand-in for Math.random. */
function seeded(seed = 1) {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

describe("fitSnowfield", () => {
  it("starts with snow all over the field, more of it on a larger one", () => {
    const small = fitSnowfield(null, 100, 60, seeded());
    const large = fitSnowfield(null, 400, 240, seeded());

    expect(large.flakes.length).toBeGreaterThan(small.flakes.length);
    expect(large.flakes.some(({ y }) => y < 80)).toBe(true);
    expect(large.flakes.some(({ y }) => y > 160)).toBe(true);
  });

  it("keeps the flakes, drift, and wisps that still fit when the view changes size", () => {
    const random = seeded();
    const before = fitSnowfield(null, 200, 120, random);
    before.drift.fill(9);
    before.nextGust = 0;
    advanceSnowfield(before, 1, random);
    expect(before.wisps.length).toBeGreaterThan(0);

    const wider = fitSnowfield(before, 300, 120, random);
    expect(wider.flakes.slice(0, before.flakes.length)).toEqual(before.flakes);
    expect([wider.drift[199], wider.drift[200]]).toEqual([before.drift[199], 0]);
    expect(wider.drift[199]).toBeGreaterThan(0);
    expect(wider.wisps).toEqual(before.wisps);

    const narrower = fitSnowfield(before, 80, 120, random);
    expect(narrower.flakes.every(({ x }) => x < 80)).toBe(true);
    expect(narrower.drift).toHaveLength(80);
    expect(narrower.wisps.every(({ x }) => x >= 0 && x < 80)).toBe(true);
    expect(narrower.gust?.swept ?? 0).toBeLessThanOrEqual(80 * 6);
  });
});

describe("advanceSnowfield", () => {
  it("lets every flake fall", () => {
    const field = fitSnowfield(null, 200, 5000, seeded());
    field.flakes.forEach((flake) => (flake.y = 10));

    advanceSnowfield(field, 0.05, seeded());

    expect(field.flakes.every(({ y }) => y > 10)).toBe(true);
  });

  it("forms snowy dunes and periodically sweeps them down with gusts", () => {
    const random = seeded();
    const field = fitSnowfield(null, 120, 60, random);
    const count = field.flakes.length;
    let driftDrops = 0;
    let prevTotal = 0;
    let peakHeight = 0;
    let peakWisps = 0;

    for (let step = 0; step < 40_000; step += 1) {
      advanceSnowfield(field, 0.05, random);
      const total = field.drift.reduce((sum, depth) => sum + depth, 0);
      if (total < prevTotal) driftDrops += 1;
      prevTotal = total;
      const maxDepth = Math.max(...field.drift);
      if (maxDepth > peakHeight) peakHeight = maxDepth;
      if (field.wisps.length > peakWisps) peakWisps = field.wisps.length;
    }

    expect(field.flakes).toHaveLength(count);
    expect(field.flakes.every(({ y }) => y < 60)).toBe(true);
    expect(peakHeight).toBeGreaterThanOrEqual(8);
    expect(Math.max(...field.drift) - Math.min(...field.drift)).toBeGreaterThanOrEqual(3);
    expect([...field.drift].every((depth, column) => depth <= driftLimit(column))).toBe(true);
    expect(driftDrops).toBeGreaterThan(0);
    expect(peakWisps).toBeGreaterThan(0);
  });

  it("sweeps falling flakes sideways and carves down dunes during a gust", () => {
    const random = seeded();
    const field = fitSnowfield(null, 200, 200, random);
    field.drift.fill(9);
    field.flakes.forEach((flake) => {
      flake.x = 100;
      flake.y = 20;
    });
    field.nextGust = 0;

    const beforeTotal = field.drift.reduce((sum, depth) => sum + depth, 0);
    for (let step = 0; step < 40; step += 1) advanceSnowfield(field, 0.05, random);
    const direction = field.gust?.direction ?? 0;
    const midWisps = field.wisps.length;
    const movedWithWind = field.flakes.every(({ x }) => (x - 100) * direction > 5);

    for (let step = 0; step < 160; step += 1) advanceSnowfield(field, 0.05, random);
    const afterTotal = field.drift.reduce((sum, depth) => sum + depth, 0);

    expect(direction).not.toBe(0);
    expect(movedWithWind).toBe(true);
    expect(midWisps).toBeGreaterThan(0);
    expect(afterTotal).toBeLessThan(beforeTotal * 0.75);
    expect(field.gust).toBeNull();
    expect(field.wisps).toHaveLength(0);
  });
});

describe("drawSnowfield", () => {
  it("draws compact flakes and whole art pixels including drifting wisps", () => {
    const random = seeded();
    const field = fitSnowfield(null, 120, 60, random);
    field.drift.fill(9);
    field.nextGust = 0;
    advanceSnowfield(field, 1, random);

    const fillRect = vi.fn<CanvasRenderingContext2D["fillRect"]>();
    const context = { clearRect: () => {}, fillRect } as unknown as CanvasRenderingContext2D;
    drawSnowfield(context, field);

    expect(field.wisps.length).toBeGreaterThan(0);
    expect(fillRect.mock.calls.length).toBeGreaterThan(field.flakes.length);
    expect(fillRect.mock.calls.flat().every(Number.isInteger)).toBe(true);

    // Every flake stays compact (at most 5 cells, within a 3x3 art-pixel box).
    const sample = fitSnowfield(null, 120, 80, seeded());
    sample.drift.fill(0);
    sample.wisps = [];
    const perFlakeCounts = sample.flakes.map((flake) => {
      const flakeRect = vi.fn<CanvasRenderingContext2D["fillRect"]>();
      drawSnowfield(
        { clearRect: () => {}, fillRect: flakeRect } as unknown as CanvasRenderingContext2D,
        { ...sample, flakes: [flake] },
      );
      return flakeRect.mock.calls.length;
    });
    expect(Math.min(...perFlakeCounts)).toBe(1);
    expect(Math.max(...perFlakeCounts)).toBe(5);
  });
});
