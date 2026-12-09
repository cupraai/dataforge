import { useCallback } from "react";
import { useUiSettings, useUpdateUiSettings } from "@/shared/preferences/uiPreferences";

/** The saved choice to draw Ideogram bounding boxes over the image, shared by every viewer. */
export function useShowIdeogramBoxes() {
  const { editor } = useUiSettings();
  const updateUiSettings = useUpdateUiSettings();

  const setShowBoxes = useCallback(
    (show: boolean) => updateUiSettings({ editor: { ...editor, showIdeogramBoxes: show } }),
    [editor, updateUiSettings],
  );

  return { showBoxes: editor.showIdeogramBoxes, setShowBoxes };
}
