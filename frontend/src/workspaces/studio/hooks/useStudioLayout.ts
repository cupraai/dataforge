import { useEffect, useState } from "react";
import { NARROW_QUERY } from "@/entities/project/editorLayout";
import { useMediaQuery } from "@/shared/hooks/useMediaQuery";
import { readStoredJson, writeStored } from "@/shared/lib/storage";

const LAYOUT_KEY = "studio-layout";

interface Layout {
  shelf: boolean;
  panel: boolean;
}

const DEFAULT_LAYOUT: Layout = { shelf: true, panel: true };

function parseLayout(value: unknown): Layout | null {
  if (!value || typeof value !== "object") return null;
  const stored = value as Partial<Layout>;
  return { shelf: stored.shelf !== false, panel: stored.panel !== false };
}

/** Which panels are open, remembered across sessions. */
export function useStudioLayout() {
  const [layout, setLayout] = useState(() =>
    readStoredJson(LAYOUT_KEY, parseLayout, DEFAULT_LAYOUT),
  );
  useEffect(() => writeStored(LAYOUT_KEY, JSON.stringify(layout)), [layout]);
  const narrow = useMediaQuery(NARROW_QUERY);
  // A narrow window starts on the prompts, whatever is open in a wide one.
  const [over, setOver] = useState(false);
  const panel = narrow ? over : layout.panel;
  return {
    narrow,
    shelf: layout.shelf,
    panel,
    toggleShelf: () => setLayout((current) => ({ ...current, shelf: !current.shelf })),
    togglePanel: () => {
      if (narrow) setOver(!over);
      else setLayout((current) => ({ ...current, panel: !current.panel }));
    },
  };
}
