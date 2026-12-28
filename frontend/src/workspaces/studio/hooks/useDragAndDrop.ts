import { useState, type DragEvent, type RefObject } from "react";
import { useStudio } from "@/workspaces/studio/hooks/studioContext";
import type { Dragged } from "@/workspaces/studio/lib/studioView";

export type DropPlace = "before" | "after" | "into";

/** What a handle needs to drag ``dragged``; ``pictureRef`` is what follows the pointer. */
export function useDragHandle(dragged: Dragged, pictureRef?: RefObject<HTMLElement | null>) {
  const { view } = useStudio();
  return {
    draggable: true,
    onDragStart: (event: DragEvent) => {
      event.stopPropagation();
      event.dataTransfer.effectAllowed = "copyMove";
      // Firefox starts no drag without data; what is dragged is read from the view.
      event.dataTransfer.setData("text/plain", "");
      const picture = pictureRef?.current;
      if (picture) {
        const box = picture.getBoundingClientRect();
        event.dataTransfer.setDragImage(picture, event.clientX - box.left, event.clientY - box.top);
      }
      // Chrome gives a drag up when its source changes while it starts.
      window.setTimeout(() => view.setState({ dragged }), 0);
    },
    onDragEnd: () => view.setState({ dragged: null }),
  };
}

export function halfOf(event: DragEvent, axis: "x" | "y"): "before" | "after" {
  const box = event.currentTarget.getBoundingClientRect();
  const late =
    axis === "x"
      ? event.clientX > box.left + box.width / 2
      : event.clientY > box.top + box.height / 2;
  return late ? "after" : "before";
}

/** Dragging this close to an edge scrolls the list. */
const EDGE_PX = 50;
const EDGE_STEP_PX = 12;

export function scrollAtEdges(event: DragEvent): void {
  const list = event.currentTarget;
  const { top, bottom } = list.getBoundingClientRect();
  if (event.clientY < top + EDGE_PX) list.scrollTop -= EDGE_STEP_PX;
  else if (event.clientY > bottom - EDGE_PX) list.scrollTop += EDGE_STEP_PX;
}

interface DropTargetOptions {
  /** Where the drop would land, or null for something that cannot be dropped here. */
  placeFor: (dragged: Dragged, event: DragEvent) => DropPlace | null;
  onDrop: (dragged: Dragged, place: DropPlace) => void;
}

/** A place to drop on. A target inside another one goes first. */
export function useDropTarget({ placeFor, onDrop }: DropTargetOptions) {
  const { view } = useStudio();
  const [place, setPlace] = useState<DropPlace | null>(null);
  return {
    place,
    dropProps: {
      onDragOver: (event: DragEvent) => {
        const { dragged } = view.getState();
        const next = dragged && !event.defaultPrevented ? placeFor(dragged, event) : null;
        setPlace(next);
        if (next) event.preventDefault();
      },
      onDragLeave: (event: DragEvent) => {
        const { relatedTarget } = event;
        if (relatedTarget instanceof Node && event.currentTarget.contains(relatedTarget)) return;
        setPlace(null);
      },
      onDrop: (event: DragEvent) => {
        const { dragged } = view.getState();
        const last = dragged && !event.defaultPrevented ? placeFor(dragged, event) : null;
        setPlace(null);
        if (!dragged || !last) return;
        event.preventDefault();
        view.setState({ dragged: null });
        onDrop(dragged, last);
      },
    },
  };
}
