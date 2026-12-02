import type { KeyboardEvent, MouseEvent } from "react";

/** Inside a card, these keep their own clicks; the card does not also act on them. */
const NESTED_CONTROLS =
  "a[href], button, input, select, textarea, summary, label, [role='button'], [role='link'], " +
  "[tabindex]:not([tabindex='-1'])";

/**
 * Props that make a whole card open something: a click on its own surface (not on a control
 * inside it, not out of a portal such as the sample lightbox, not the end of a text selection),
 * or Enter/Space while the card itself has focus. Empty when there is nothing to open.
 */
export function openableCardProps(open: (() => void) | undefined) {
  if (!open) return {};
  return {
    tabIndex: 0,
    onClick: (event: MouseEvent<HTMLElement>) => {
      const card = event.currentTarget;
      const target = event.target;
      if (event.defaultPrevented) return;
      // React bubbles portal clicks through the component tree, though not through the DOM.
      if (!(target instanceof Element) || !card.contains(target)) return;
      const control = target.closest(NESTED_CONTROLS);
      if (control && control !== card && card.contains(control)) return;
      if (window.getSelection()?.isCollapsed === false) return;
      open();
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) {
        return;
      }
      event.preventDefault();
      open();
    },
  };
}
