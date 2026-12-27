import type { TrainingLossPoint } from "@/shared/types";

export const LOSS_GRAPH_WIDTH = 300;
export const LOSS_GRAPH_HEIGHT = 40;

// TensorBoard's default-ish weight: steady enough to show the trend, quick enough to show a turn.
const SMOOTHING = 0.85;
// The share of points at either end left out of the range, so a few spikes don't flatten the rest.
const OUTLIER_SHARE = 0.02;
const HEADROOM = 0.1;

export interface LossGraphGeometry {
  xs: number[];
  rawYs: number[];
  trendYs: number[];
  /** The first point with the lowest loss. */
  lowestIndex: number;
  rawPath: string;
  trendPath: string;
  areaPath: string;
}

/** An exponential moving average, debiased so it starts at the first loss rather than at 0. */
export function smoothLoss(losses: readonly number[], weight = SMOOTHING): number[] {
  let average = 0;
  return losses.map((loss, index) => {
    average = average * weight + (1 - weight) * loss;
    return average / (1 - weight ** (index + 1));
  });
}

function quantile(sorted: readonly number[], share: number): number {
  const position = (sorted.length - 1) * share;
  const below = Math.floor(position);
  const above = Math.ceil(position);
  return sorted[below] + (sorted[above] - sorted[below]) * (position - below);
}

/** The loss range to draw, with a little room above and below. */
export function lossRange(losses: readonly number[]): [number, number] {
  const sorted = [...losses].sort((a, b) => a - b);
  const low = quantile(sorted, OUTLIER_SHARE);
  const high = quantile(sorted, 1 - OUTLIER_SHARE);
  const pad = (high - low) * HEADROOM || Math.abs(high) * HEADROOM || 1;
  return [low - pad, high + pad];
}

function linePath(xs: readonly number[], ys: readonly number[]): string {
  return xs.map((x, i) => `${i === 0 ? "M" : "L"}${x.toFixed(2)} ${ys[i].toFixed(2)}`).join("");
}

/** Paths in a LOSS_GRAPH_WIDTH x LOSS_GRAPH_HEIGHT box; null below two points. */
export function lossGraphGeometry(points: readonly TrainingLossPoint[]): LossGraphGeometry | null {
  if (points.length < 2) return null;

  const firstStep = points[0].step;
  const span = points[points.length - 1].step - firstStep || 1;
  const losses = points.map((point) => point.loss);
  const [low, high] = lossRange(losses);
  const toY = (loss: number) =>
    LOSS_GRAPH_HEIGHT * (1 - (Math.min(high, Math.max(low, loss)) - low) / (high - low));

  const xs = points.map((point) => ((point.step - firstStep) / span) * LOSS_GRAPH_WIDTH);
  const rawYs = losses.map(toY);
  const trendYs = smoothLoss(losses).map(toY);
  const trendPath = linePath(xs, trendYs);
  return {
    xs,
    rawYs,
    trendYs,
    lowestIndex: losses.reduce((lowest, loss, i) => (loss < losses[lowest] ? i : lowest), 0),
    rawPath: linePath(xs, rawYs),
    trendPath,
    areaPath: `${trendPath}L${LOSS_GRAPH_WIDTH} ${LOSS_GRAPH_HEIGHT}L0 ${LOSS_GRAPH_HEIGHT}Z`,
  };
}

/** The index of the point drawn closest to `x`; `xs` ascends. */
export function nearestPointIndex(xs: readonly number[], x: number): number {
  let low = 0;
  let high = xs.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (xs[middle] < x) low = middle + 1;
    else high = middle;
  }
  return low > 0 && x - xs[low - 1] < xs[low] - x ? low - 1 : low;
}
