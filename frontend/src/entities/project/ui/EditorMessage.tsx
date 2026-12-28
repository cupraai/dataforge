import type { EditorNotice } from "@/entities/project/editorNotice";
import { iconCircleAlert, iconInfo, iconTriangleAlert } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { Icon } from "@/shared/ui/Icon";
import { Tooltip } from "@/shared/ui/Tooltip";

const NOTICE_ICONS = {
  info: iconInfo,
  warning: iconTriangleAlert,
  error: iconCircleAlert,
} as const;

/** The status bar's text: what the pointer does now, or for a while what just happened. */
export function EditorMessage({ hint, notice }: { hint: string; notice: EditorNotice | null }) {
  const text = notice?.text ?? hint;
  return (
    <p
      className={classNames("editor-message", notice && `editor-message--${notice.tone}`)}
      role={notice?.tone === "error" ? "alert" : "status"}
    >
      {notice && <Icon icon={NOTICE_ICONS[notice.tone]} />}
      <Tooltip content={text} placement="top" whenTruncated>
        <span className="editor-message__text">{text}</span>
      </Tooltip>
    </p>
  );
}
