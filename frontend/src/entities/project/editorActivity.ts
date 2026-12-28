import type { ReactNode } from "react";

/** The app's Activity, which an editor shows itself: it covers the gallery's own. */
export interface EditorActivity {
  button: ReactNode;
  /** Following a link to a folder leaves the editor, which saves first. */
  panel: (leave: (then: () => void) => void) => ReactNode;
}
