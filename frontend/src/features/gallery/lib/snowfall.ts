/** Everything here is in art pixels, the cells of the low-resolution canvas under the gallery. */

/** From far to near: closer flakes are slightly larger, faster, and clearer. */
const DEPTHS = [
  { speed: 6, opacity: 0.45, sprite: ["#"] },
  { speed: 9, opacity: 0.58, sprite: ["##", "##"] },
  { speed: 12, opacity: 0.72, sprite: [".#.", "###", ".#."] },
] as const;

/** The depth of each flake in turn, so every size of field gets the same mix. */
const DEPTH_CYCLE = [0, 0, 1, 0, 0, 2, 0, 1, 0, 0] as const;
const CELLS_PER_FLAKE = 850;
const DRIFT_OPACITY = 0.45;
/** Chance a passing breeze lifts the top cell off a column of this depth. */
const LIFT_CHANCE = [0, 0.1, 0.4, 0.8, 1] as const;
const GUST_MIN_COOLDOWN = 40;
const GUST_MAX_COOLDOWN = 70;
const GUST_RETRY_MIN = 8;
const GUST_RETRY_MAX = 15;
const GUST_MIN_DURATION = 4;
const GUST_MAX_DURATION = 6;
const GUST_SLANT = 0.45;
const WISP_GRAVITY = 3.5;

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

/** A snow grain lifted from the bottom drift by a breeze, fading as it blows away. */
interface Wisp {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
}

/** A passing breeze that sweeps across the bottom edge to keep the drift from growing high. */
interface Gust {
  direction: -1 | 1;
  elapsed: number;
  duration: number;
  /** Number of columns already swept along `direction`. */
  swept: number;
}

export interface Snowfield {
  columns: number;
  rows: number;
  flakes: Flake[];
  /** How deep the snow lies on the bottom edge, per column. */
  drift: Uint8Array;
  wisps: Wisp[];
  gust: Gust | null;
  /** Seconds until the next breeze may sweep the bottom drift. */
  nextGust: number;
}

function randomRange(min: number, max: number, random: () => number): number {
  return min + random() * (max - min);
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
  const wisps =
    previous?.wisps.filter(({ x, y }) => x >= 0 && x < columns && y >= 0 && y < rows) ?? [];
  const gust = previous?.gust
    ? { ...previous.gust, swept: Math.min(previous.gust.swept, columns) }
    : null;
  const nextGust = previous?.nextGust ?? randomRange(GUST_MIN_COOLDOWN, GUST_MAX_COOLDOWN, random);
  return { columns, rows, flakes: [...kept, ...added], drift, wisps, gust, nextGust };
}

/** Two waves, so a full drift ends in low mounds instead of a flat band. */
export function driftLimit(column: number): number {
  return Math.round(2.5 + Math.sin(column / 23) + 0.5 * Math.sin(column / 9));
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

function hasEnoughPile(drift: Uint8Array): boolean {
  let deep = 0;
  const threshold = Math.ceil(drift.length * 0.15);
  for (let column = 0; column < drift.length; column += 1) {
    if (drift[column] >= 2) {
      deep += 1;
      if (deep >= threshold) return true;
    }
  }
  return false;
}

/** Wind lifts from the highest column beside it, shaving peaks first without leaving spikes. */
function liftFromDrift(
  field: Snowfield,
  column: number,
  direction: -1 | 1,
  random: () => number,
): void {
  const { drift, rows, wisps } = field;
  let highest = column;
  for (const beside of [column - 1, column + 1]) {
    if (drift[beside] > drift[highest]) highest = beside;
  }
  const depth = drift[highest];
  if (depth === 0) return;
  const chance = LIFT_CHANCE[Math.min(depth, LIFT_CHANCE.length - 1)];
  if (random() >= chance) return;
  drift[highest] -= 1;
  wisps.push({
    x: highest,
    y: rows - depth,
    vx: direction * randomRange(14, 28, random),
    vy: -randomRange(1.5, 4.5, random),
    age: 0,
    life: randomRange(0.7, 1.4, random),
  });
}

function advanceGust(field: Snowfield, seconds: number, random: () => number): number {
  const { columns, drift } = field;
  if (!field.gust) {
    field.nextGust -= seconds;
    if (field.nextGust > 0) return 0;
    if (!hasEnoughPile(drift)) {
      field.nextGust = randomRange(GUST_RETRY_MIN, GUST_RETRY_MAX, random);
      return 0;
    }
    field.gust = {
      direction: random() < 0.5 ? -1 : 1,
      elapsed: 0,
      duration: randomRange(GUST_MIN_DURATION, GUST_MAX_DURATION, random),
      swept: 0,
    };
  }

  const { gust } = field;
  gust.elapsed += seconds;
  const progress = Math.min(gust.elapsed / gust.duration, 1);
  const breeze = gust.direction * GUST_SLANT * Math.sin(Math.PI * progress);
  const target = Math.floor(progress * columns);
  while (gust.swept < target) {
    const column = gust.direction === 1 ? gust.swept : columns - 1 - gust.swept;
    liftFromDrift(field, column, gust.direction, random);
    gust.swept += 1;
  }
  if (gust.elapsed >= gust.duration) {
    field.gust = null;
    field.nextGust = randomRange(GUST_MIN_COOLDOWN, GUST_MAX_COOLDOWN, random);
  }
  return breeze;
}

function advanceWisps(field: Snowfield, seconds: number): void {
  const { columns, rows, wisps } = field;
  let kept = 0;
  for (let index = 0; index < wisps.length; index += 1) {
    const wisp = wisps[index];
    wisp.age += seconds;
    wisp.x += wisp.vx * seconds;
    wisp.y = Math.min(rows - 1, wisp.y + wisp.vy * seconds);
    wisp.vy += WISP_GRAVITY * seconds;
    if (wisp.age < wisp.life && wisp.x >= 0 && wisp.x < columns && wisp.y >= 0) {
      wisps[kept] = wisp;
      kept += 1;
    }
  }
  wisps.length = kept;
}

export function advanceSnowfield(
  field: Snowfield,
  seconds: number,
  random: () => number = Math.random,
): void {
  const { columns, rows, flakes, drift } = field;
  if (columns <= 0 || rows <= 0) return;

  const breeze = advanceGust(field, seconds, random);
  advanceWisps(field, seconds);

  flakes.forEach((flake, index) => {
    flake.y += flake.speed * seconds;
    flake.phase += flake.swayRate * seconds;
    if (breeze !== 0) {
      flake.x = (((flake.x + breeze * flake.speed * seconds) % columns) + columns) % columns;
    }
    const column = Math.min(Math.max(flakeColumn(flake), 0), columns - 1);
    if (flake.y < rows - drift[column]) return;
    settle(drift, column);
    flakes[index] = makeFlake(index, columns, -DEPTHS[flake.depth].sprite.length, random);
  });
}

export function drawSnowfield(context: CanvasRenderingContext2D, field: Snowfield): void {
  const { columns, rows, flakes, drift, wisps } = field;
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

  for (const wisp of wisps) {
    const x = Math.round(wisp.x);
    const y = Math.round(wisp.y);
    if (x < 0 || x >= columns || y < 0 || y >= rows) continue;
    context.globalAlpha = DRIFT_OPACITY * Math.max(0, 1 - wisp.age / wisp.life);
    context.fillRect(x, y, 1, 1);
  }
}
