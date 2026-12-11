/** A timeline notice's tone: hints are neutral, refused edits warn, failed requests are errors. */
export type EditorNoticeTone = "info" | "warning" | "error";

export interface EditorNotice {
  text: string;
  tone: EditorNoticeTone;
}

export const notice = {
  hint: (text: string): EditorNotice => ({ text, tone: "info" }),
  refusal: (text: string): EditorNotice => ({ text, tone: "warning" }),
  error: (text: string): EditorNotice => ({ text, tone: "error" }),
};
