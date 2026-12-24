/** Input types with no text, and so no undo history of their own. */
const NON_TEXT_INPUT_TYPES = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "radio",
  "range",
  "reset",
  "submit",
]);

const ARROW_KEYS = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];

// The keys a focused radio or checkbox acts on itself: moving the choice, or toggling.
const CHOICE_KEYS = new Set([...ARROW_KEYS, " "]);
const SLIDER_KEYS = new Set([...ARROW_KEYS, "Home", "End", "PageUp", "PageDown"]);

/**
 * A radio, checkbox or slider keeps only the keys it acts on, so shortcuts still work after one
 * was clicked.
 */
export function isEditableTarget({ target, key }: Pick<KeyboardEvent, "target" | "key">): boolean {
  if (
    target instanceof HTMLInputElement &&
    (target.type === "radio" || target.type === "checkbox")
  ) {
    return CHOICE_KEYS.has(key);
  }
  if (
    (target instanceof HTMLInputElement && target.type === "range") ||
    (target instanceof HTMLElement && target.closest('[role="slider"]') != null)
  ) {
    return SLIDER_KEYS.has(key);
  }
  return (
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement &&
      (target.isContentEditable || target.closest(".cm-content") != null))
  );
}

/** A field being typed in, which keeps keys like Ctrl+Z for its own text. */
export function isTextEntryTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLInputElement && !NON_TEXT_INPUT_TYPES.has(target.type)) ||
    (target instanceof HTMLElement &&
      (target.isContentEditable || target.closest(".cm-content") != null))
  );
}
