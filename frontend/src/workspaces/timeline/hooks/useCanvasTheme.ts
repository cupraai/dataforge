import { useMediaQuery } from "@/shared/hooks/useMediaQuery";
import { useThemePreference } from "@/entities/preferences/theme";

/** Changes with the theme: a canvas takes its colors when it draws, so it must draw again. */
export function useCanvasTheme(): string {
  const light = useMediaQuery("(prefers-color-scheme: light)");
  return `${useThemePreference()}:${light}`;
}

/** A theme token as it is on ``element`` now. */
export function canvasToken(element: Element, name: string): string {
  return getComputedStyle(element).getPropertyValue(name).trim() || "gray";
}
