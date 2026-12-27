import type { CSSProperties } from "react";

const SHELF_ITEMS = 3;
/** Width to height, mixed like the pictures of a folder. */
const PICTURE_SHAPES = [1.5, 0.75, 1, 1.5, 0.75, 1.33, 1, 0.75, 1.5, 1, 1.33, 0.75];

/** Stands still where the shelf and the pictures will be. */
export function FolderLoadingState() {
  return (
    <div
      className="folder-loading"
      role="status"
      aria-live="polite"
      aria-label="Loading folder contents"
      aria-busy="true"
    >
      <div className="folder-loading__shelf" aria-hidden="true">
        {Array.from({ length: SHELF_ITEMS }, (_, index) => (
          <span key={index} />
        ))}
      </div>
      <div className="folder-loading__pictures" aria-hidden="true">
        {PICTURE_SHAPES.map((shape, index) => (
          <span key={index} style={{ "--shape": shape } as CSSProperties} />
        ))}
      </div>
    </div>
  );
}
