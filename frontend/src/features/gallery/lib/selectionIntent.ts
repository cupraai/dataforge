export type SelectionIntent = "open" | "toggle" | "range";

interface ClickModifiers {
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

export function selectionIntentFor(event: ClickModifiers, selectionMode: boolean): SelectionIntent {
  // Shift wins, so Ctrl+Shift+click still extends rather than toggling one item.
  if (event.shiftKey) return "range";
  // metaKey on macOS, where Ctrl+click is the context menu.
  if (event.ctrlKey || event.metaKey) return "toggle";
  return selectionMode ? "toggle" : "open";
}
