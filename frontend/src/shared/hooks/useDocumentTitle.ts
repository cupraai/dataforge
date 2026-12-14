import { useEffect } from "react";

const DEFAULT_TITLE = "DataForge";

/** `name` is what the window shows: the open folder's, or a gallery's own like Starred. */
export function useDocumentTitle(name: string | undefined): void {
  useEffect(() => {
    document.title = name ? `${name} — ${DEFAULT_TITLE}` : DEFAULT_TITLE;
  }, [name]);
}
