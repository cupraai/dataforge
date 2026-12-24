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

  it("keeps the flakes and the drift that still fit when the view changes size", () => {
    const random = seeded();
    const before = fitSnowfield(null, 200, 120, random);
    before.drift.fill(3);

    const wider = fitSnowfield(before, 300, 120, random);
    expect(wider.flakes.slice(0, before.flakes.length)).toEqual(before.flakes);
    expect([wider.drift[199], wider.drift[200]]).toEqual([3, 0]);

    const narrower = fitSnowfield(before, 80, 120, random);
    expect(narrower.flakes.every(({ x }) => x < 80)).toBe(true);
    expect(narrower.drift).toHaveLength(80);
  });
});

describe("advanceSnowfield", () => {
  it("lets every flake fall", () => {
    const field = fitSnowfield(null, 200, 5000, seeded());
    field.flakes.forEach((flake) => (flake.y = 10));

    advanceSnowfield(field, 0.05, seeded());

    expect(field.flakes.every(({ y }) => y > 10)).toBe(true);
  });

  it("piles landed snow up to the drift's limit and sends new flakes from the top", () => {
    const random = seeded();
    const field = fitSnowfield(null, 120, 60, random);
    const count = field.flakes.length;

    for (let step = 0; step < 40_000; step += 1) advanceSnowfield(field, 0.05, random);

    expect(field.flakes).toHaveLength(count);
    expect(field.flakes.every(({ y }) => y < 60)).toBe(true);
    expect(Math.max(...field.drift)).toBeGreaterThan(2);
    expect([...field.drift].every((depth, column) => depth <= driftLimit(column))).toBe(true);
  });
});

it("draws whole art pixels only", () => {
  const random = seeded();
  const field = fitSnowfield(null, 120, 60, random);
  for (let step = 0; step < 200; step += 1) advanceSnowfield(field, 0.05, random);
  const fillRect = vi.fn<CanvasRenderingContext2D["fillRect"]>();
  const context = { clearRect: () => {}, fillRect } as unknown as CanvasRenderingContext2D;

  drawSnowfield(context, field);

  expect(fillRect.mock.calls.length).toBeGreaterThan(field.flakes.length);
  expect(fillRect.mock.calls.flat().every(Number.isInteger)).toBe(true);
});
