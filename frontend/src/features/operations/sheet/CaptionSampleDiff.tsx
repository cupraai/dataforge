import { useMemo } from "react";
import {
  collapseDiffContext,
  collapseDiffLines,
  diffCaptionWords,
} from "@/entities/caption/captionWordDiff";
import { isJsonCaption, readableJson } from "@/entities/caption/jsonCaption";
import { CaptionDiffView, type CaptionDiffLayout } from "@/entities/caption/ui/CaptionWordDiff";

/** Unchanged text kept on either side of a change, so a usual caption still shows whole. */
const CONTEXT_CHARS = 120;

/**
 * What a job changes in one caption. Two JSON captions are compared one field per line and show
 * only the lines that change: whole, a few new words drown in a page of JSON.
 */
export function CaptionSampleDiff({
  before,
  after,
  whole = false,
  layout,
}: {
  before: string;
  after: string;
  /** Prose in full, however long. */
  whole?: boolean;
  layout?: CaptionDiffLayout;
}) {
  const json = [isJsonCaption(before, null), isJsonCaption(after, null)];
  const bothJson = json[0] && json[1];
  const segments = useMemo(() => {
    if (bothJson) {
      const laidOut = [readableJson(before), readableJson(after)] as const;
      // Equal once laid out, they differ only in layout, so that is what is shown.
      if (laidOut[0] !== laidOut[1]) return collapseDiffLines(diffCaptionWords(...laidOut), 0);
    }
    const all = diffCaptionWords(before, after);
    return whole ? all : collapseDiffContext(all, CONTEXT_CHARS);
  }, [after, before, bothJson, whole]);

  return (
    <CaptionDiffView
      segments={segments}
      layout={layout}
      emptySideLabel="No caption"
      json={json[0] || json[1]}
    />
  );
}
