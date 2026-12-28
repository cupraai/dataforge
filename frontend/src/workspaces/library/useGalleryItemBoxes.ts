import { useCallback, useMemo, useState } from "react";
import {
  ideogramBoxes,
  updateIdeogramBox,
  type IdeogramBox,
  type IdeogramBoxBounds,
} from "@/entities/caption/ideogramCaption";
import { isJsonCaption } from "@/entities/caption/jsonCaption";
import { useEditorOptions } from "@/entities/preferences/editorPreferences";
import type { GalleryItem } from "@/shared/types";

const NO_BOXES: readonly IdeogramBox[] = [];

interface UseGalleryItemBoxesOptions {
  item: GalleryItem | undefined;
  itemPath: string;
  caption: string;
  onCaptionChange: (nextCaption: string) => void;
}

/** Tracks parsed Ideogram bounding boxes and active/hovered box synchronization for the viewer. */
export function useGalleryItemBoxes({
  item,
  itemPath,
  caption,
  onCaptionChange,
}: UseGalleryItemBoxesOptions) {
  const { showIdeogramBoxes } = useEditorOptions();
  const boxesShown = item
    ? showIdeogramBoxes && isJsonCaption(caption, item.caption.extension)
    : false;
  // `null` while the JSON does not parse, as when a key is half typed.
  const parsedBoxes = useMemo(
    () => (boxesShown ? ideogramBoxes(caption) : null),
    [boxesShown, caption],
  );
  // The last boxes that parsed stay up mid-edit instead of blinking out with every keystroke.
  const [heldBoxes, setHeldBoxes] = useState({ path: itemPath, boxes: NO_BOXES });
  if (parsedBoxes !== null && (heldBoxes.path !== itemPath || heldBoxes.boxes !== parsedBoxes)) {
    setHeldBoxes({ path: itemPath, boxes: parsedBoxes });
  }
  const captionBoxes = !boxesShown
    ? NO_BOXES
    : (parsedBoxes ?? (heldBoxes.path === itemPath ? heldBoxes.boxes : NO_BOXES));

  // The element the caption's cursor is in, kept with the file it was reported for.
  const [activeElement, setActiveElement] = useState<{
    path: string;
    index: number | null;
  } | null>(null);
  const activeBox = activeElement?.path === itemPath ? activeElement.index : null;
  const [hotBox, setHotBox] = useState<number | null>(null);

  const handleActiveElementChange = useCallback(
    (nextIndex: number | null) => setActiveElement({ path: itemPath, index: nextIndex }),
    [itemPath],
  );

  const handleBoxChange = useCallback(
    (boxIndex: number, nextBounds: IdeogramBoxBounds) => {
      const updated = updateIdeogramBox(caption, boxIndex, nextBounds);
      if (updated !== null) onCaptionChange(updated);
    },
    [caption, onCaptionChange],
  );

  return {
    captionBoxes,
    activeBox,
    hotBox,
    setHotBox,
    handleActiveElementChange,
    handleBoxChange,
  };
}
