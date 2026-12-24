/** Everything here is in art pixels, the cells of the low-resolution canvas under the gallery. */

/** From far to near: closer flakes are larger, faster, and clearer. */
const DEPTHS = [
  { speed: 7, opacity: 0.55, sprite: ["#"] },
  { speed: 11, opacity: 0.7, sprite: ["##", "##"] },
  {
    speed: 15,
    opacity: 0.85,
    sprite: ["...#...", ".#.#.#.", "..###..", "###.###", "..###..", ".#.#.#.", "...#..."],
  },
] as const;

/** The depth of each flake in turn, so every size of field gets the same mix. */
const DEPTH_CYCLE = [0, 1, 0, 0, 1, 0, 2, 0, 1, 0] as const;
const CELLS_PER_FLAKE = 650;
const DRIFT_OPACITY = 0.4;

interface Flake {
  depth: (typeof DEPTH_CYCLE)[number];
  /** The middle of the path it sways around. */
  x: number;
  y: number;
  speed: number;
  sway: number;
  swayRate: number;
  phase: number;
}

export interface Snowfield {
  columns: number;
  rows: number;
  flakes: Flake[];
  /** How deep the snow lies on the bottom edge, per column. */
  drift: Uint8Array;
}

function makeFlake(index: number, columns: number, y: number, random: () => number): Flake {
  const depth = DEPTH_CYCLE[index % DEPTH_CYCLE.length];
  return {
    depth,
    x: random() * columns,
    y,
    speed: DEPTHS[depth].speed * (0.8 + random() * 0.4),
    sway: 1 + random() * 3,
    swayRate: 0.5 + random(),
    phase: random() * Math.PI * 2,
  };
}

/** Snow for a field of this size; what already fell in `previous` stays where it is. */
export function fitSnowfield(
  previous: Snowfield | null,
  columns: number,
  rows: number,
  random: () => number = Math.random,
): Snowfield {
  const count = Math.ceil((columns * rows) / CELLS_PER_FLAKE);
  const kept = previous?.flakes.filter(({ x, y }) => x < columns && y < rows).slice(0, count) ?? [];
  const added = Array.from({ length: count - kept.length }, (_, index) =>
    makeFlake(kept.length + index, columns, random() * rows, random),
  );
  const drift = new Uint8Array(columns);
  if (previous) drift.set(previous.drift.subarray(0, columns));
  return { columns, rows, flakes: [...kept, ...added], drift };
}

/** Two waves, so a full drift ends in low mounds instead of a flat band. */
export function driftLimit(column: number): number {
  return Math.round(4 + 2 * Math.sin(column / 23) + Math.sin(column / 9));
}

function flakeColumn({ x, sway, phase }: Flake): number {
  return Math.round(x + sway * Math.sin(phase));
}

/** Snow slides to the lowest column beside it, which keeps the drift free of spikes. */
function settle(drift: Uint8Array, column: number): void {
  let lowest = column;
  for (const beside of [column - 1, column + 1]) {
    if (drift[beside] < drift[lowest]) lowest = beside;
  }
  if (drift[lowest] < driftLimit(lowest)) drift[lowest] += 1;
}

export function advanceSnowfield(
  field: Snowfield,
  seconds: number,
  random: () => number = Math.random,
): void {
  const { columns, rows, flakes, drift } = field;
  flakes.forEach((flake, index) => {
    flake.y += flake.speed * seconds;
    flake.phase += flake.swayRate * seconds;
    const column = Math.min(Math.max(flakeColumn(flake), 0), columns - 1);
    if (flake.y < rows - drift[column]) return;
    settle(drift, column);
    flakes[index] = makeFlake(index, columns, -DEPTHS[flake.depth].sprite.length, random);
  });
}

export function drawSnowfield(context: CanvasRenderingContext2D, field: Snowfield): void {
  const { columns, rows, flakes, drift } = field;
  context.clearRect(0, 0, columns, rows);

  for (const flake of flakes) {
    const { sprite, opacity } = DEPTHS[flake.depth];
    const middle = Math.floor(sprite.length / 2);
    const left = flakeColumn(flake) - middle;
    const top = Math.floor(flake.y) - middle;
    context.globalAlpha = opacity;
    sprite.forEach((line, y) => {
      for (let x = 0; x < line.length; x += 1) {
        if (line[x] === "#") context.fillRect(left + x, top + y, 1, 1);
      }
    });
  }

  context.globalAlpha = DRIFT_OPACITY;
  drift.forEach((depth, column) => {
    if (depth > 0) context.fillRect(column, rows - depth, 1, depth);
  });
}
