import type { ComfyMapNode } from "@/shared/types";

export interface RelatedParts {
  boxes: ReadonlySet<string>;
  /** As `from>to`. */
  wires: ReadonlySet<string>;
}

const isStep = (node: ComfyMapNode) => node.kind === "pass" || node.kind === "output";

export function wireKey(from: string, to: string): string {
  return `${from}>${to}`;
}

/**
 * What belongs to one box: for a pass everything it is made of, back to the pass before, and where
 * its result goes; for a part, the way to the passes that use it.
 */
export function relatedParts(map: readonly ComfyMapNode[], id: string | null): RelatedParts {
  const byId = new Map(map.map((node) => [node.id, node]));
  const boxes = new Set<string>();
  const wires = new Set<string>();
  if (id === null || !byId.has(id)) return { boxes, wires };

  /** Takes one wire and the box at its far end; true when the walk goes on through that box. */
  const take = (from: string, to: string, next: string) => {
    wires.add(wireKey(from, to));
    if (boxes.has(next)) return false;
    boxes.add(next);
    return !isStep(byId.get(next)!);
  };
  const walkUp = (to: string) => {
    for (const node of map) {
      if (node.feeds.includes(to) && take(node.id, to, node.id)) walkUp(node.id);
    }
  };
  const walkDown = (from: string) => {
    for (const to of byId.get(from)!.feeds) {
      if (byId.has(to) && take(from, to, to)) walkDown(to);
    }
  };

  boxes.add(id);
  walkUp(id);
  walkDown(id);
  return { boxes, wires };
}
