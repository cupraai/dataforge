import type { Point } from "./stage";

/** The value of the last key at or before t. */
export function step<T>(t: number, keys: readonly (readonly [at: number, value: T])[]): T {
  return keys.reduce((value, [at, next]) => (t >= at ? next : value), keys[0][1]);
}

export function within(t: number, from: number, to: number): boolean {
  return t >= from && t < to;
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

export type Ease = (progress: number) => number;
export const linear: Ease = (p) => p;
export const easeOut: Ease = (p) => 1 - (1 - p) ** 2;
export const easeIn: Ease = (p) => p * p;
export const easeBoth: Ease = (p) => (p < 0.5 ? 2 * p * p : 1 - 2 * (1 - p) ** 2);

/** A whole-pixel move between two places, from one tick to another. */
export function glide(
  t: number,
  from: number,
  to: number,
  start: number,
  end: number,
  ease: Ease = easeBoth,
): number {
  return Math.round(start + (end - start) * ease(clamp((t - from) / (to - from), 0, 1)));
}

/** A scatter of numbers from 0 to 1 that is the same every time. */
export function scatter(n: number): number {
  const value = Math.sin(n * 127.1 + 11.7) * 43758.5453;
  return value - Math.floor(value);
}

/** Swings `size` pixels to both sides, once per `period`. */
export function wave(t: number, period: number, size: number): number {
  return Math.round(Math.sin((t / period) * Math.PI * 2) * size);
}

/** Where the pupils go to look at a point on the stage. */
export function lookAt(x: number, y: number): Point {
  return [clamp(Math.round((x - 16) / 8), -2, 1), clamp(Math.round((y - 6) / 6), -2, 1)];
}

export type Jump = readonly [at: number, height: number, length: number];
interface JumpPose {
  y: number;
  head: number;
  air: boolean;
}

/** A jump with a crouch before it and a squash after it. */
export function jump(t: number, at: number, height: number, length: number): JumpPose {
  if (within(t, at - 2, at)) return { y: 0, head: 1, air: false };
  if (within(t, at, at + length)) {
    const p = (t - at + 0.5) / length;
    return { y: -Math.round(4 * height * p * (1 - p)), head: p < 0.55 ? -1 : 0, air: true };
  }
  if (within(t, at + length, at + length + 2)) return { y: 0, head: 1, air: false };
  return { y: 0, head: 0, air: false };
}

export function jumps(t: number, list: readonly Jump[]): JumpPose {
  return list
    .map(([at, height, length]) => jump(t, at, height, length))
    .reduce((sum, next) => ({
      y: sum.y + next.y,
      head: sum.head || next.head,
      air: sum.air || next.air,
    }));
}

/** A two-tick blink at each of these ticks. */
export function blinks(t: number, ...times: number[]): boolean {
  return times.some((at) => within(t, at, at + 2));
}
