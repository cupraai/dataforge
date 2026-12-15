import type { ReactNode } from "react";
import { iconCheck, iconFolder } from "@/shared/icons";
import { Icon } from "./Icon";
import type { BulkScopeKind } from "@/features/automation/lib/bulkScope";

export interface DialogScopeInfo {
  itemCount: number;
  folderLabel: string;
  /** `destination`: the job reads no files and adds new ones, so the count is not shown. */
  kind: BulkScopeKind | "destination";
  note?: ReactNode;
  /** The job, or count of jobs, a start now waits for; absent when it would start at once. */
  queuedAfter?: string;
  /** How long until the run would finish, from past runs; absent without history. */
  estimate?: string;
}

function Estimate({ estimate }: { estimate?: string }) {
  return estimate ? <span className="dialog-scope__estimate"> · {estimate}</span> : null;
}

export function DialogScope({
  itemCount,
  folderLabel,
  kind,
  note,
  queuedAfter,
  estimate,
}: DialogScopeInfo) {
  const files = itemCount === 1 ? "file" : "files";

  if (kind === "destination") {
    return (
      <div className="dialog-scope">
        <p className="dialog-scope__line">
          <Icon icon={iconFolder} className="dialog-scope__icon" />
          <span>
            New files go to <strong className="dialog-scope__folder">{folderLabel}</strong>
            {queuedAfter && (
              <span className="dialog-scope__queue">
                , queued after <strong>{queuedAfter}</strong>
              </span>
            )}
            <Estimate estimate={estimate} />
          </span>
        </p>
        {note && <p className="dialog-scope__note">{note}</p>}
      </div>
    );
  }

  return (
    <div className="dialog-scope">
      <p className="dialog-scope__line">
        <Icon icon={kind === "selected" ? iconCheck : iconFolder} className="dialog-scope__icon" />
        <span>
          {kind === "selected" ? (
            <>
              <strong>{itemCount}</strong> selected {files}
            </>
          ) : (
            <>
              {kind === "visible" ? "Matching" : "All"} <strong>{itemCount}</strong> {files}
            </>
          )}{" "}
          in <strong className="dialog-scope__folder">{folderLabel}</strong>
          {queuedAfter && (
            <span className="dialog-scope__queue">
              , queued after <strong>{queuedAfter}</strong>
            </span>
          )}
          <Estimate estimate={estimate} />
        </span>
      </p>
      {note && <p className="dialog-scope__note">{note}</p>}
    </div>
  );
}
