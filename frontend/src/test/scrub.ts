import { fireEvent } from "@testing-library/react";

/** Drags a number field sideways by each distance in turn, then lets go, which also clicks. */
export function scrub(field: Element, ...distances: number[]) {
  const from = 200;
  fireEvent.pointerDown(field, { button: 0, clientX: from, pointerId: 1 });
  for (const distance of distances) {
    fireEvent.pointerMove(field, { clientX: from + distance, pointerId: 1 });
  }
  fireEvent.pointerUp(field, { pointerId: 1 });
  fireEvent.click(field);
}
