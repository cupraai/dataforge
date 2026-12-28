import type { ProjectSaveState, StoredProjectState } from "@/entities/project/useStoredProject";
import { iconCheck, iconCircleAlert, iconLoader2 } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { Button } from "@/shared/ui/Button";
import { Icon } from "@/shared/ui/Icon";
import { Tooltip } from "@/shared/ui/Tooltip";

const LABELS: Record<ProjectSaveState, string> = {
  new: "Not saved yet",
  unsaved: "Saving...",
  saving: "Saving...",
  saved: "Saved",
  error: "Not saved",
  conflict: "Changed in another window",
};

interface ProjectSaveStatusProps {
  state: Pick<StoredProjectState<unknown>, "saveState" | "saveError" | "flush" | "saveAsCopy">;
  /** Names what a conflict saves these edits as. */
  copyLabel: string;
  className?: string;
}

/** Whether the open project is saved, and the way out when it is not. */
export function ProjectSaveStatus({ state, copyLabel, className }: ProjectSaveStatusProps) {
  const { saveState, saveError } = state;
  const failed = saveState === "error" || saveState === "conflict";
  const hint = saveState === "new" ? "It is saved with your first change" : saveError;
  return (
    <Tooltip content={hint ?? undefined}>
      <span
        className={classNames("project-save", failed && "project-save--failed", className)}
        role="status"
      >
        {failed ? (
          <Icon icon={iconCircleAlert} />
        ) : saveState === "saved" ? (
          <Icon icon={iconCheck} />
        ) : (
          saveState !== "new" && <Icon icon={iconLoader2} spin />
        )}
        <span className="project-save__label">{LABELS[saveState]}</span>
        {saveState === "error" && (
          <Button size="sm" onClick={() => void state.flush()}>
            Try again
          </Button>
        )}
        {saveState === "conflict" && (
          <Button size="sm" onClick={() => void state.saveAsCopy()}>
            {copyLabel}
          </Button>
        )}
      </span>
    </Tooltip>
  );
}
