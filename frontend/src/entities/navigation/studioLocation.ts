import type { EditorAddress } from "@/entities/navigation/useEditorRoute";
import { parentFolderPath } from "@/shared/lib/folderPath";

/** Studio's address: `/studio?path=<file>`, the project it has open. */
export const STUDIO_ROUTE = "/studio";

/** The project file open at this location, or null for any other place. */
export function studioProjectAt(pathname: string, search: Record<string, unknown>): string | null {
  if (pathname !== STUDIO_ROUTE && pathname !== `${STUDIO_ROUTE}/`) return null;
  const path = search.path;
  return typeof path === "string" && path ? path : null;
}

export const STUDIO_ADDRESS: EditorAddress<string> = {
  at: studioProjectAt,
  to: (path) => ({ to: STUDIO_ROUTE, search: { path } }),
  same: (a, b) => a === b,
  folder: parentFolderPath,
};
