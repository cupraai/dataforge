import { useCallback, useEffect, useState } from "react";
import { notice, type EditorNotice } from "@/features/videoEditor/lib/editorNotice";

const NOTICE_MS = 7000;

/** What the status bar says now, in place of its hint. */
export function useEditorNotice() {
  const [current, say] = useState<EditorNotice | null>(null);
  useEffect(() => {
    if (!current) return;
    const timer = window.setTimeout(() => say(null), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [current]);
  const refuse = useCallback((text: string) => say(notice.refusal(text)), []);
  return { current, say, refuse };
}
