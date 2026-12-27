/** Everything here is in art pixels, the cells of the low-resolution canvas under the gallery. */

/** From far to near: closer flakes are slightly larger, faster, clearer, and catch more wind. */
const DEPTHS = [
  { speed: 6, opacity: 0.45, grains: 2, wind: 0.55, sprite: ["#"] },
  { speed: 9, opacity: 0.58, grains: 2, wind: 0.8, sprite: ["##", "##"] },
  { speed: 12, opacity: 0.72, grains: 3, wind: 1, sprite: [".#.", "###", ".#."] },
] as const;

/** The depth of each flake in turn, so every size of field gets the same mix. */
const DEPTH_CYCLE = [0, 0, 1, 0, 0, 2, 0, 1, 0, 0] as const;
const CELLS_PER_FLAKE = 850;
const DRIFT_OPACITY = 0.45;
/** How far snow landing on a full valley can drift sideways to build a nearby dune. */
const DRIFT_REACH = 24;
const SETTLE_SLIDE_STEPS = 8;
const ERODE_CLIMB_STEPS = 6;
const GUST_MIN_COOLDOWN = 50;
const GUST_MAX_COOLDOWN = 85;
const GUST_RETRY_MIN = 8;
const GUST_RETRY_MAX = 15;
const GUST_MIN_DURATION = 5.5;
const GUST_MAX_DURATION = 7.5;
const GUST_PASSES = 6;
/** Peak horizontal speed of near flakes caught in a gust, in art pixels per second. */
const GUST_WIND = 36;
const WISP_GRAVITY = 4.5;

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

/** A snow grain lifted from a dune crest by a gust, fading as it blows away. */
interface Wisp {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
}

/** A passing gust that sweeps falling snow sideways and carves down the bottom dunes. */
interface Gust {
  direction: -1 | 1;
  elapsed: number;
  duration: number;
  /** Number of sweep steps already processed across `GUST_PASSES` passes. */
  swept: number;
}

interface Wind {
  direction: -1 | 1;
  strength: number;
}

export interface Snowfield {
  columns: number;
  rows: number;
  flakes: Flake[];
  /** How deep the snow lies on the bottom edge, per column. */
  drift: Uint8Array;
  wisps: Wisp[];
  gust: Gust | null;
  /** Seconds until the next gust may sweep across the field. */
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
    ? { ...previous.gust, swept: Math.min(previous.gust.swept, columns * GUST_PASSES) }
    : null;
  const nextGust = previous?.nextGust ?? randomRange(GUST_MIN_COOLDOWN, GUST_MAX_COOLDOWN, random);
  return { columns, rows, flakes: [...kept, ...added], drift, wisps, gust, nextGust };
}

/** Asymmetric waves shaped into rounded snowy dunes separated by shallow valleys. */
export function driftLimit(column: number): number {
  const x = column / 16;
  const wave =
    0.46 +
    0.34 * Math.sin(x + 0.4 * Math.sin(x)) +
    0.2 * Math.sin(column / 10 + 1.2) +
    0.1 * Math.sin(column / 29 + 0.6);
  const clamped = Math.max(0, Math.min(1, wave));
  return Math.round(1 + 12 * Math.pow(clamped, 1.55));
}

function flakeColumn({ x, sway, phase }: Flake): number {
  return Math.round(x + sway * Math.sin(phase));
}

function findDepositColumn(drift: Uint8Array, column: number): number {
  const columns = drift.length;
  if (drift[column] < driftLimit(column)) return column;
  for (let dist = 1; dist <= DRIFT_REACH; dist += 1) {
    const left = column - dist;
    const right = column + dist;
    const leftOpen = left >= 0 && drift[left] < driftLimit(left);
    const rightOpen = right < columns && drift[right] < driftLimit(right);
    if (leftOpen && rightOpen) return drift[left] <= drift[right] ? left : right;
    if (leftOpen) return left;
    if (rightOpen) return right;
  }
  return -1;
}

