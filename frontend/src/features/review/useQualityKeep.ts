import { useCallback, useState } from "react";
import { dismissQualityFindings } from "@/entities/asset/api/quality";
import { hasQualityFindings } from "@/entities/asset/model/quality";
import { formatApiError } from "@/shared/api/http";
import type { GalleryItem, QualityFinding } from "@/shared/types";

/** Clears a file's quality findings from the inspector; state is keyed by path so paging away
 * mid-request shows nothing on the next file. */
export function useQualityKeep(item: GalleryItem | undefined, onKept: (() => void) | undefined) {
  const [keepingPath, setKeepingPath] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ path: string; message: string } | null>(null);
  // Hidden at once, until the listing drops them. By the findings kept, not the path: a later
  // check that flags the file again lists new ones, and they show.
  const [kept, setKept] = useState<ReadonlyMap<string, readonly QualityFinding[]>>(() => new Map());

  const keep = useCallback(async () => {
    if (!item || keepingPath !== null) return;
    const { path, name } = item.file;
    const findings = item.review.quality_findings;
    setKeepingPath(path);
    setFailure(null);
    try {
      const result = await dismissQualityFindings([path]);
      if (result.failed.length > 0) {
        setFailure({ path, message: `Could not clear the findings for ${name}.` });
        return;
      }
      setKept((current) => new Map(current).set(path, findings));
      onKept?.();
    } catch (caught) {
      setFailure({ path, message: formatApiError(caught) });
    } finally {
      setKeepingPath(null);
    }
  }, [item, keepingPath, onKept]);

  const path = item?.file.path;
  return {
    shown: Boolean(
      item && hasQualityFindings(item) && kept.get(item.file.path) !== item.review.quality_findings,
    ),
    keeping: keepingPath !== null && keepingPath === path,
    error: failure && failure.path === path ? failure.message : null,
    keep,
  };
}
