import { useMemo } from "react";
import { useStudio } from "@/workspaces/studio/hooks/studioContext";
import { filledSlots, type SlotGroup, type SlotRow } from "@/workspaces/studio/lib/slots";
import type { Prompt } from "@/workspaces/studio/lib/story";

interface Plugs {
  /** What stands in the slots of each group. */
  rows: SlotRow[];
  /** The ids of the references in them. */
  plugged: ReadonlySet<string>;
}

/** What a prompt runs with, those of every prompt too. */
export function usePlugs(prompt: Prompt, groups: readonly SlotGroup[]): Plugs {
  const { references } = useStudio();
  return useMemo(() => {
    const rows = filledSlots(prompt, groups, references);
    const plugged = new Set(rows.flatMap((row) => row.flatMap((slot) => slot?.reference.id ?? [])));
    return { rows, plugged };
  }, [groups, prompt, references]);
}
