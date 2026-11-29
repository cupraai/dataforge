import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import variables from "@/styles/abstracts/_variables.scss?raw";
import {
  DURATION_BASE_MS,
  DURATION_FAST_MS,
  DURATION_INSTANT_MS,
  DURATION_MODERATE_MS,
  EASE_EMPHASIZED,
  EASE_STANDARD,
  prefersReducedMotion,
  scrollBehavior,
  STAGGER_STEP_MS,
} from "./motion";

function sassValue(name: string): string {
  const value = new RegExp(`^\\$${name}:\\s*([^;]+);`, "m").exec(variables)?.[1];
  if (value === undefined) throw new Error(`$${name} is missing from _variables.scss`);
  return value;
}

function milliseconds(value: string): number {
  const amount = Number.parseFloat(value);
  return value.endsWith("ms") ? amount : Math.round(amount * 1000);
}

function stubReducedMotion(reduced: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({ matches: reduced && query.includes("prefers-reduced-motion") })),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("motion", () => {
  it("scrolls smoothly by default", () => {
    stubReducedMotion(false);

    expect(prefersReducedMotion()).toBe(false);
    expect(scrollBehavior()).toBe("smooth");
  });

  it("jumps instead of scrolling when the OS asks for less motion", () => {
    stubReducedMotion(true);

    expect(prefersReducedMotion()).toBe(true);
    expect(scrollBehavior()).toBe("auto");
  });

  it("mirrors the stylesheet's motion tokens", () => {
    expect(milliseconds(sassValue("duration-instant"))).toBe(DURATION_INSTANT_MS);
    expect(milliseconds(sassValue("duration-fast"))).toBe(DURATION_FAST_MS);
    expect(milliseconds(sassValue("duration-base"))).toBe(DURATION_BASE_MS);
    expect(milliseconds(sassValue("duration-moderate"))).toBe(DURATION_MODERATE_MS);
    expect(sassValue("ease-standard")).toBe(EASE_STANDARD);
    expect(sassValue("ease-emphasized")).toBe(EASE_EMPHASIZED);
    expect(milliseconds(sassValue("stagger-step"))).toBe(STAGGER_STEP_MS);
  });
});
