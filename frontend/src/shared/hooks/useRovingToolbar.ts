import { useRef, useState, type KeyboardEvent } from "react";

/** A toolbar is one stop for Tab; the arrows, Home and End move between its buttons. */
export function useRovingToolbar(count: number) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const [active, setActive] = useState(0);
  const current = Math.min(active, count - 1);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const targets: Record<string, number> = {
      ArrowLeft: current - 1,
      ArrowRight: current + 1,
      Home: 0,
      End: count - 1,
    };
    const target = targets[event.key];
    if (target === undefined) return;

    event.preventDefault();
    const next = (target + count) % count;
    setActive(next);
    buttons.current[next]?.focus();
  };

  const buttonProps = (index: number) => ({
    ref: (element: HTMLButtonElement | null) => {
      buttons.current[index] = element;
    },
    tabIndex: index === current ? 0 : -1,
    onFocus: () => setActive(index),
  });

  return { onKeyDown, buttonProps };
}
