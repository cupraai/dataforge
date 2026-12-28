/** A notice's tone: hints are neutral, refused edits warn, failed requests are errors. */
export type EditorNoticeTone = "info" | "warning" | "error";

export interface EditorNotice {
  text: string;
  tone: EditorNoticeTone;
  /** What it tells of is the last undo step, which the notice offers to take back. */
  undo?: boolean;
}

export const notice = {
  hint: (text: string): EditorNotice => ({ text, tone: "info" }),
  done: (text: string): EditorNotice => ({ text, tone: "info", undo: true }),
  refusal: (text: string): EditorNotice => ({ text, tone: "warning" }),
  error: (text: string): EditorNotice => ({ text, tone: "error" }),
};