/** Snow drifts off full valleys onto nearby dunes and slides downhill into smooth slopes. */
function settle(drift: Uint8Array, column: number): void {
  const start = findDepositColumn(drift, column);
  if (start === -1) return;
  let target = start;
  for (let step = 0; step < SETTLE_SLIDE_STEPS; step += 1) {
    let lowest = target;
    for (const beside of [target - 1, target + 1]) {
      if (
        beside >= 0 &&
        beside < drift.length &&
        drift[beside] < drift[lowest] &&
        drift[beside] < driftLimit(beside)
      ) {
        lowest = beside;
      }
    }
    if (lowest === target) break;
    target = lowest;
  }
  drift[target] += 1;
}

function hasDunesToSweep(drift: Uint8Array): boolean {
  let peak = 0;
  let tall = 0;
  const threshold = Math.ceil(drift.length * 0.12);
  for (let column = 0; column < drift.length; column += 1) {
    const depth = drift[column];
    if (depth > peak) peak = depth;
    if (depth >= 6) tall += 1;
  }
  return peak >= 8 && tall >= threshold;
}

/** Wind climbs to the nearest dune crest and lifts grains off the top without pitting slopes. */
function liftFromDrift(field: Snowfield, column: number, wind: Wind, random: () => number): void {
  const { drift, rows, wisps } = field;
  let highest = column;
  for (let step = 0; step < ERODE_CLIMB_STEPS; step += 1) {
    let next = highest;
    for (const beside of [highest - 1, highest + 1]) {
      if (drift[beside] > drift[next]) next = beside;
    }
    if (next === highest) break;
    highest = next;
  }
  const depth = drift[highest];
  if (depth === 0) return;
  const chance =
    depth <= 1 ? 0.03 : Math.min(0.95, ((depth - 1) / 7.5) * (0.3 + 0.7 * wind.strength));
  if (random() >= chance) return;
  drift[highest] -= 1;
  wisps.push({
    x: highest,
    y: rows - depth,
    vx: wind.direction * randomRange(24, 48, random) * (0.55 + 0.45 * wind.strength),
    vy: -randomRange(2.5, 6.5, random),
    age: 0,
    life: randomRange(0.8, 1.5, random),
  });
}

function advanceGust(field: Snowfield, seconds: number, random: () => number): Wind {
  const { columns, drift } = field;
  if (!field.gust) {
    field.nextGust -= seconds;
    if (field.nextGust > 0) return { direction: 1, strength: 0 };
    if (!hasDunesToSweep(drift)) {
      field.nextGust = randomRange(GUST_RETRY_MIN, GUST_RETRY_MAX, random);
      return { direction: 1, strength: 0 };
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
  const wind: Wind = {
    direction: gust.direction,
    strength: Math.pow(Math.sin(Math.PI * progress), 1.3),
  };
  const target = Math.floor(progress * columns * GUST_PASSES);
  while (gust.swept < target) {
    const offset = gust.swept % columns;
    const column = gust.direction === 1 ? offset : columns - 1 - offset;
    liftFromDrift(field, column, wind, random);
    gust.swept += 1;
  }
  if (gust.elapsed >= gust.duration) {
    field.gust = null;
    field.nextGust = randomRange(GUST_MIN_COOLDOWN, GUST_MAX_COOLDOWN, random);
  }
  return wind;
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

  const wind = advanceGust(field, seconds, random);
  advanceWisps(field, seconds);

  flakes.forEach((flake, index) => {
    const spec = DEPTHS[flake.depth];
    flake.y +=
      (flake.speed * (1 - 0.35 * wind.strength) + Math.sin(flake.phase * 2) * 2.5 * wind.strength) *
      seconds;
    flake.phase += flake.swayRate * (1 + 2 * wind.strength) * seconds;
    if (wind.strength > 0) {
      const shift = wind.direction * GUST_WIND * wind.strength * spec.wind * seconds;
      flake.x = (((flake.x + shift) % columns) + columns) % columns;
    }
    const column = Math.min(Math.max(flakeColumn(flake), 0), columns - 1);
    if (flake.y < rows - drift[column]) return;
    for (let grain = 0; grain < spec.grains; grain += 1) settle(drift, column);
    flakes[index] = makeFlake(index, columns, -spec.sprite.length, random);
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
